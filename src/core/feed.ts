import { requestText } from "./client.ts";
import { BlogInputError } from "./errors.ts";
import { pageOf, pagination } from "./page.ts";
import type {
  BlogConfig,
  BlogProvider,
  ListOptions,
  Page,
  Post,
  PostSummary,
  RequestOptions,
  Term,
} from "./types.ts";

type Selection = Required<Pick<Page<unknown>, "page" | "perPage" | "scope">>;

export function recentPage<T>(items: readonly T[], selection: Selection): Page<T> {
  const { page, perPage, scope } = selection;
  const start = (page - 1) * perPage;
  return { ...pageOf(items.slice(start, start + perPage), selection, items.length), scope };
}

export abstract class FeedProvider implements BlogProvider {
  static readonly capabilities = {
    posts: true,
    post: true,
    categories: false,
    tags: true,
  } as const;
  readonly name: string;
  readonly #url: URL;
  readonly #timeout?: number;

  protected constructor(config: BlogConfig, name: string) {
    this.name = name;
    this.#url = new URL(config.url);
    this.#timeout = config.timeout;
  }

  capabilities() {
    return FeedProvider.capabilities;
  }

  protected abstract identity(guid: string | undefined, url: URL): Pick<Post, "id" | "slug">;
  abstract tags(options?: ListOptions): Promise<Page<Term>>;

  protected async feed(signal?: AbortSignal, includeHtml = false): Promise<readonly Post[]> {
    const { text } = await requestText(this.#url, {
      provider: this.name,
      format: "RSS",
      timeout: this.#timeout,
      signal,
    });
    const { parseRss } = await import("./rss.ts");
    signal?.throwIfAborted();
    return parseRss(text, {
      provider: this.name,
      includeHtml,
      identify: (guid, url) => this.identity(guid, url),
    });
  }

  posts(options?: ListOptions): Promise<Page<PostSummary>> {
    return this.feedPage(options, false);
  }

  async feedPage(options: ListOptions | undefined, includeHtml: boolean): Promise<Page<Post>> {
    const paging = pagination(options);
    const posts = await this.feed(options?.signal, includeHtml);
    return recentPage(posts, { ...paging, scope: "feed" });
  }

  async post(id: string, options?: RequestOptions): Promise<Post> {
    if (typeof id !== "string" || !id.trim())
      throw new BlogInputError("Pass a post ID from the feed.");
    const posts = await this.feed(options?.signal, true);
    const post = posts.find((entry) => entry.id === id);
    if (!post) throw new BlogInputError(`${this.name}: no post with this ID in the current feed.`);
    return { ...post, scope: "feed" };
  }
}
