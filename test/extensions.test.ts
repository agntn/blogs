import { fileURLToPath } from "node:url";
import type { ExtensionRows } from "@oh-my-pi/pi-coding-agent";
import { describe, expect, it, vi } from "vite-plus/test";
import blogsExtension from "../extensions/omp/blogs.ts";
import { ompTestTheme, ompToolContext, registerOmpExtension } from "./fixtures/omp-host.ts";
import { loadPiExtension } from "./fixtures/pi-host.ts";

const extensionPath = fileURLToPath(new URL("../extensions/pi/blogs.ts", import.meta.url));
const invalid = { url: "https://example.org", id: "42", limit: -1 };
function discovery(result: unknown) {
  expect(result).toHaveProperty("content.0.text", expect.stringContaining("wordpress-com"));
  expect(result).toHaveProperty(
    "details.providers",
    expect.arrayContaining([expect.objectContaining({ name: "ghost", requiresKey: true })]),
  );
}

function rendered(rows: unknown): string {
  return (rows as ExtensionRows).render(200).join("\n");
}

describe("blog extensions", () => {
  it("runs discovery in Pi and throws on invalid arguments", async () => {
    const host = await loadPiExtension(extensionPath);
    const response = await host
      .tool("blogs_providers")
      .execute("call-1", {}, undefined, undefined, host.context);
    discovery(response);
    await expect(
      host.tool("blogs_post").execute("call-1", invalid, undefined, undefined, host.context),
    ).rejects.toThrow(/limit/u);
  });

  it("renders the provider count in OMP and fails invalid reads", async () => {
    const host = await registerOmpExtension(blogsExtension);
    const tool = host.tool("blogs_providers");
    const result = await tool.execute("read", {}, undefined, undefined, ompToolContext);
    discovery(result);
    expect(
      rendered(tool.renderResult?.(result, { expanded: false, isPartial: false }, ompTestTheme)),
    ).toMatch(/\d+ providers/u);
    await expect(
      host.tool("blogs_post").execute("read", invalid, undefined, undefined, ompToolContext),
    ).rejects.toThrow(/limit/u);
  });

  it("marks the returned count as a feed count in the OMP preview", async () => {
    const url = "https://notes.substack.com";
    const xml = `<rss><channel><generator>Substack</generator><item>
      <title>Notes</title><link>${url}/p/first</link></item></channel></rss>`;
    vi.stubGlobal("fetch", () =>
      Promise.resolve(new Response(xml, { headers: { "content-type": "application/xml" } })),
    );
    try {
      const host = await registerOmpExtension(blogsExtension);
      const tool = host.tool("blogs_posts");
      const result = await tool.execute("read", { url }, undefined, undefined, ompToolContext);
      expect(
        rendered(tool.renderResult?.(result, { expanded: false, isPartial: false }, ompTestTheme)),
      ).toContain("in feed");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows the requested page or HTML slice but hides URL credentials and query strings", async () => {
    const host = await registerOmpExtension(blogsExtension);
    const url = "https://name:hidden@example.org/blog/?key=secret";
    const options = { expanded: false, isPartial: false };
    const post = host
      .tool("blogs_post")
      .renderCall?.({ url, id: "7", offset: 45, limit: 31 }, options, ompTestTheme);
    expect(rendered(post)).toContain("example.org/blog/, id 7, offset 45, limit 31");
    expect(rendered(post)).not.toMatch(/hidden|secret/u);
    const list = host
      .tool("blogs_tags")
      .renderCall?.({ url, page: 2, perPage: 3 }, options, ompTestTheme);
    expect(rendered(list)).toContain("page 2, perPage 3");
  });
});
