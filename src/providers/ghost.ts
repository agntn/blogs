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

const fields = "id,title,slug,url,excerpt,published_at,updated_at";
const postId = /^[a-f\d]{24}$/iu;

function tag(value: unknown): Term {
  const item = record(value);
  return {
    id: string(item.id),
    name: string(item.name),
    slug: string(item.slug),
    url: webUrl(item.url),
    ...(item.count === undefined ? {} : { count: integer(record(item.count).posts) }),
  };
}

function summary(value: unknown): PostSummary {
  const item = record(value);
  const id = string(item.id);
  if (!postId.test(id)) throw new InvalidResponseError("Invalid Ghost post ID");
  return {
    id,
    title: string(item.title),
    slug: string(item.slug),
    url: webUrl(item.url),
    publishedAt: string(item.published_at),
    updatedAt: string(item.updated_at),
    authors: array(item.authors).map((author) => string(record(author).name)),
    tags: array(item.tags).map(tag),
    ...(item.excerpt === null || item.excerpt === undefined
      ? {}
      : { excerpt: string(item.excerpt) }),
  };
}

/** Read published posts and tags with a site's read-only Ghost Content API key. */
export class Ghost implements BlogProvider {
  static readonly key = "ghost";
  static readonly requiresKey = true;
  static readonly capabilities = {
    posts: true,
    post: true,
    categories: false,
    tags: true,
  } as const;
  readonly name = Ghost.key;
  readonly #get;
  readonly #key: string;

  constructor(config: BlogConfig) {
    if (!config.apiKey || /[:\s]/u.test(config.apiKey)) {
      throw new BlogInputError(
        "Ghost requires a Content API key. Supply apiKey or set GHOST_URL and GHOST_CONTENT_API_KEY for this site.",
      );
    }
    this.#key = config.apiKey;
    this.#get = createClient(config, Ghost.key);
  }

  capabilities() {
    return Ghost.capabilities;
  }

  posts(options?: ListOptions): Promise<Page<PostSummary>> {
    return this.#list("posts", summary, options);
  }

  tags(options?: ListOptions): Promise<Page<Term>> {
    return this.#list("tags", tag, options);
  }

  async #list<T>(
    kind: "posts" | "tags",
    map: (item: unknown) => T,
    options?: ListOptions,
  ): Promise<Page<T>> {
    const paging = pagination(options);
    const { data } = await this.#get(
      `ghost/api/content/${kind}/`,
      {
        key: this.#key,
        page: paging.page,
        limit: paging.perPage,
        ...(kind === "posts" ? { fields, include: "authors,tags" } : { include: "count.posts" }),
      },
      options?.signal,
    );
    const body = record(data);
    const meta = record(record(body.meta).pagination);
    if (meta.page !== paging.page || meta.limit !== paging.perPage) {
      throw new InvalidResponseError("Ghost returned a different page");
    }
    return pageOf(array(body[kind]).map(map), paging, integer(meta.total));
  }

  async post(id: string, options?: RequestOptions): Promise<Post> {
    if (typeof id !== "string" || !postId.test(id))
      throw new BlogInputError("Ghost post IDs are 24 hexadecimal characters");
    const { data } = await this.#get(
      `ghost/api/content/posts/${id}/`,
      {
        key: this.#key,
        fields: `${fields},html`,
        include: "authors,tags",
      },
      options?.signal,
    );
    const item = record(array(record(data).posts)[0]);
    const post = summary(item);
    if (post.id !== id) throw new InvalidResponseError("Ghost returned a different post");
    return item.html === null || item.html === undefined
      ? post
      : { ...post, html: string(item.html) };
  }
}
