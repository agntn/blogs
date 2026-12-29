import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { BlogInputError, create, InvalidResponseError } from "../src/index.ts";

const blog = create("substack", { url: "https://notes.substack.com/" });
const item = `<item><title>A &amp; B<![CDATA[ <C>]]></title>
  <link>https://notes.substack.com/p/tea?a=1&amp;b=2</link>
  <person:creator>Sam</person:creator><person:creator>Jo</person:creator>
  <copy:encoded><![CDATA[<p>A &amp; B]]><![CDATA[</p>]]></copy:encoded></item>`;
const start = `<rss xmlns:person="http://purl.org/dc/elements/1.1/" xmlns:copy="http://purl.org/rss/1.0/modules/content/">
  <channel><generator>Substack</generator><image><title>Channel logo</title></image>`;
const end = "</channel></rss>";
const feed = start + item + end;

function serve(xml: string, type = "application/xml; charset=utf-8") {
  const request = vi.fn(() =>
    Promise.resolve(new Response(xml, { headers: { "content-type": type } })),
  );
  vi.stubGlobal("fetch", request);
  return request;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("RSS responses", () => {
  it("joins text and CDATA in document order and respects the namespace, not the prefix", async () => {
    serve(feed, "text/xml");
    const post = await blog.post("tea");
    expect(post).toMatchObject({
      title: "A & B <C>",
      url: "https://notes.substack.com/p/tea?a=1&b=2",
      authors: ["Sam", "Jo"],
      html: "<p>A &amp; B</p>",
    });
    serve(feed.replace("http://purl.org/rss/1.0/modules/content/", "https://example.org/other"));
    expect(await blog.post("tea")).not.toHaveProperty("html");
  });

  it("uses a GUID permalink only when the item has no link", async () => {
    const url = "https://notes.substack.com/p/tea";
    const tea = `<item><title>Tea</title><guid>${url}</guid></item>`;
    const coffee = `<item><title>Coffee</title><guid>https://notes.substack.com/p/espresso</guid>
      <link>https://notes.substack.com/p/coffee</link></item>`;
    serve(start + tea + coffee + end);
    expect((await blog.posts()).items).toMatchObject([
      { id: "tea", url },
      { id: "coffee", url: "https://notes.substack.com/p/coffee" },
    ]);
    expect(await blog.post("tea")).toMatchObject({ slug: "tea", url });
  });

  it.each([
    '<guid isPermaLink="false">https://notes.substack.com/p/tea</guid>',
    '<guid isPermaLink="maybe">https://notes.substack.com/p/tea</guid>',
    "<guid>javascript:alert(1)</guid>",
    "<guid>https://notes.substack.com/p/tea</guid><link>not a URL</link>",
  ])("rejects unusable RSS links rather than guessing (case %#)", async (fields) => {
    serve(`${start}<item><title>Tea</title>${fields}</item>${end}`);
    await expect(blog.posts()).rejects.toThrow(InvalidResponseError);
  });

  it("uses Atom publication dates only when RSS leaves the date blank or absent", async () => {
    const dates = `<a:published>2026-03-10T12:00:00+02:00</a:published>
      <a:updated>2026-03-11T12:15:00Z</a:updated>`;
    const xml = feed.replace("<item>", `<item xmlns:a="http://www.w3.org/2005/Atom">${dates}`);
    serve(xml);
    const expected = {
      publishedAt: "2026-03-10T10:00:00.000Z",
      updatedAt: "2026-03-11T12:15:00.000Z",
    };
    expect((await blog.posts()).items[0]).toMatchObject(expected);
    expect(await blog.post("tea")).toMatchObject(expected);

    serve(xml.replace(dates, `<pubDate> </pubDate>${dates}`));
    expect(await blog.post("tea")).toMatchObject(expected);
    serve(xml.replace(dates, `${dates}<pubDate>Mon, 09 Mar 2026 10:00:00 GMT</pubDate>`));
    expect((await blog.post("tea")).publishedAt).toBe("2026-03-09T10:00:00.000Z");
    serve(xml.replace("http://www.w3.org/2005/Atom", "https://example.org/other"));
    expect(await blog.post("tea")).not.toHaveProperty("publishedAt");
  });

  it("distinguishes an empty channel from an invalid response and handles a page beyond the feed", async () => {
    serve(start + end);
    expect(await blog.posts()).toMatchObject({
      items: [],
      total: 0,
      nextPage: null,
      scope: "feed",
    });
    serve(feed);
    expect(await blog.posts({ page: 2, perPage: 1 })).toMatchObject({
      items: [],
      total: 1,
      nextPage: null,
    });
  });

  it.each([
    "<html><body>Unavailable</body></html>",
    "<rss/>",
    "<rss><channel/><channel/></rss>",
    start + item,
    start + item + item + end,
    feed.replace("Substack", "Medium"),
    feed.replace("A &amp; B", "&unknown;"),
    feed.replace("<title>A", "<pubDate>never</pubDate><title>A"),
    feed.replace("<title>A", "<title>Other</title><title>A"),
    feed.replace("https://notes.substack.com/p/tea", "javascript:alert(1)"),
    start + "<node>".repeat(40) + "</node>".repeat(40) + end,
    `<!DOCTYPE rss [<!ENTITY alias "text">]>${feed}`,
  ])(
    "rejects malformed, ambiguous or unsafe feeds without disclosing their text (case %#)",
    async (xml) => {
      const request = serve(`<!-- private -->${xml}`);
      const result = blog.posts();
      await expect(result).rejects.toBeInstanceOf(InvalidResponseError);
      await expect(result).rejects.not.toThrow(/private/u);
      expect(request).toHaveBeenCalledOnce();
    },
  );

  it("keeps JSON and XML readers separate", async () => {
    serve(feed, "text/html");
    await expect(blog.posts()).rejects.toThrow(InvalidResponseError);
    serve(feed);
    await expect(blog.tags?.()).rejects.toThrow(InvalidResponseError);
  });

  it("checks inputs before making any request", async () => {
    const request = serve(feed);
    await expect(blog.posts({ page: 0 })).rejects.toThrow(BlogInputError);
    await expect(blog.post(" ")).rejects.toThrow(BlogInputError);
    const cancel = new Error("cancel");
    await expect(blog.posts({ signal: AbortSignal.abort(cancel) })).rejects.toBe(cancel);
    expect(request).not.toHaveBeenCalled();
  });
});
