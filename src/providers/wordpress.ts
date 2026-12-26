import { decodeHTML } from "entities";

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

// WordPress needs _links in the field mask to populate _embedded.
const summaryFields = "id,link,slug,date_gmt,modified_gmt,title,excerpt,_links,_embedded";
const embed = "author,wp:term";

function total(value: string | null): number | undefined {
  if (value === null) return undefined;
  if (!/^\d+$/u.test(value)) throw new InvalidResponseError("Invalid X-WP-Total");
  return integer(Number(value));
}

function identifier(value: unknown): string {
  const id = integer(value);
  if (id === 0) throw new InvalidResponseError("Invalid WordPress ID");
  return String(id);
}

function term(value: unknown): Term {
  const item = record(value);
  return {
    id: identifier(item.id),
    name: decodeHTML(string(item.name)),
    ...(item.slug === undefined ? {} : { slug: string(item.slug) }),
    ...(item.link === undefined ? {} : { url: webUrl(item.link) }),
    ...(item.count === undefined ? {} : { count: integer(item.count) }),
  };
}

function authors(value: unknown): string[] {
  const names: string[] = [];
  for (const entry of array(value ?? [])) {
    if (Array.isArray(entry) && entry.length === 0) continue;
    const author = record(entry);
    if (author.code === undefined) names.push(decodeHTML(string(author.name)));
  }
  return names;
}

function taxonomies(value: unknown): Pick<PostSummary, "categories" | "tags"> {
  if (value === undefined || value === null) return {};
  const categories: Term[] = [];
  const tags: Term[] = [];
  for (const group of array(value)) {
    // Embedded requests can fail independently and return a REST error object.
    if (!Array.isArray(group) && record(group).code !== undefined) continue;
    for (const entry of array(group)) {
      const item = record(entry);
      if (item.taxonomy === "category") categories.push(term(item));
      if (item.taxonomy === "post_tag") tags.push(term(item));
    }
  }
  return { categories, tags };
}

function rendered(value: unknown): string {
  return string(record(value).rendered);
}

function gmt(value: unknown): string {
  const timestamp = string(value);
  const utc = `${timestamp}Z`;
  const time = Date.parse(utc);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== `${timestamp}.000Z`) {
    throw new InvalidResponseError("Invalid WordPress GMT date");
  }
  return utc;
}

function summary(value: unknown): PostSummary {
  const item = record(value);
  const embedded = record(item._embedded ?? {});
  return {
    id: identifier(item.id),
    title: decodeHTML(rendered(item.title)),
    url: webUrl(item.link),
    authors: authors(embedded.author),
    ...taxonomies(embedded["wp:term"]),
    ...(item.slug === undefined ? {} : { slug: string(item.slug) }),
    ...(item.date_gmt === undefined || item.date_gmt === null
      ? {}
      : { publishedAt: gmt(item.date_gmt) }),
    ...(item.modified_gmt === undefined || item.modified_gmt === null
      ? {}
      : { updatedAt: gmt(item.modified_gmt) }),
    ...(item.excerpt === undefined ? {} : { excerpt: rendered(item.excerpt) }),
  };
}

abstract class WordPressV2 implements BlogProvider {
  static readonly capabilities = { posts: true, post: true, categories: true, tags: true } as const;
  readonly name: string;
  readonly #get;

  protected constructor(config: BlogConfig, name: string) {
    this.name = name;
    this.#get = createClient(config, name);
  }

  capabilities(): typeof WordPressV2.capabilities {
    return WordPressV2.capabilities;
  }

  async posts(options?: ListOptions): Promise<Page<PostSummary>> {
    const paging = pagination(options);
    const { data, headers } = await this.#get(
      "posts",
      { page: paging.page, per_page: paging.perPage, _fields: summaryFields, _embed: embed },
      options?.signal,
    );
    return pageOf(array(data).map(summary), paging, total(headers.get("X-WP-Total")));
  }

  async post(id: string, options?: RequestOptions): Promise<Post> {
    if (typeof id !== "string" || !/^[1-9]\d*$/u.test(id) || !Number.isSafeInteger(Number(id))) {
      throw new BlogInputError("WordPress post ID must be a positive decimal integer");
    }
    const { data } = await this.#get(
      `posts/${id}`,
      { _fields: `${summaryFields},content`, _embed: embed },
      options?.signal,
    );
    const item = record(data);
    const post = summary(item);
    if (post.id !== id) throw new InvalidResponseError("Unexpected WordPress post ID");
    return item.content === undefined ? post : { ...post, html: rendered(item.content) };
  }

  categories(options?: ListOptions): Promise<Page<Term>> {
    return this.#terms("categories", options);
  }

  tags(options?: ListOptions): Promise<Page<Term>> {
    return this.#terms("tags", options);
  }

  async #terms(path: "categories" | "tags", options?: ListOptions): Promise<Page<Term>> {
    const paging = pagination(options);
    const { data, headers } = await this.#get(
      path,
      { page: paging.page, per_page: paging.perPage, _fields: "id,link,slug,name,count" },
      options?.signal,
    );
    return pageOf(array(data).map(term), paging, total(headers.get("X-WP-Total")));
  }
}

/** Read a site's own WordPress REST API, including subdirectory installations. */
export class WordPress extends WordPressV2 {
  static readonly key = "wordpress";

  constructor(config: BlogConfig) {
    super({ ...config, url: new URL("wp-json/wp/v2/", config.url).href }, WordPress.key);
  }
}

/** Read a WordPress.com site through the hosted public API. */
export class WordPressCom extends WordPressV2 {
  static readonly key = "wordpress-com";

  constructor(config: BlogConfig) {
    const { hostname, pathname, port } = new URL(config.url);
    if (pathname !== "/" || port || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u.test(hostname)) {
      throw new BlogInputError("WordPress.com expects a site domain without a path or port");
    }
    const url = `https://public-api.wordpress.com/wp/v2/sites/${hostname}/`;
    super({ ...config, url }, WordPressCom.key);
  }
}
