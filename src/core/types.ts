/** Identifiers are opaque strings. Blogger IDs in particular can exceed 2^53. */
export interface Term {
  readonly id: string;
  readonly name: string;
  readonly slug?: string;
  readonly url?: string;
  readonly count?: number;
}

export interface PostSummary {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly slug?: string;
  readonly publishedAt?: string;
  readonly updatedAt?: string;
  readonly authors: readonly string[];
  readonly excerpt?: string;
  readonly categories?: readonly Term[];
  readonly tags?: readonly Term[];
}

export interface Post extends PostSummary {
  /** A feed copy can be shorter than the article at the public link. */
  readonly scope?: "feed";
  /** Original, untrusted markup. Absent when the blog withholds the body. */
  readonly html?: string;
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly page: number;
  readonly perPage: number;
  /** When set, total and nextPage describe this selection, not the blog's entire archive. */
  readonly scope?: "feed" | "recent-posts";
  readonly total?: number;
  /** null means the end. Missing means the server did not report enough information. */
  readonly nextPage?: number | null;
}

export interface RequestOptions {
  readonly signal?: AbortSignal;
}

export interface ListOptions extends RequestOptions {
  /** One-based, defaults to 1. */
  readonly page?: number;
  /** From 1 to 100. Defaults to 10. */
  readonly perPage?: number;
}

export interface ProviderCapabilities {
  readonly posts: true;
  readonly post: true;
  readonly categories: boolean;
  readonly tags: boolean;
}

export interface BlogProvider {
  readonly name: string;
  capabilities(): ProviderCapabilities;
  posts(options?: ListOptions): Promise<Page<PostSummary>>;
  post(id: string, options?: RequestOptions): Promise<Post>;
  categories?(options?: ListOptions): Promise<Page<Term>>;
  tags?(options?: ListOptions): Promise<Page<Term>>;
}

export interface BlogConfig {
  /** The HTTPS home of the blog, including any subdirectory. */
  readonly url: string;
  /** Ghost Content API key for this blog only. Never pass an Admin API key. */
  readonly apiKey?: string;
  /** Deadline for each HTTP request, including the body, in milliseconds. */
  readonly timeout?: number;
}

/** Metadata is available without a site, credentials or a network request. */
export interface ProviderClass {
  readonly key: string;
  readonly capabilities: ProviderCapabilities;
  readonly requiresKey?: boolean;
  new (config: BlogConfig): BlogProvider;
}

export interface ProviderInfo {
  readonly name: string;
  readonly capabilities: ProviderCapabilities;
  readonly requiresKey: boolean;
}
