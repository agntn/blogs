import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { BlogInputError, create, InvalidResponseError, resolveProvider } from "../src/index.ts";

const url = "https://example.org/news/";
const config = { url, apiKey: "fixture" };
const id = "605360bbce93e1003bd6ddd6";
const tag = { id: "aa", name: "News", slug: "news", url: `${url}tag/news/` };
const article = {
  id,
  url: `${url}welcome/`,
  slug: "welcome",
  title: "Welcome",
  published_at: "2026-03-10T00:00:00.000+00:00",
  updated_at: "2026-03-11T00:00:00.000+00:00",
  tags: [tag],
  authors: [{ name: "A" }, { name: "B" }],
  excerpt: "Hello",
  html: "<p>Hello</p>",
};

function respond(data: unknown): URL[] {
  const requests: URL[] = [];
  vi.stubGlobal("fetch", (endpoint: URL) => {
    requests.push(endpoint);
    return Promise.resolve(Response.json(data));
  });
  return requests;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Ghost", () => {
  it("keeps metadata and requests HTML only on the detail endpoint", async () => {
    const requests = respond({
      posts: [article],
      meta: { pagination: { page: 2, limit: 1, total: 3 } },
    });
    const blog = create("ghost", config);
    const page = await blog.posts({ page: 2, perPage: 1 });
    expect(page.nextPage).toBe(3);
    expect(page.items[0]).toEqual({
      id,
      title: "Welcome",
      slug: "welcome",
      url: article.url,
      authors: ["A", "B"],
      tags: [tag],
      excerpt: "Hello",
      publishedAt: article.published_at,
      updatedAt: article.updated_at,
    });
    expect(requests[0]?.pathname).toBe("/news/ghost/api/content/posts/");
    expect(requests[0]?.searchParams.get("fields")).not.toContain("html");
    expect(await blog.post(id)).toMatchObject({ id, html: article.html });
    expect(requests[1]?.pathname).toBe(`/news/ghost/api/content/posts/${id}/`);
    expect(requests[1]?.searchParams.get("fields")).toContain("html");
  });

  it("uses post counts, not a potentially stale next link, for the last page of tags", async () => {
    const requests = respond({
      tags: [{ ...tag, count: { posts: 7 } }],
      meta: { pagination: { page: 3, limit: 1, total: 3, next: 4 } },
    });
    const result = await create("ghost", config).tags?.({ page: 3, perPage: 1 });
    expect(result).toEqual({
      items: [{ ...tag, count: 7 }],
      page: 3,
      perPage: 1,
      total: 3,
      nextPage: null,
    });
    expect(requests[0]?.searchParams.get("include")).toBe("count.posts");
  });

  it("distinguishes a missing body from an empty one", async () => {
    const blog = create("ghost", config);
    respond({ posts: [{ ...article, html: null }] });
    expect(await blog.post(id)).not.toHaveProperty("html");
    respond({ posts: [{ ...article, html: "" }] });
    expect((await blog.post(id)).html).toBe("");
  });

  it("only uses an environment key at the configured home, including its path", async () => {
    vi.stubEnv("GHOST_CONTENT_API_KEY", "configured");
    vi.stubEnv("GHOST_URL", "https://EXAMPLE.org/news");
    const requests = respond({ posts: [article] });
    expect(resolveProvider(url)).toBe("ghost");
    await create("ghost", { url }).post(id);
    await create("ghost", config).post(id);
    for (const other of [
      "https://example.org/",
      "https://example.org/news/other",
      "https://example.org.evil.test/news",
      "https://example.org:8443/news",
    ]) {
      expect(() => create("ghost", { url: other })).toThrow(BlogInputError);
    }
    expect(requests.map((request) => request.searchParams.get("key"))).toEqual([
      "configured",
      "fixture",
    ]);
  });

  it("refuses an Admin key and a path in place of an ID before fetching", async () => {
    const requests = respond({});
    expect(() => create("ghost", { url, apiKey: "admin:secret" })).toThrow(BlogInputError);
    await expect(create("ghost", config).post("../admin")).rejects.toThrow(BlogInputError);
    expect(requests).toEqual([]);
  });

  it("rejects mismatched detail records and pagination", async () => {
    respond({ posts: [article], meta: { pagination: { page: 2, limit: 10, total: 1 } } });
    const blog = create("ghost", config);
    await expect(blog.post("0".repeat(24))).rejects.toThrow(InvalidResponseError);
    await expect(blog.posts()).rejects.toThrow(InvalidResponseError);
  });
});
