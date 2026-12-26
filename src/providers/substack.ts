import { createClient } from "../core/client.ts";
import { array, record, string } from "../core/data.ts";
import { BlogInputError, InvalidResponseError } from "../core/errors.ts";
import { FeedProvider, recentPage } from "../core/feed.ts";
import { pagination } from "../core/page.ts";
import type { BlogConfig, ListOptions, Page, Term } from "../core/types.ts";

const archiveLimit = 20;

function requiredText(value: unknown): string {
  const text = string(value).trim();
  if (!text) throw new InvalidResponseError("Expected non-empty text in the Substack archive.");
  return text;
}

function archiveTags(data: unknown): readonly Term[] {
  const posts = array(record(data).posts);
  if (posts.length > archiveLimit) {
    throw new InvalidResponseError("Substack returned more posts than requested.");
  }
  const tags = new Map<string, Term>();
  for (const value of posts) {
    const post = record(value);
    requiredText(post.slug);
    for (const entry of array(post.postTags)) {
      const tag = record(entry);
      if (tag.hidden === true) continue;
      if (tag.hidden !== false) throw new InvalidResponseError("Invalid Substack tag visibility.");
      const id = requiredText(tag.id);
      const name = requiredText(tag.name);
      const slug = requiredText(tag.slug);
      if (!tags.has(id)) tags.set(id, { id, name, slug });
    }
  }
  return [...tags.values()];
}

export class Substack extends FeedProvider {
  static readonly key = "substack";
  readonly #get;

  constructor(config: BlogConfig) {
    const site = new URL(config.url);
    if (
      /^(?:www\.)?substack\.com\.?$/u.test(site.hostname) ||
      (site.pathname !== "/" && site.pathname !== "/feed/")
    ) {
      throw new BlogInputError("Pass the Substack publication homepage or its /feed URL.");
    }
    site.pathname = "/feed";
    super({ ...config, url: site.href }, Substack.key);
    this.#get = createClient(config, Substack.key);
  }

  protected override identity(_guid: string | undefined, url: URL) {
    const slug = /^\/p\/([\w-]+)\/?$/u.exec(url.pathname)?.[1];
    if (!slug) throw new InvalidResponseError("Expected a Substack post link under /p/.");
    return { id: slug, slug };
  }

  override async tags(options?: ListOptions): Promise<Page<Term>> {
    const paging = pagination(options);
    const { data } = await this.#get(
      "/api/v1/archive",
      { sort: "new", limit: archiveLimit },
      options?.signal,
    );
    return recentPage(archiveTags(data), { ...paging, scope: "recent-posts" });
  }
}
