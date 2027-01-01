import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { EventsClientExtension } from "@modelcontextprotocol/client/ext/events";
import { afterEach, expect, it, onTestFinished, vi } from "vite-plus/test";
import { createMcpServer } from "../src/mcp.ts";

const published = "blogs.post.published";
const updated = "blogs.post.updated";
const url = "https://example.org";

async function connect() {
  const handler = createMcpHandler(createMcpServer);
  const transport = new StreamableHTTPClientTransport(new URL("https://mcp.example.org/mcp"), {
    fetch: (input, init) => handler.fetch(new Request(input, init)),
  });
  const events = new EventsClientExtension();
  const client = new Client(
    { name: "reader", version: "1" },
    {
      versionNegotiation: { mode: { pin: "2026-07-28" } },
      extensions: [events],
    },
  );
  onTestFinished(() => client.close());
  await client.connect(transport);
  return events;
}

function post(id: number, modified = "2026-01-01T00:00:00") {
  return {
    id,
    link: `${url}/${id}`,
    title: { rendered: `Post ${id}` },
    date_gmt: "2026-01-01T00:00:00",
    modified_gmt: modified,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("lists both subscriptions without fetching posts", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const events = await connect();
  const list = await events.list();
  expect(list.events.map(({ name }) => name).sort()).toEqual([published, updated]);
  expect(fetch).not.toHaveBeenCalled();
});

it("delivers tied publications and an older edit by poll and push, ignoring a moved pin", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  let posts = [post(1), post(3), post(2)];
  vi.stubGlobal("fetch", () => Promise.resolve(Response.json(posts)));
  const events = await connect();
  const subscriptions = [];
  for (const delivery of ["poll", "push"] as const) {
    const news = await events.subscribe({ name: published, arguments: { url }, delivery });
    const edits = await events.subscribe({ name: updated, arguments: { url }, delivery });
    subscriptions.push({ news, edits });
  }
  posts = [post(5), post(4), post(3), post(1), post(2, "2026-02-01T00:00:00")];
  await vi.advanceTimersByTimeAsync(30_001);
  const results = await Promise.all(
    subscriptions.map(async ({ news, edits }) => {
      const stream = news[Symbol.asyncIterator]();
      const first = await stream.next();
      const second = await stream.next();
      const edit = await edits[Symbol.asyncIterator]().next();
      await Promise.all([news.cancel(), edits.cancel()]);
      if (first.done || second.done || edit.done) throw new Error("Subscription ended early");
      return [first.value, second.value, edit.value].map(({ name, eventId, data }) => ({
        name,
        eventId,
        data,
      }));
    }),
  );
  expect(results[0]).toEqual(results[1]);
  expect(results[0]).toMatchObject([
    {
      name: published,
      data: { id: "5", title: "Post 5", url: `${url}/5`, publishedAt: "2026-01-01T00:00:00Z" },
    },
    { name: published, data: { id: "4" } },
    { name: updated, data: { id: "2", updatedAt: "2026-02-01T00:00:00Z" } },
  ]);
});

it("keeps comparable RSS bodies across previews and distinguishes repeated edits", async () => {
  const site = { url: "https://medium.com/@notes" };
  let body: string | undefined = "A";
  vi.stubGlobal("fetch", () => {
    const content =
      body === undefined
        ? "<description>Preview</description>"
        : `<content:encoded>${body}</content:encoded>`;
    return Promise.resolve(
      new Response(
        `<rss xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><generator>Medium</generator><item><title>Notes</title><link>${site.url}/notes-00abcde45678</link>${content}</item></channel></rss>`,
        { headers: { "content-type": "text/xml" } },
      ),
    );
  });
  const events = await connect();
  const options = { name: updated, arguments: site, delivery: "poll" } as const;
  const initial = await events.subscribe(options);
  const baseline = initial.cursor;
  await initial.cancel();
  body = undefined;
  const preview = await events.subscribe({ ...options, cursor: baseline });
  expect(preview.cursor).toBe(baseline);
  await preview.cancel();
  let cursor = baseline;
  const ids = new Set<string>();
  for (const text of ["B", "", "B", "A", "B"]) {
    body = text;
    const subscription = await events.subscribe({ ...options, cursor });
    const stream = subscription[Symbol.asyncIterator]();
    const event = await stream.next();
    if (event.done) throw new Error("Missing edit");
    ids.add(event.value.eventId);
    const pending = stream.next();
    cursor = subscription.cursor;
    await subscription.cancel();
    await pending;
  }
  expect(ids.size).toBe(5);
});

it("reports a gap only after the whole bookmarked feed rolls out", async () => {
  const site = { url: "https://medium.com/@notes" };
  let ids = [2, 1];
  vi.stubGlobal("fetch", () => {
    const entries = ids.map(
      (id) => `<item><title>Notes</title><link>${site.url}/notes-00abcde4567${id}</link></item>`,
    );
    return Promise.resolve(
      new Response(
        `<rss><channel><generator>Medium</generator>${entries.join("")}</channel></rss>`,
        { headers: { "content-type": "text/xml" } },
      ),
    );
  });
  const events = await connect();
  const onGap = vi.fn();
  const options = { name: published, arguments: site, delivery: "poll", onGap } as const;
  const start = await events.subscribe({ ...options, cursor: "" });
  const cursor = start.cursor;
  await start.cancel();
  ids = [3, 2];
  const next = await events.subscribe({ ...options, cursor });
  expect(await next[Symbol.asyncIterator]().next()).toMatchObject({
    value: { data: { id: "00abcde45673" } },
  });
  await next.cancel();
  expect(onGap).not.toHaveBeenCalled();
  ids = [4, 3];
  const lost = await events.subscribe({ ...options, cursor });
  expect(onGap).toHaveBeenCalledOnce();
  await lost.cancel();
});

it.each(["poll", "push"] as const)(
  "resumes RSS by %s without mistaking previews for edits and reports a lost window",
  async (delivery) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const site = { url: "https://medium.com/@notes" };
    let id = "00abcde45678";
    let contents = "<description>Preview</description>";
    vi.stubGlobal("fetch", () =>
      Promise.resolve(
        new Response(
          `<rss xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><generator>Medium</generator><item><title>Notes</title><link>${site.url}/notes-${id}</link>${contents}</item></channel></rss>`,
          { headers: { "content-type": "text/xml" } },
        ),
      ),
    );
    const events = await connect();
    const onGap = vi.fn();
    const options = { name: updated, arguments: site, delivery, onGap };
    const initial = await events.subscribe(options);
    const cursor = initial.cursor;
    expect(cursor).toBeTruthy();
    await initial.cancel();
    contents = "<content:encoded>Full text</content:encoded>";
    const resumed = await events.subscribe({ ...options, cursor });
    const stream = resumed[Symbol.asyncIterator]();
    const next = stream.next();
    const received = vi.fn();
    void next.then(received);
    await vi.advanceTimersByTimeAsync(30_001);
    expect(received).not.toHaveBeenCalled();
    contents = "<content:encoded>Edited text</content:encoded>";
    await vi.advanceTimersByTimeAsync(30_001);
    expect(await next).toMatchObject({ value: { name: updated, data: { id } } });
    expect(onGap).not.toHaveBeenCalled();
    await resumed.cancel();
    id = "00abcde45679";
    const rolled = await events.subscribe({ ...options, cursor });
    expect(onGap).toHaveBeenCalledOnce();
    await rolled.cancel();
  },
);
