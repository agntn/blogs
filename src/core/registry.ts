import { builtins } from "../providers/index.ts";
import { BlogInputError, UnknownProviderError } from "./errors.ts";
import { blogUrl } from "./network.ts";
import type { BlogConfig, BlogProvider, ProviderClass, ProviderInfo } from "./types.ts";

const registry = new Map<string, ProviderClass>(
  builtins.map((provider) => [provider.key, provider]),
);

/**
 * Adds a provider for the lifetime of this module without replacing another provider.
 * @param provider - Constructor with a unique key and a capability description.
 */
export function register(provider: ProviderClass): void {
  if (!/^[a-z][a-z0-9-]*$/u.test(provider.key) || registry.has(provider.key)) {
    throw new BlogInputError(`Invalid or duplicate blog provider: ${provider.key}`);
  }
  registry.set(provider.key, provider);
}

export function providers(): string[] {
  return [...registry.keys()];
}

export function has(name: string): boolean {
  return registry.has(name);
}

export function describeProviders(): readonly ProviderInfo[] {
  return Array.from(registry, ([name, provider]) => ({
    name,
    capabilities: { ...provider.capabilities },
    requiresKey: provider.requiresKey ?? false,
  }));
}

function ghostSite(url: URL): boolean {
  const configured = process.env.GHOST_URL;
  if (!configured) return false;
  const site = URL.parse(configured);
  if (!site || site.search || site.hash || site.username || site.password) return false;
  if (!site.pathname.endsWith("/")) site.pathname += "/";
  return site.href === url.href;
}

/**
 * Chooses the configured platform without probing a site or sharing credentials between sites.
 * @param url - Blog homepage.
 * @param preferred - Explicit provider, taking precedence over URL hints.
 * @returns {string} Registered provider key. Unrecognized domains default to WordPress.
 */
export function resolveProvider(url: string, preferred?: string): string {
  const site = blogUrl(url);
  if (preferred !== undefined) {
    if (!has(preferred)) throw new UnknownProviderError(preferred);
    return preferred;
  }
  if (ghostSite(site)) return "ghost";
  const { hostname } = site;
  if (hostname.endsWith(".wordpress.com")) return "wordpress-com";
  if (/\.(?:blogspot|googleblog)\.com$/u.test(hostname)) return "blogger";
  if (/(?:^|\.)medium\.com$/u.test(hostname)) return "medium";
  if (/(?:^|\.)substack\.com$/u.test(hostname)) return "substack";
  return "wordpress";
}

/**
 * Binds a platform to a specific blog. This does not make an HTTP request.
 * @param provider - A registered platform name.
 * @param config - Blog homepage, optional timeout and site-specific Content API key.
 * @returns {BlogProvider} A reader for the given site.
 */
export function create(provider: string, config: BlogConfig): BlogProvider {
  const Provider = registry.get(provider);
  if (!Provider) throw new UnknownProviderError(provider);
  const site = blogUrl(config.url);
  const { timeout } = config;
  if (
    timeout !== undefined &&
    (!Number.isInteger(timeout) || timeout < 1 || timeout > 2_147_483_647)
  ) {
    throw new BlogInputError("timeout must be an integer from 1 to 2147483647 milliseconds");
  }
  const apiKey =
    config.apiKey ??
    (provider === "ghost" && ghostSite(site) ? process.env.GHOST_CONTENT_API_KEY : undefined);
  return new Provider({ url: site.href, timeout, apiKey });
}
