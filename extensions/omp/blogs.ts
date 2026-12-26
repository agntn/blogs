import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { registerOmpTools, type OmpResultView } from "@agntn/tools/omp";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import type * as BlogTools from "../../dist/tools.d.mts";

const sourceModulePath = fileURLToPath(new URL("../../src/tools.ts", import.meta.url));

/**
 * Compiled OMP resolves imports from literal specifiers.
 * @returns {Promise<typeof BlogTools>} Source in a checkout, otherwise the shipped build.
 */
function loadTools(): Promise<typeof BlogTools> {
  return (
    existsSync(sourceModulePath) ? import("../../src/tools.ts") : import("../../dist/tools.mjs")
  ) as Promise<typeof BlogTools>;
}

/**
 * Omit credentials, query strings and fragments even in invalid calls.
 * @param args - Partial or complete call.
 * @returns {string} Blog, provider and requested page or slice.
 */
function describeCall(args: Readonly<Record<string, unknown>>): string {
  const url = args["url"];
  const site = typeof url === "string" && url.length <= 2048 ? URL.parse(url) : null;
  const parts = [
    site?.protocol === "https:" ? `${site.host}${site.pathname}`.slice(0, 100) : "blog",
  ];
  for (const key of ["provider", "id", "page", "perPage", "offset", "limit"]) {
    const value = args[key];
    if (typeof value === "number" || typeof value === "string") {
      parts.push(`${key} ${String(value).slice(0, 64)}`);
    }
  }
  return parts.join(", ");
}

function scopeLabel(details: object): string {
  if (!("scope" in details)) return "";
  if (details.scope === "feed") return " in feed";
  return details.scope === "recent-posts" ? " from recent posts" : "";
}

/**
 * @param result - Host result, possibly partial.
 * @returns {string[]} Counts and continuation without the post body.
 */
function describeResult(result: OmpResultView): string[] {
  const { details } = result;
  if (!details || typeof details !== "object") return [];
  if ("providers" in details && Array.isArray(details.providers))
    return [`${details.providers.length} providers`];
  if ("items" in details && Array.isArray(details.items)) {
    return [`${details.items.length} items${scopeLabel(details)}`];
  }
  if ("nextOffset" in details && typeof details.nextOffset === "number")
    return [`nextOffset ${details.nextOffset}`];
  return [];
}

/**
 * Registers the read tools with the host's own text renderer.
 * @param pi - OMP extension API.
 */
export default async function blogsExtension(pi: ExtensionAPI): Promise<void> {
  pi.setLabel("Blogs");
  const { blogTools } = await loadTools();
  const read = { describeCall, describeResult };
  registerOmpTools(pi, blogTools, {
    renderers: {
      blogs_providers: { describeResult },
      blogs_posts: read,
      blogs_post: read,
      blogs_categories: read,
      blogs_tags: read,
    },
  });
}
