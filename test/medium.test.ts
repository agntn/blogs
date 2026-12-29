import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { BlogInputError, create, InvalidResponseError } from "../src/index.ts";

const url = "https://medium.com/@ev";
const feed = `<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"
  xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel><generator>Medium</generator>
    <item>
      <title><![CDATA[Notes & <examples>]]></title>
      <link>https://ev.medium.com/notes-0126fa5c6ce8?source=rss</link>
      <guid isPermaLink="false">https://medium.com/p/0126fa5c6ce8</guid>
      <dc:creator><![CDATA[Sam Doe]]></dc:creator>
      <pubDate>Tue, 10 Mar 2026 10:00:00 GMT</pubDate>
      <atom:updated>2026-03-11T12:15:00Z</atom:updated>
      <category>Writing</category><category>Art</category>
      <content:encoded><![CDATA[<p>A story.</p>]]></content:encoded>
    </item>
    <item>
      <title>Another story</title>
      <link>https://medium.com/@ev/another-story-abcdef123456?source=rss</link>
      <category>Writing</category><category>Design</category>
      <description>Only a preview.</description>
    </item>
  </channel>
</rss>`;

function respond(xml = feed): string[] {
  const requests: string[] = [];
  vi.stubGlobal("fetch", (endpoint: URL) => {
    requests.push(endpoint.href);
    return Promise.resolve(
      new Response(xml, { headers: { "content-type": "application/rss+xml" } }),
    );
  });
  return requests;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Medium", () => {
  it.each([
    [url, "https://medium.com/feed/@ev"],
    ["https://www.medium.com/feed/@ev/", "https://medium.com/feed/@ev"],
    ["https://medium.com/@ev/feed", "https://medium.com/feed/@ev"],
    ["https://medium.com/backchannel/", "https://medium.com/feed/backchannel"],
    ["https://medium.com/tag/technology", "https://medium.com/feed/tag/technology"],
    [
      "https://medium.com/backchannel/tagged/technology",
      "https://medium.com/feed/backchannel/tagged/technology",
    ],
    ["https://ev.medium.com", "https://ev.medium.com/feed"],
    ["https://ev.medium.com/feed/", "https://ev.medium.com/feed"],
    ["https://example.org/", "https://example.org/feed"],
    ["https://example.org/feed", "https://example.org/feed"],
  ])("reads the feed for %s", async (home, endpoint) => {
    const requests = respond();
    await create("medium", { url: home }).posts();
    expect(requests).toEqual([endpoint]);
  });

  it.each([
    "https://medium.com/",
    "https://medium.com/feed",
    "https://medium.com/tag/",
    "https://medium.com/@",
    "https://medium.com/p/0126fa5c6ce8",
    "https://medium.com/notes-0126fa5c6ce8",
    "https://medium.com/@ev/notes-0126fa5c6ce8",
    "https://medium.com/backchannel/tagged/",
    "https://medium.com/feed/feed/@ev",
    "https://medium.com//other.example.org/",
    "https://medium.com/feed/%2Fother.example.org",
    "https://ev.medium.com/notes-0126fa5c6ce8",
    "https://example.org/backchannel",
  ])("rejects %s before making a request", (home) => {
    const requests = respond();
    expect(() => create("medium", { url: home })).toThrow(BlogInputError);
    expect(requests).toEqual([]);
  });

  it("keeps the GUID's leading zero and only exposes the story body in details", async () => {
    respond();
    const blog = create("medium", { url });
    const page = await blog.posts({ perPage: 1 });
    expect(page).toMatchObject({ scope: "feed", total: 2, nextPage: 2 });
    expect(page.items[0]).toMatchObject({
      id: "0126fa5c6ce8",
      title: "Notes & <examples>",
      authors: ["Sam Doe"],
      publishedAt: "2026-03-10T10:00:00.000Z",
      updatedAt: "2026-03-11T12:15:00.000Z",
    });
    expect(page.items[0]).not.toHaveProperty("html");
    expect(await blog.post("0126fa5c6ce8")).toMatchObject({
      scope: "feed",
      html: "<p>A story.</p>",
    });
  });

  it("reads a story whose GUID doubles as its only link", async () => {
    respond(
      feed
        .replace("<link>https://ev.medium.com/notes-0126fa5c6ce8?source=rss</link>", "")
        .replace('isPermaLink="false"', 'isPermaLink="true"'),
    );
    const blog = create("medium", { url });
    expect(await blog.post("0126fa5c6ce8")).toMatchObject({
      id: "0126fa5c6ce8",
      url: "https://medium.com/p/0126fa5c6ce8",
      html: "<p>A story.</p>",
    });
  });

  it("uses the article suffix without a GUID and never promotes a preview to HTML", async () => {
    respond();
    const blog = create("medium", { url });
    const post = await blog.post("abcdef123456");
    expect(post).toMatchObject({ id: "abcdef123456", excerpt: "Only a preview." });
    expect(post).not.toHaveProperty("html");
    await expect(blog.post("abcdef123457")).rejects.toThrow(/current feed/u);
  });

  it("pages distinct tags in first appearance order without inferring global counts", async () => {
    respond();
    const blog = create("medium", { url });
    expect(await blog.tags?.({ perPage: 2 })).toEqual({
      items: [
        { id: "Writing", name: "Writing" },
        { id: "Art", name: "Art" },
      ],
      scope: "feed",
      page: 1,
      perPage: 2,
      total: 3,
      nextPage: 2,
    });
    expect(await blog.tags?.({ page: 2, perPage: 2 })).toEqual({
      items: [{ id: "Design", name: "Design" }],
      scope: "feed",
      page: 2,
      perPage: 2,
      total: 3,
      nextPage: null,
    });
  });

  it.each([
    feed.replace("https://medium.com/p/", "https://example.org/p/"),
    feed.replace("abcdef123456?source=rss", "abcdef123456/more"),
    feed.replace("-abcdef123456?source=rss", "?ref=-abcdef123456"),
  ])("rejects malformed or ambiguous post IDs (case %#)", async (xml) => {
    respond(xml);
    await expect(create("medium", { url }).posts()).rejects.toThrow(InvalidResponseError);
  });
});
