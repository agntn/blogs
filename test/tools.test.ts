import { invokeTool, resultText, ToolInputError } from "@agntn/tools";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { blogsAiTools } from "../src/ai.ts";
import { blogTools } from "../src/tools.ts";

const site = { url: "https://example.org/news", provider: "wordpress" };
const post = { id: 21, title: { rendered: "Tea &amp; coffee" }, link: `${site.url}/tea/` };
const request = { ...site, id: "21" };

function fixture(data: unknown, total?: number) {
  const requests: URL[] = [];
  vi.stubGlobal("fetch", (url: URL) => {
    requests.push(url);
    const headers = total === undefined ? undefined : { "X-WP-Total": String(total) };
    return Promise.resolve(Response.json(data, { headers }));
  });
  return requests;
}

function call(name: string, args: unknown) {
  const tool = blogTools.find((entry) => entry.name === name);
  if (!tool) throw new Error(`Missing tool ${name}`);
  return invokeTool(tool, args);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("blog tools", () => {
  it("reports key requirements and unsupported operations without making requests", async () => {
    const requests = fixture([]);
    const result = await call("blogs_providers", {});
    expect(resultText(result)).toMatch(/ghost: .*key required/);
    expect(result.details).toHaveProperty(
      "providers",
      expect.arrayContaining([
        expect.objectContaining({ name: "ghost", requiresKey: true }),
        expect.objectContaining({
          name: "blogger",
          capabilities: { categories: false, tags: true, posts: true, post: true },
        }),
      ]),
    );
    await expect(call("blogs_categories", { ...site, provider: "blogger" })).rejects.toThrow(
      /blogger does not support categories/,
    );
    for (const url of ["https://medium.com/@notes", "https://notes.substack.com/"]) {
      await expect(call("blogs_categories", { url })).rejects.toThrow(
        /does not support categories/,
      );
    }
    expect(requests).toEqual([]);
  });

  it("tells AI SDK callers what the Substack tag count actually covers", async () => {
    const tag = { name: "Grammar", slug: "grammar", id: "one", hidden: false };
    fixture({ posts: [{ slug: "verbs", postTags: [tag] }] });
    const output = await blogsAiTools.blogs_tags.execute?.(
      { url: "https://notes.substack.com" },
      {
        toolCallId: "read",
        messages: [],
        context: {},
      },
    );
    expect(output).toMatchObject({
      provider: "substack",
      scope: "recent-posts",
      total: 1,
      items: [{ id: "one" }],
    });
    expect(output).toHaveProperty("text", expect.stringContaining("latest 20 posts"));
  });

  it("keeps page size and distinguishes a full last page from a full page with a successor", async () => {
    const requests = fixture([post], 2);
    const first = await call("blogs_posts", { ...site, perPage: 1 });
    expect(first.details).toMatchObject({
      provider: "wordpress",
      items: [{ id: "21", title: "Tea & coffee" }],
      nextPage: 2,
      total: 2,
    });
    expect(resultText(first)).toContain(post.link);
    const page = Number(/nextPage: (\d+)/u.exec(resultText(first))?.[1]);
    const last = await call("blogs_posts", { ...site, page, perPage: 1 });
    expect(requests[1]?.searchParams.get("page")).toBe("2");
    expect(requests[1]?.searchParams.get("per_page")).toBe("1");
    expect(last.details).toMatchObject({ page: 2, nextPage: null });
    expect(resultText(last)).toContain("End of list.");
  });

  it("shows a distinct update date in both the list and the post", async () => {
    const dated = { ...post, date_gmt: "2026-03-10T09:10:11", modified_gmt: "2026-03-11T19:20:21" };
    const dates = "(2026-03-10T09:10:11Z) (updated 2026-03-11T19:20:21Z)";
    fixture([dated]);
    expect(resultText(await call("blogs_posts", site))).toContain(dates);
    fixture(dated);
    expect(resultText(await call("blogs_post", request))).toContain(dates);
  });

  it("labels an update without a publication date and skips duplicate timestamps", async () => {
    const stamp = "2026-03-11T19:20:21";
    fixture([
      { ...post, modified_gmt: stamp },
      { ...post, id: 22, date_gmt: stamp, modified_gmt: stamp },
    ]);
    const text = resultText(await call("blogs_posts", site));
    expect(text).toContain(`21: Tea & coffee (updated ${stamp}Z)\n`);
    expect(text).toContain(`22: Tea & coffee (${stamp}Z)\n`);
  });

  it.each(["categories", "tags"])("routes %s to the corresponding taxonomy", async (operation) => {
    const requests = fixture([
      { id: 6, name: "Tea", slug: "tea", count: 0, link: `${site.url}/tea` },
    ]);
    const result = await call(`blogs_${operation}`, site);
    expect(requests[0]?.pathname).toBe(`/news/wp-json/wp/v2/${operation}`);
    expect(resultText(result)).toContain("6: Tea (posts: 0)");
    expect(result.details).toMatchObject({
      provider: "wordpress",
      items: [{ id: "6", name: "Tea", count: 0 }],
    });
  });

  it("reads the next HTML slice using the cursor in the answer, without splitting a code point", async () => {
    const requests = fixture({ ...post, content: { rendered: "a𐐀bc" } });
    const first = await call("blogs_post", { ...request, limit: 2 });
    expect(first.details).toMatchObject({
      id: "21",
      provider: "wordpress",
      html: "a𐐀",
      offset: 0,
      nextOffset: 2,
    });
    expect(resultText(first)).not.toContain("bc");
    const offset = Number(/nextOffset: (\d+)/u.exec(resultText(first))?.[1]);
    const rest = await call("blogs_post", { ...request, offset, limit: 2 });
    expect(requests[0]?.pathname).toBe("/news/wp-json/wp/v2/posts/21");
    expect(rest.details).toMatchObject({ html: "bc", offset: 2, nextOffset: null });
    expect(resultText(rest)).toContain("bc");
  });

  it("bounds AI SDK text and structured HTML by default", async () => {
    const prefix = "x".repeat(4000);
    fixture({ ...post, content: { rendered: `${prefix}tail` } });
    const output = await blogsAiTools.blogs_post.execute?.(request, {
      toolCallId: "read",
      messages: [],
      context: {},
    });
    expect(output).toMatchObject({
      html: prefix,
      nextOffset: 4000,
    });
    expect(output).toHaveProperty("text", expect.stringContaining(prefix));
    expect(output).not.toHaveProperty("text", expect.stringContaining("tail"));
  });

  it("keeps a withheld body distinct from empty HTML", async () => {
    fixture(post);
    const result = await call("blogs_post", request);
    expect(result.details).not.toHaveProperty("html");
    expect(resultText(result)).toContain("HTML unavailable");
  });

  it("rejects oversized metadata instead of sending it to the host", async () => {
    fixture([{ ...post, excerpt: { rendered: "x".repeat(130_000) } }]);
    await expect(call("blogs_posts", site)).rejects.toThrow(/fewer items/);
  });

  it("rejects invalid limits and credential arguments before fetching", async () => {
    const requests = fixture([]);
    for (const extra of [{ limit: 20_001 }, { offset: -1 }, { apiKey: "not-accepted" }]) {
      await expect(call("blogs_post", { ...request, ...extra })).rejects.toBeInstanceOf(
        ToolInputError,
      );
    }
    await expect(call("blogs_tags", { ...site, perPage: 101 })).rejects.toBeInstanceOf(
      ToolInputError,
    );
    expect(requests).toEqual([]);
  });
});
