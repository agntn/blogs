import { createClient } from "../core/client.ts";
import { array, integer, record, string, webUrl } from "../core/data.ts";
import { BlogInputError, InvalidResponseError } from "../core/errors.ts";
import { pageOf, pagination } from "../core/page.ts";
import type {
  BlogConfig,
  BlogProvider,
  ListOptions,
  Page,
  Post,
  PostSummary,
  RequestOptions,
  Term,
} from "../core/types.ts";

const path = "feeds/posts/default";

function text(value: unknown): string {
  return string(record(value).$t);
}

function count(value: unknown): number {
  const digits = text(value);
  if (!/^\d+$/u.test(digits)) {
    throw new InvalidResponseError("Invalid Blogger pagination value.");
  }
  return integer(Number(digits));
}

function label(value: unknown): Term {
  const name = string(record(value).term);
  if (!name.trim()) {
    throw new InvalidResponseError("Missing Blogger label.");
  }
  return { id: name, name };
}

function permalink(value: unknown): string {
  for (const item of array(value)) {
    const link = record(item);
    if (link.rel === "alternate" && link.type === "text/html") {
      return webUrl(link.href);
    }
  }
  throw new InvalidResponseError("Missing Blogger post permalink.");
}

function summary(value: unknown): PostSummary {
  const entry = record(value);
  const id = /^tag:blogger\.com,1999:blog-\d+\.post-(\d+)$/u.exec(text(entry.id))?.[1];
  if (!id) {
    throw new InvalidResponseError("Invalid Blogger post ID.");
  }
  return {
    id,
    title: text(entry.title),
    url: permalink(entry.link),
    publishedAt: text(entry.published),
    updatedAt: text(entry.updated),
    authors: array(entry.author).map((author) => text(record(author).name)),
    tags: entry.category === undefined ? [] : array(entry.category).map(label),
    ...(entry.summary === undefined ? {} : { excerpt: text(entry.summary) }),
  };
}

/** Reads public Blogger JSON feeds. Blogger labels are tags, not categories. */
export class Blogger implements BlogProvider {
  static readonly key = "blogger";
  static readonly capabilities = {
    posts: true,
    post: true,
    tags: true,
    categories: false,
  } as const;
  readonly name = Blogger.key;
  readonly #get;

  constructor(config: BlogConfig) {
    this.#get = createClient(config, Blogger.key);
  }

  capabilities() {
    return Blogger.capabilities;
  }

  async posts(options?: ListOptions): Promise<Page<PostSummary>> {
    const paging = pagination(options);
    const start = (paging.page - 1) * paging.perPage + 1;
    const { data } = await this.#get(
      path,
      { alt: "json", "start-index": start, "max-results": paging.perPage },
      options?.signal,
    );
    const feed = record(record(data).feed);
    const total = count(feed.openSearch$totalResults);
    if (feed.openSearch$startIndex !== undefined && count(feed.openSearch$startIndex) !== start) {
      throw new InvalidResponseError("Blogger returned a different page.");
    }
    const entries = feed.entry === undefined ? [] : array(feed.entry);
    const expected = Math.min(paging.perPage, Math.max(0, total - start + 1));
    if (entries.length !== expected) {
      throw new InvalidResponseError("Blogger returned an inconsistent number of posts.");
    }
    return pageOf(entries.map(summary), paging, total);
  }

  async post(id: string, options?: RequestOptions): Promise<Post> {
    if (typeof id !== "string" || !/^\d+$/u.test(id)) {
      throw new BlogInputError("Blogger post IDs must contain only digits.");
    }
    const { data } = await this.#get(`${path}/${id}`, { alt: "json" }, options?.signal);
    const entry = record(record(data).entry);
    const post = summary(entry);
    if (post.id !== id) {
      throw new InvalidResponseError("Blogger returned a different post.");
    }
    if (entry.content === undefined) {
      return post;
    }
    const content = record(entry.content);
    if (content.type !== "html") {
      throw new InvalidResponseError("Expected HTML in Blogger post content.");
    }
    return { ...post, html: text(content) };
  }

  async tags(options?: ListOptions): Promise<Page<Term>> {
    const paging = pagination(options);
    const { data } = await this.#get(path, { alt: "json", "max-results": 0 }, options?.signal);
    const feed = record(record(data).feed);
    if (!/^tag:blogger\.com,1999:blog-\d+$/u.test(text(feed.id))) {
      throw new InvalidResponseError("Invalid Blogger feed ID.");
    }
    const labels = feed.category === undefined ? [] : array(feed.category);
    const offset = (paging.page - 1) * paging.perPage;
    return pageOf(labels.slice(offset, offset + paging.perPage).map(label), paging, labels.length);
  }
}
