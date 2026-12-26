import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { BlogInputError, InvalidResponseError } from "../src/core/errors.ts";
import { create } from "../src/index.ts";

const site = { url: "https://example.org/news" };
const post = {
  id: 21,
  title: { rendered: "Gin &amp; Tonic &#35;2" },
  link: "https://example.org/news/gin/",
  slug: "gin",
  date_gmt: "2026-03-10T09:10:11",
  modified_gmt: "2026-03-11T19:20:21",
  excerpt: { rendered: "<p>A sample</p>" },
};
const category = {
  id: 5,
  name: "Food &amp; drink",
  link: "https://example.org/news/category/food/",
  slug: "food",
};
const tag = { id: 9, name: "Gin", slug: "gin", link: "https://example.org/news/tag/gin/" };

function respond(data: unknown, total?: string): URL[] {
  const requests: URL[] = [];
  vi.stubGlobal("fetch", (url: URL) => {
    requests.push(new URL(url));
    const init = total === undefined ? undefined : { headers: { "X-WP-Total": total } };
    return Promise.resolve(Response.json(data, init));
  });
  return requests;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("WordPress REST API", () => {
  it("lists summaries under the installation path without requesting or returning full content", async () => {
    const requests = respond(
      [
        {
          ...post,
          content: { rendered: "<p>Unrequested body</p>" },
          _embedded: {
            author: [{ id: 15, name: "Pat O&#039;Neil" }],
            "wp:term": [
              [{ ...tag, taxonomy: "post_tag" }],
              [{ id: 10, name: "Hidden", taxonomy: "custom" }],
              [{ ...category, taxonomy: "category" }],
            ],
          },
        },
      ],
      "3",
    );
    const result = await create("wordpress", site).posts({ page: 2, perPage: 1 });
    expect(requests.map((url) => url.origin + url.pathname)).toEqual([
      "https://example.org/news/wp-json/wp/v2/posts",
    ]);
    const query = requests[0]?.searchParams;
    expect(query?.get("page")).toBe("2");
    expect(query?.get("per_page")).toBe("1");
    expect(query?.get("_embed")).toBe("author,wp:term");
    const fields = query?.get("_fields")?.split(",");
    expect(fields).toEqual(expect.arrayContaining(["title", "_links", "_embedded"]));
    expect(fields).not.toContain("content");
    expect(result).toEqual({
      page: 2,
      perPage: 1,
      total: 3,
      nextPage: 3,
      items: [
        {
          id: "21",
          title: "Gin & Tonic #2",
          slug: "gin",
          url: post.link,
          publishedAt: "2026-03-10T09:10:11Z",
          updatedAt: "2026-03-11T19:20:21Z",
          authors: ["Pat O'Neil"],
          excerpt: "<p>A sample</p>",
          categories: [{ id: "5", name: "Food & drink", slug: "food", url: category.link }],
          tags: [{ id: "9", name: "Gin", slug: "gin", url: tag.link }],
        },
      ],
    });
  });

  it("loads one hosted post by ID, preserving markup when metadata is unavailable", async () => {
    const html = "<p>Gin &amp; Tonic</p>";
    const requests = respond({ ...post, content: { rendered: html } });
    const blog = create("wordpress-com", { url: "https://en.blog.wordpress.com/" });
    const result = await blog.post("21");
    expect(requests.map((url) => url.origin + url.pathname)).toEqual([
      "https://public-api.wordpress.com/wp/v2/sites/en.blog.wordpress.com/posts/21",
    ]);
    expect(requests[0]?.searchParams.get("_fields")?.split(",")).toContain("content");
    expect(result).toMatchObject({ id: "21", html, authors: [] });
    expect(result.categories).toBeUndefined();
    expect(result.tags).toBeUndefined();
  });

  it("does not silently switch a WordPress.com subdirectory to the main site", () => {
    expect(() => create("wordpress-com", { url: "https://demo.wordpress.com/other/" })).toThrow(
      BlogInputError,
    );
  });

  it("keeps available terms when other embedded requests fail", async () => {
    const error = { code: "rest_forbidden", data: { status: 403 } };
    respond({
      ...post,
      _embedded: { author: [error], "wp:term": [error, [{ ...tag, taxonomy: "post_tag" }]] },
    });
    const result = await create("wordpress", site).post("21");
    expect(result.authors).toEqual([]);
    expect(result.tags).toMatchObject([{ id: "9", name: "Gin" }]);
    expect(result.html).toBeUndefined();
  });

  it.each(["categories", "tags"] as const)("paginates %s including empty terms", async (path) => {
    const requests = respond([{ ...category, count: 0 }], "2");
    const blog = create("wordpress", site);
    const result = await blog[path]?.({ page: 2, perPage: 1 });
    expect(requests[0]?.pathname).toBe(`/news/wp-json/wp/v2/${path}`);
    expect(requests[0]?.searchParams.get("page")).toBe("2");
    expect(requests[0]?.searchParams.get("per_page")).toBe("1");
    expect(result).toEqual({
      page: 2,
      perPage: 1,
      total: 2,
      nextPage: null,
      items: [{ id: "5", name: "Food & drink", slug: "food", url: category.link, count: 0 }],
    });
  });

  it.each(["../tags", "1?x", "1.2", "0", "9007199254740993"])(
    "rejects ID %s locally",
    async (id) => {
      const requests = respond(post);
      await expect(create("wordpress", site).post(id)).rejects.toThrow(BlogInputError);
      expect(requests).toEqual([]);
    },
  );

  it.each([
    { data: { code: "unexpected" } },
    { data: [{ ...post, title: { rendered: 2 } }] },
    { data: [{ ...post, _embedded: { "wp:term": [false] } }] },
    { data: [post], total: "12x" },
  ])("rejects malformed post collections ($#)", async ({ data, total }) => {
    respond(data, total);
    await expect(create("wordpress", site).posts()).rejects.toThrow(InvalidResponseError);
  });

  it("rejects a response for a different post", async () => {
    respond(post);
    await expect(create("wordpress", site).post("22")).rejects.toThrow(InvalidResponseError);
  });
});
