import { hash } from "node:crypto";
import { Type } from "@agntn/tools";
import { defineEvent, type EventCheckContext } from "@agntn/tools/events";
import { FeedProvider } from "./core/feed.ts";
import { blogUrl } from "./core/network.ts";
import { create, RateLimitError, resolveProvider, type Post } from "./index.ts";
import { site } from "./tool-contract.ts";

const input = Type.Object(site, { additionalProperties: false });
const payload = Type.Object({
  id: Type.String(),
  title: Type.String(),
  url: Type.String(),
  publishedAt: Type.Optional(Type.String()),
  updatedAt: Type.Optional(Type.String()),
});
const windowSize = 100;

type Kind = "published" | "updated";
interface Snapshot {
  readonly scope: string;
  readonly kind: Kind;
  readonly posts: readonly Post[];
}

function digest(value: string): string {
  return hash("sha256", value, "base64url").slice(0, 22);
}

function restore(cursor: string | null, scope: string) {
  if (!cursor || cursor.length > 22 + windowSize * 92) return undefined;
  const [prefix, ...rows] = cursor.split(",");
  if (prefix !== scope || rows.length > windowSize) return undefined;
  const previous = new Map<string, string>();
  for (const row of rows) {
    if (!/^[\w-]{22}(?::(?:[\w-]{22})?){3}$/u.test(row)) return undefined;
    previous.set(row.slice(0, 22), row.slice(23));
  }
  return previous;
}

function revision(post: Post, before: string | undefined) {
  const [lastDate, lastBody, lastEdit] = (before ?? "::").split(":");
  const time = Date.parse(post.updatedAt ?? "");
  const date = Number.isFinite(time) ? digest(String(time)) : lastDate;
  const body = post.html === undefined ? lastBody : digest(post.html);
  const changed = (lastDate && lastDate !== date) || (lastBody && lastBody !== body);
  const edit = changed ? digest(`${lastEdit}:${date}:${body}`) : lastEdit;
  return { value: `${date}:${body}:${edit}`, changed: edit !== lastEdit };
}

function occurrence(post: Post, eventId: string) {
  const { id, title, url, publishedAt, updatedAt } = post;
  return {
    eventId,
    data: { id, title, url, ...(publishedAt && { publishedAt }), ...(updatedAt && { updatedAt }) },
  };
}

function changes(snapshot: Snapshot, context: EventCheckContext) {
  const { scope, posts } = snapshot;
  const previous = restore(context.cursor, scope);
  const current = new Map(posts.map((post) => [digest(post.id), post]));
  const gap = previous && previous.size > 0 && !previous.keys().some((id) => current.has(id));
  const truncated = Boolean(context.cursor) && (!previous || gap);
  return { ...collect(snapshot, { current, previous, limit: context.maxEvents }), truncated };
}

interface Window {
  readonly current: ReadonlyMap<string, Post>;
  readonly previous?: ReadonlyMap<string, string>;
  readonly limit: number;
}

function collect({ scope, kind }: Snapshot, { current, previous, limit }: Window) {
  const next = new Map<string, string>();
  const events = [];
  let hasMore = false;
  for (const [id, post] of current) {
    const before = previous?.get(id);
    const { value, changed } =
      kind === "updated" ? revision(post, before) : { value: "::", changed: before === undefined };
    if (previous && changed) {
      if (events.length === limit) {
        hasMore = true;
        if (before !== undefined) next.set(id, before);
        continue;
      }
      events.push(occurrence(post, digest(`${scope}:${id}:${value}`)));
    }
    next.set(id, value);
  }
  const cursor = [scope, ...Array.from(next, ([id, value]) => `${id}:${value}`)].join(",");
  return { events, cursor, hasMore };
}

function retryDelay(value: string | null) {
  if (!value) return 30_000;
  const delay = /^\d+$/u.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isSafeInteger(delay) && delay > 0 ? delay : 30_000;
}

function postEvent(kind: Kind, description: string) {
  return defineEvent({
    name: `blogs.post.${kind}`,
    description,
    input,
    payload,
    history: "observed",
    share({ url, provider }) {
      const target = blogUrl(url).href;
      return { provider: resolveProvider(url, provider), target, scope: target, filters: "posts" };
    },
    async check({ url, provider }, context) {
      const source = create(resolveProvider(url, provider), { url });
      const scope = digest(
        JSON.stringify([kind, source.name, blogUrl(url).href, context.principal]),
      );
      const options = { perPage: windowSize, signal: context.signal };
      try {
        const page =
          kind === "updated" && source instanceof FeedProvider
            ? await source.feedPage(options, true)
            : await source.posts(options);
        return changes({ scope, kind, posts: page.items }, context);
      } catch (error) {
        if (!(error instanceof RateLimitError)) throw error;
        return { retryAfterMs: retryDelay(error.retryAfter) };
      }
    },
  });
}

export const postEvents = [
  postEvent(
    "published",
    "Follow new IDs in the latest 100 posts or the current RSS feed. The first check sets a bookmark.",
  ),
  postEvent(
    "updated",
    "Follow edits to posts still in the latest 100 or the current RSS feed. An excerpt alone can't confirm an edit.",
  ),
];
