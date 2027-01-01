import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempDisposableSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import { createMcpServer } from "../src/mcp.ts";

async function connect() {
  const [input, output] = InMemoryTransport.createLinkedPair();
  const server = createMcpServer();
  const client = new Client({ name: "blogs-test", version: "1.0.0" });
  onTestFinished(async () => {
    await Promise.all([client.close(), server.close()]);
  });
  await Promise.all([server.connect(output), client.connect(input)]);
  return client;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("blogs MCP server", () => {
  it("ships the blog skills and lets hosts register a subset of tools", async () => {
    using temp = mkdtempDisposableSync(join(tmpdir(), "blogs-tools-"));
    const archive = execFileSync(
      "npm",
      ["pack", "--offline", "--ignore-scripts", "--silent", "--pack-destination", temp.path],
      { encoding: "utf8" },
    ).trim();
    const app = join(temp.path, "app");
    const pkg = join(app, "node_modules", "@agntn", "blogs");
    mkdirSync(pkg, { recursive: true });
    execFileSync("tar", ["-xzf", join(temp.path, archive), "--strip-components=1", "-C", pkg]);
    symlinkSync(join(process.cwd(), "node_modules"), join(temp.path, "node_modules"), "dir");
    const consumer = join(app, "consumer.mts");
    copyFileSync(new URL("./fixtures/tools-consumer.ts", import.meta.url), consumer);

    const skills = join(app, "skills.mts");
    copyFileSync(new URL("./fixtures/skills-consumer.ts", import.meta.url), skills);
    execFileSync(process.execPath, [skills], { cwd: app });

    const output = execFileSync(process.execPath, [consumer], { encoding: "utf8" });
    const client = await connect();
    const { tools } = await client.listTools();
    const report: unknown = JSON.parse(output);
    expect(report).toMatchObject({
      names: tools.map(({ name }) => name).sort(),
      selected: ["blogs_providers"],
    });
    expect(report).toHaveProperty("result.text", expect.stringContaining("wordpress-com"));
  }, 30_000);

  it("distinguishes finding posts from reading one without contacting a blog", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const catalog = new SkillsClient(await connect());
    const { skills } = await catalog.list();
    const descriptions = new Map(
      skills.map(({ frontmatter }) => [frontmatter.name, frontmatter.description]),
    );
    expect(descriptions.get("blogs-find")).toContain("Find published posts");
    expect(descriptions.get("blogs-read")).toContain("Read one published blog post");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("advertises read-only tools and answers discovery without a site", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name).sort()).toEqual([
      "blogs_categories",
      "blogs_post",
      "blogs_posts",
      "blogs_providers",
      "blogs_tags",
    ]);
    for (const tool of tools) {
      expect(tool.annotations).toMatchObject({
        readOnlyHint: true,
        openWorldHint: tool.name !== "blogs_providers",
      });
    }
    const result = await client.callTool({ name: "blogs_providers", arguments: {} });
    expect(result.content).toHaveProperty("0.text", expect.stringContaining("wordpress-com"));
    expect(result.structuredContent).toHaveProperty(
      "providers",
      expect.arrayContaining([expect.objectContaining({ name: "ghost", requiresKey: true })]),
    );
  });

  it("follows a Medium ID through MCP without labeling the RSS preview as an article", async () => {
    const url = "https://medium.com/@notes";
    const xml = `<rss><channel><generator>Medium</generator><item>
      <title>Field notes</title><link>${url}/notes-00abcde45678</link>
      <description>Subscribers get the rest.</description>
    </item></channel></rss>`;
    vi.stubGlobal("fetch", () =>
      Promise.resolve(new Response(xml, { headers: { "content-type": "text/xml" } })),
    );
    const client = await connect();
    const page = await client.callTool({ name: "blogs_posts", arguments: { url } });
    expect(page.structuredContent).toMatchObject({
      provider: "medium",
      scope: "feed",
      nextPage: null,
      items: [{ id: "00abcde45678" }],
    });
    expect(page.content).toHaveProperty("0.text", expect.stringContaining("Current RSS feed only"));
    const detail = await client.callTool({
      name: "blogs_post",
      arguments: { url, id: "00abcde45678" },
    });
    expect(detail.structuredContent).toMatchObject({
      scope: "feed",
      nextOffset: null,
      excerpt: "Subscribers get the rest.",
    });
    expect(detail.structuredContent).not.toHaveProperty("html");
    expect(detail.content).toHaveProperty(
      "0.text",
      expect.stringContaining("Excerpt: Subscribers get the rest."),
    );
  });

  it("returns only the requested HTML slice in both response formats", async () => {
    const url = "https://example.org";
    vi.stubGlobal("fetch", () =>
      Promise.resolve(
        Response.json({
          id: 7,
          link: `${url}/seven`,
          title: { rendered: "Seven" },
          content: { rendered: "abcdefghij" },
        }),
      ),
    );
    const client = await connect();
    const result = await client.callTool({
      name: "blogs_post",
      arguments: { url, provider: "wordpress", id: "7", offset: 2, limit: 3 },
    });
    expect(result.structuredContent).toMatchObject({
      provider: "wordpress",
      html: "cde",
      offset: 2,
      nextOffset: 5,
    });
    expect(result.content).toHaveProperty(
      "0.text",
      expect.stringMatching(/nextOffset: 5[^\n]*\ncde$/u),
    );
  });

  it("refuses requests to supply credentials through the protocol", async () => {
    const client = await connect();
    const result = await client.callTool({
      name: "blogs_posts",
      arguments: { url: "https://example.org", apiKey: "refused" },
    });
    expect(result.isError).toBe(true);
    expect(result.content).toHaveProperty("0.text", expect.stringContaining("apiKey"));
  });
});
