import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { BlogInputError, InvalidResponseError } from "../src/core/errors.ts";
import { create } from "../src/index.ts";

const id = "6854566470509824044";
const config = { url: "https://example.org/blog" };
const feedId = { $t: "tag:blogger.com,1999:blog-6755709643044947179" };
const entry = {
  id: { $t: `${feedId.$t}.post-${id}` },
  title: { type: "text", $t: "News & updates" },
  published: { $t: "2026-10-15T13:00:00.000-07:00" },
  updated: { $t: "2026-10-21T11:20:12.396-07:00" },
  author: [{ name: { $t: "Avery" } }, { name: { $t: "Robin" } }],
  link: [
    { rel: "replies", type: "text/html", href: "https://example.org/blog/post.html#comments" },
    { rel: "alternate", type: "text/html", href: "https://example.org/blog/post.html" },
  ],
  category: [{ scheme: "http://www.blogger.com/atom/ns#", term: "C++" }],
};

function respond(body: unknown) {
  const requests: URL[] = [];
  vi.stubGlobal("fetch", (url: URL) => {
    requests.push(url);
    return Promise.resolve(Response.json(body));
  });
  return requests;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Blogger", () => {
  it("uses one-based start indexes and keeps bodies out of post summaries", async () => {
    const requests = respond({
      feed: {
        id: feedId,
        openSearch$totalResults: { $t: "5" },
        openSearch$startIndex: { $t: "3" },
        entry: [
          { ...entry, content: { type: "html", $t: "<p>Body</p>" } },
          { ...entry, id: { $t: `${feedId.$t}.post-6854566470509824045` }, category: undefined },
        ],
      },
    });
    const page = await create("blogger", config).posts({ page: 2, perPage: 2 });
    expect(requests[0]?.pathname).toBe("/blog/feeds/posts/default");
    expect(Object.fromEntries(requests[0]?.searchParams ?? [])).toEqual({
      alt: "json",
      "start-index": "3",
      "max-results": "2",
    });
    expect(page).toMatchObject({ page: 2, perPage: 2, total: 5, nextPage: 3 });
    expect(page.items[0]).toStrictEqual({
      id,
      title: "News & updates",
      publishedAt: "2026-10-15T13:00:00.000-07:00",
      updatedAt: "2026-10-21T11:20:12.396-07:00",
      authors: ["Avery", "Robin"],
      url: "https://example.org/blog/post.html",
      tags: [{ id: "C++", name: "C++" }],
    });
    expect(page.items[1]).toMatchObject({ id: "6854566470509824045", tags: [] });
  });

  it("accepts a missing entry array past the end", async () => {
    respond({ feed: { id: feedId, openSearch$totalResults: { $t: "1" } } });
    const page = await create("blogger", config).posts({ page: 2, perPage: 1 });
    expect(page).toEqual({ items: [], page: 2, perPage: 1, total: 1, nextPage: null });
  });

  it("reads an entry by its exact decimal ID and preserves original markup", async () => {
    const requests = respond({
      entry: { ...entry, content: { type: "html", $t: "<p>A &amp; B</p>" } },
    });
    const post = await create("blogger", config).post(id);
    expect(requests[0]?.href).toBe(`https://example.org/blog/feeds/posts/default/${id}?alt=json`);
    expect(post).toMatchObject({ id, html: "<p>A &amp; B</p>" });
  });

  it("keeps a short feed excerpt distinct from a withheld body", async () => {
    respond({ entry: { ...entry, summary: { type: "text", $t: "Preview" } } });
    const post = await create("blogger", config).post(id);
    expect(post.excerpt).toBe("Preview");
    expect(post).not.toHaveProperty("html");
  });

  it("pages the feed-wide label list locally without requesting any posts", async () => {
    const requests = respond({
      feed: { id: feedId, category: [{ term: "A" }, { term: "C++" }, { term: "旅行" }] },
    });
    const blog = create("blogger", config);
    expect(blog.capabilities()).toMatchObject({ categories: false, tags: true });
    expect(blog).not.toHaveProperty("categories");
    expect(await blog.tags?.({ page: 2, perPage: 2 })).toEqual({
      page: 2,
      perPage: 2,
      total: 3,
      nextPage: null,
      items: [{ id: "旅行", name: "旅行" }],
    });
    expect(Object.fromEntries(requests[0]?.searchParams ?? [])).toEqual({
      alt: "json",
      "max-results": "0",
    });
  });

  it("rejects non-decimal IDs before sending a request", async () => {
    const requests = respond({ entry });
    const blog = create("blogger", config);
    for (const invalid of ["", "../comments", "1?alt=json", "2e3", "-1"]) {
      await expect(blog.post(invalid)).rejects.toBeInstanceOf(BlogInputError);
    }
    expect(requests).toEqual([]);
  });

  it.each([
    { openSearch$totalResults: { $t: "1" } },
    { openSearch$totalResults: { $t: "1e0" }, entry: [entry] },
    { openSearch$totalResults: { $t: "9007199254740993" }, entry: [entry] },
    { openSearch$totalResults: { $t: "1" }, openSearch$startIndex: { $t: "2" }, entry: [entry] },
  ])("rejects inconsistent page metadata or missing posts %#", async (feed) => {
    respond({ feed: { id: feedId, ...feed } });
    await expect(create("blogger", config).posts({ perPage: 1 })).rejects.toBeInstanceOf(
      InvalidResponseError,
    );
  });

  it.each([
    { id: { $t: `${feedId.$t}.post-6854566470509824045` } },
    { id: { $t: `unrelated.post-${id}` } },
    { link: [{ rel: "alternate", type: "text/html", href: "javascript:alert(1)" }] },
    { category: [{ term: 1 }] },
    { content: { type: "html", $t: null } },
  ])("rejects mismatched or malformed entries %#", async (fields) => {
    respond({ entry: { ...entry, ...fields } });
    await expect(create("blogger", config).post(id)).rejects.toBeInstanceOf(InvalidResponseError);
  });

  it("does not report an unrelated response as a blog without labels", async () => {
    respond({ feed: {} });
    await expect(create("blogger", config).tags?.()).rejects.toBeInstanceOf(InvalidResponseError);
  });
});
