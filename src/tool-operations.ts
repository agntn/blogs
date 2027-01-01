import { sanitizeLine, sanitizeText, type ToolResult } from "@agntn/tools";
import {
  create,
  describeProviders,
  resolveProvider,
  UnsupportedOperationError,
  type BlogProvider,
  type ListOptions,
  type Page,
  type Post,
  type PostSummary,
  type ProviderInfo,
  type Term,
} from "./index.ts";
import { DEFAULT_LIMIT, MAX_LIMIT } from "./tool-contract.ts";

interface Site {
  readonly url: string;
  readonly provider?: string;
}

interface PostRequest extends Site {
  readonly id: string;
  readonly offset?: number;
  readonly limit?: number;
}

/** A post with a continuation into its HTML. */
export type PostSlice = Post & {
  readonly provider: string;
  readonly offset: number;
  readonly nextOffset: number | null;
};
/** The provider that supplied the page also handles its continuation. */
export type BlogPage<T> = Page<T> & { readonly provider: string };

/**
 * A page limit alone can't bound excerpts, author lists or other fields from a remote site.
 * @param data - Result without HTML.
 * @param hint - How to request less data.
 */
function checkSize(data: unknown, hint: string): void {
  if (JSON.stringify(data).length > 128_000) {
    throw new RangeError(`Blog metadata exceeds the tool's output limit. ${hint}`);
  }
}

/**
 * @param site - Blog home and optional provider override.
 * @returns {BlogProvider} Provider configured for this blog.
 */
function blog(site: Site): BlogProvider {
  return create(resolveProvider(site.url, site.provider), { url: site.url });
}

/**
 * @returns {ToolResult} Registered providers, without opening a connection.
 */
export function listProviders(): ToolResult<{ readonly providers: readonly ProviderInfo[] }> {
  const providers = describeProviders();
  checkSize(providers, "Use a smaller provider registry.");
  const lines = providers.map(({ name, capabilities, requiresKey }) => {
    const operations = Object.entries(capabilities)
      .filter(([, supported]) => supported)
      .map(([key]) => key);
    return `${sanitizeLine(name)}: ${operations.join(", ")} (${requiresKey ? "key required" : "no key"})`;
  });
  return { content: [{ type: "text", text: lines.join("\n") }], details: { providers } };
}

/**
 * @param post - Blog post metadata.
 * @returns {string} ID and public link for follow-up reads.
 */
function describePost(post: PostSummary): string {
  const authors = post.authors.length ? ` by ${post.authors.map(sanitizeLine).join(", ")}` : "";
  const date = post.publishedAt ? ` (${sanitizeLine(post.publishedAt)})` : "";
  const update =
    post.updatedAt && post.updatedAt !== post.publishedAt
      ? ` (updated ${sanitizeLine(post.updatedAt)})`
      : "";
  return `${sanitizeLine(post.id)}: ${sanitizeLine(post.title)}${authors}${date}${update}\n  ${sanitizeLine(post.url)}`;
}

/**
 * @param term - Category or tag.
 * @returns {string} Term and optional post count and link.
 */
function describeTerm(term: Term): string {
  const count = term.count === undefined ? "" : ` (posts: ${term.count})`;
  const url = term.url ? ` ${sanitizeLine(term.url)}` : "";
  return `${sanitizeLine(term.id)}: ${sanitizeLine(term.name)}${count}${url}`;
}

/**
 * @template T - Post summary or term.
 * @param details - Page with the provider that answered.
 * @param describe - One entry for the reader.
 * @returns {ToolResult} Page with continuation instructions.
 */
function pageResult<T>(
  details: BlogPage<T>,
  describe: (item: T) => string,
): ToolResult<BlogPage<T>> {
  checkSize(details, "Request fewer items per page.");
  const { provider, items, page, perPage, nextPage, total } = details;
  const count = total === undefined ? `${items.length} items` : `${items.length} of ${total} items`;
  const lines = [`${sanitizeLine(provider)}: page ${page}, perPage ${perPage}, ${count}`];
  if (details.scope === "feed") lines.push("Current RSS feed only, not the full archive.");
  if (details.scope === "recent-posts") lines.push("Tags from the latest 20 posts only.");
  for (const item of items) lines.push(describe(item));
  if (nextPage === undefined)
    lines.push(`More pages unknown. Try page ${page + 1} with perPage ${perPage}.`);
  else
    lines.push(
      nextPage === null ? "End of list." : `nextPage: ${nextPage} (keep perPage ${perPage})`,
    );
  return { content: [{ type: "text", text: lines.join("\n") }], details };
}

/**
 * @param input - Blog and paging options.
 * @param signal - Call cancellation.
 * @returns {Promise<ToolResult>} One page of post summaries.
 */
export async function listPosts(
  input: Site & ListOptions,
  signal?: AbortSignal,
): Promise<ToolResult<BlogPage<PostSummary>>> {
  const source = blog(input);
  const page = await source.posts({ page: input.page, perPage: input.perPage, signal });
  return pageResult({ ...page, provider: source.name }, describePost);
}

/**
 * @param operation - Taxonomy requested by the caller.
 * @param input - Blog, paging options and cancellation.
 * @returns {Promise<ToolResult>} One page of terms.
 */
export async function listTerms(
  operation: "categories" | "tags",
  input: Site & ListOptions,
): Promise<ToolResult<BlogPage<Term>>> {
  const source = blog(input);
  const page = await source[operation]?.({
    page: input.page,
    perPage: input.perPage,
    signal: input.signal,
  });
  if (!page) throw new UnsupportedOperationError(source.name, operation);
  return pageResult({ ...page, provider: source.name }, describeTerm);
}

/**
 * Walk only as far as the slice, without splitting surrogate pairs.
 * @param html - Original markup.
 * @param range - Offset and length in Unicode code points.
 * @returns {object} Slice and the start of the next one.
 */
function sliceHtml(html: string, range: { readonly offset: number; readonly limit: number }) {
  let index = 0;
  let start = 0;
  let count = 0;
  for (const point of html) {
    if (count === range.offset + range.limit) break;
    index += point.length;
    count += 1;
    if (count === range.offset) start = index;
  }
  if (count < range.offset) throw new RangeError("Offset exceeds the length of the post HTML.");
  return { html: html.slice(start, index), nextOffset: index < html.length ? count : null };
}

/**
 * @param input - Requested slice in Unicode code points.
 * @returns {object} Resolved range, checked before fetching the post.
 */
function postRange(input: PostRequest) {
  const { offset = 0, limit = DEFAULT_LIMIT } = input;
  if (!Number.isSafeInteger(offset) || offset < 0)
    throw new RangeError("Offset must be a nonnegative integer.");
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new RangeError(`Limit must be an integer from 1 to ${MAX_LIMIT}.`);
  }
  return { offset, limit };
}

/**
 * @param input - Blog, post ID and optional HTML range.
 * @param signal - Call cancellation.
 * @returns {Promise<ToolResult>} Metadata and the requested slice of untrusted HTML.
 */
export async function readPost(
  input: PostRequest,
  signal?: AbortSignal,
): Promise<ToolResult<PostSlice>> {
  const range = postRange(input);
  const { offset } = range;
  const source = blog(input);
  const { html, ...post } = await source.post(input.id, { signal });
  checkSize(post, "Read the post on the blog instead.");
  const slice = html === undefined ? { nextOffset: null } : sliceHtml(html, range);
  const details: PostSlice = { ...post, ...slice, provider: source.name, offset };
  const next = details.nextOffset === null ? "end" : `nextOffset: ${details.nextOffset}`;
  const body =
    details.html === undefined
      ? "HTML unavailable."
      : `HTML (offset: ${offset}, ${next}):\n${sanitizeText(details.html)}`;
  const scope = post.scope === "feed" ? "RSS feed copy. The article may be longer.\n" : "";
  const preview =
    html === undefined && post.scope === "feed" && post.excerpt
      ? `\nExcerpt: ${sanitizeText(post.excerpt)}`
      : "";
  const text = `${sanitizeLine(source.name)}: ${describePost(post)}\n${scope}${body}${preview}`;
  return { content: [{ type: "text", text }], details };
}
