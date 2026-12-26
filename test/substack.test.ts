import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { BlogInputError, InvalidResponseError } from "../src/core/errors.ts";
import { create } from "../src/index.ts";

const home = "https://on.substack.com";
const custom = "https://www.oneusefulthing.org";
const feed = `<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>
  <title>Field notes</title><link>${home}</link><generator>Substack</generator>
  <item>
    <title><![CDATA[Questions & answers]]></title>
    <guid isPermaLink="false">${home}/p/qa-42</guid>
    <link>${home}/p/qa-42</link>
    <description><![CDATA[News & notes]]></description>
    <pubDate>Tue, 20 Oct 2026 10:00:00 GMT</pubDate>
    <content:encoded><![CDATA[<p>A &amp; B</p>]]></content:encoded>
  </item>
  <item>
    <title>Earlier</title><dc:creator><![CDATA[Robin]]></dc:creator>
    <guid isPermaLink="false">12345</guid>
    <link>${home}/p/early-notes/?source=rss</link>
    <content:encoded><![CDATA[<p>First entry</p>]]></content:encoded>
  </item>
</channel></rss>`;

const writers = {
  id: "04bfc97a-fde5-4175-8713-24650fba888a",
  name: "Writers & Creators",
  slug: "writers-and-creators",
};
const news = { id: "6da32851-e596-404b-9d6a-9d4db065f80c", name: "News", slug: "news" };

function respond(body: unknown) {
  const requests: string[] = [];
  vi.stubGlobal("fetch", (url: URL) => {
    requests.push(url.href);
    return Promise.resolve(
      typeof body === "string"
        ? new Response(body, { headers: { "content-type": "application/rss+xml; charset=utf-8" } })
        : Response.json(body),
    );
  });
  return requests;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Substack", () => {
  it.each([home, `${home}/feed`, custom, `${custom}/feed/`])(
    "reads just the publication feed for %s",
    async (url) => {
      const origin = new URL(url).origin;
      const requests = respond(feed.replaceAll(home, origin));
      const page = await create("substack", { url }).posts({ perPage: 1 });
      expect(requests).toEqual([`${origin}/feed`]);
      expect(page).toMatchObject({ scope: "feed", page: 1, total: 2, nextPage: 2 });
      expect(page.items).toMatchObject([
        {
          id: "qa-42",
          slug: "qa-42",
          title: "Questions & answers",
          url: `${origin}/p/qa-42`,
          authors: [],
          publishedAt: "2026-10-20T10:00:00.000Z",
          excerpt: "News & notes",
        },
      ]);
      expect(page.items[0]).not.toHaveProperty("html");
    },
  );

  it("looks up the link slug rather than an opaque GUID, only within the feed", async () => {
    const requests = respond(feed);
    const blog = create("substack", { url: home });
    const page = await blog.posts({ page: 2, perPage: 1 });
    expect(page).toMatchObject({
      items: [{ id: "early-notes", slug: "early-notes", authors: ["Robin"] }],
      nextPage: null,
    });
    expect(await blog.post("early-notes")).toMatchObject({
      id: "early-notes",
      scope: "feed",
      html: "<p>First entry</p>",
    });
    await expect(blog.post("12345")).rejects.toThrow(/current feed/u);
    expect(new Set(requests)).toEqual(new Set([`${home}/feed`]));
  });

  it("rejects platform, profile and article URLs before fetching", () => {
    const requests = respond(feed);
    for (const url of [
      "https://substack.com",
      "https://www.substack.com/feed",
      "https://substack.com/@robin",
      `${home}/@robin`,
      `${custom}/p/qa-42`,
    ]) {
      expect(() => create("substack", { url })).toThrow(BlogInputError);
    }
    expect(requests).toEqual([]);
  });

  it.each(["/about", "/p/", "/p/note/comments", "/p/a%2Fb"])(
    "rejects malformed item links even with a valid GUID: %s",
    async (path) => {
      respond(feed.replace("/p/qa-42</link>", `${path}</link>`));
      await expect(create("substack", { url: home }).posts()).rejects.toBeInstanceOf(
        InvalidResponseError,
      );
    },
  );

  it("pages visible tags in first-seen order without following the archive cursor", async () => {
    const requests = respond({
      posts: [
        {
          slug: "new",
          postTags: [
            { id: "secret", name: "Private", slug: "private", hidden: true },
            { ...writers, hidden: false },
          ],
        },
        {
          slug: "older",
          postTags: [
            { ...writers, name: "Earlier name", hidden: false },
            { ...news, hidden: false },
          ],
        },
      ],
      nextCursor: "opaque",
    });
    const blog = create("substack", { url: `${custom}/feed` });
    expect(blog).not.toHaveProperty("categories");
    expect(await blog.tags?.({ perPage: 1 })).toEqual({
      scope: "recent-posts",
      items: [writers],
      page: 1,
      perPage: 1,
      total: 2,
      nextPage: 2,
    });
    const endpoint = `${custom}/api/v1/archive?sort=new&limit=20`;
    expect(requests).toEqual([endpoint]);
    expect(await blog.tags?.({ page: 2, perPage: 1 })).toMatchObject({
      items: [news],
      nextPage: null,
    });
    expect(requests).toEqual([endpoint, endpoint]);
  });

  it.each([{ posts: [] }, { posts: [{ slug: "plain", postTags: [] }] }])(
    "returns an empty selection for an archive without tags",
    async (archive) => {
      respond(archive);
      expect(await create("substack", { url: home }).tags?.()).toMatchObject({
        scope: "recent-posts",
        total: 0,
        items: [],
        nextPage: null,
      });
    },
  );

  it.each([
    {},
    { posts: [{ slug: "entry" }] },
    { posts: [{ postTags: [] }] },
    { posts: [{ slug: "entry", postTags: [{ ...news, hidden: "false" }] }] },
    { posts: [{ slug: "entry", postTags: [{ ...news, hidden: false, id: 12 }] }] },
    { posts: [{ slug: "entry", postTags: [{ ...news, hidden: false, name: " " }] }] },
    { posts: [{ slug: "entry", postTags: [{ ...news, hidden: false, slug: null }] }] },
  ])("rejects malformed archive data instead of reporting no tags: %j", async (archive) => {
    respond(archive);
    await expect(create("substack", { url: home }).tags?.()).rejects.toBeInstanceOf(
      InvalidResponseError,
    );
  });

  it("does not request the archive for invalid or cancelled pages", async () => {
    const requests = respond({ posts: [] });
    const blog = create("substack", { url: home });
    await expect(blog.tags?.({ page: 0 })).rejects.toBeInstanceOf(BlogInputError);
    const reason = new Error("Cancelled");
    await expect(blog.tags?.({ signal: AbortSignal.abort(reason) })).rejects.toBe(reason);
    expect(requests).toEqual([]);
  });
});
