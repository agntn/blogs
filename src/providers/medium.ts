import { BlogInputError, InvalidResponseError } from "../core/errors.ts";
import { FeedProvider, recentPage } from "../core/feed.ts";
import { pagination } from "../core/page.ts";
import type { BlogConfig, ListOptions, Page, Term } from "../core/types.ts";

function mediumPath(path: string): string {
  const home = path.startsWith("/feed/")
    ? path.slice(5)
    : path.replace(/^(\/@[^/]+)\/feed$/u, "$1");
  if (/^\/@\w+(?:[.-]\w+)*$/u.test(home) || /^\/tag\/\w+(?:-\w+)*$/u.test(home)) {
    return `/feed${home}`;
  }
  const publication = /^\/(\w+(?:-\w+)*)(?:\/tagged\/\w+(?:-\w+)*)?$/u.exec(home)?.[1];
  if (
    !publication ||
    /^(?:feed|p|tag|tagged|search|me|m|about|topics|membership|signin)$/iu.test(publication) ||
    /-[a-f0-9]{10,12}$/u.test(publication)
  ) {
    throw new BlogInputError("Pass a Medium profile, publication or tag URL");
  }
  return `/feed${home}`;
}

function feedUrl(input: string): string {
  const url = new URL(input);
  if (url.hostname === "www.medium.com") url.hostname = "medium.com";
  const path = url.pathname.replace(/\/$/u, "");
  if (url.hostname === "medium.com") {
    url.pathname = mediumPath(path);
  } else {
    if (path && path !== "/feed") {
      throw new BlogInputError("Pass the Medium site's homepage or /feed URL");
    }
    url.pathname = "/feed";
  }
  return url.href;
}

/** Reads public Medium stories and the tags represented in the current RSS feed. */
export class Medium extends FeedProvider {
  static readonly key = "medium";

  constructor(config: BlogConfig) {
    super({ ...config, url: feedUrl(config.url) }, Medium.key);
  }

  protected override identity(guid: string | undefined, url: URL): { readonly id: string } {
    const id =
      guid === undefined
        ? /(?:^\/p\/|-)([a-f0-9]{10,12})\/?$/u.exec(url.pathname)?.[1]
        : /^https:\/\/medium\.com\/p\/([a-f0-9]{10,12})$/u.exec(guid)?.[1];
    if (!id) throw new InvalidResponseError("Invalid Medium post ID.");
    return { id };
  }

  override async tags(options?: ListOptions): Promise<Page<Term>> {
    const paging = pagination(options);
    const tags = new Map<string, Term>();
    for (const post of await this.feed(options?.signal)) {
      for (const tag of post.tags ?? []) tags.set(tag.id, tag);
    }
    return recentPage([...tags.values()], { ...paging, scope: "feed" });
  }
}
