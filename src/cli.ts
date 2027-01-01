#!/usr/bin/env node

import { existsSync } from "node:fs";
import { sep } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "@agntn/tools/cli";
import type { createMcpServer } from "./mcp.ts";
import { blogTools } from "./tools.ts";
import { version } from "./version.ts";

/** The same file from `src/cli.ts` and `dist/cli.mjs`; the npm package ships only `dist`. */
const sourceMcp = new URL("../src/mcp.ts", import.meta.url);
const sourceMcpPath = fileURLToPath(sourceMcp);

/**
 * Narrows the module a runtime URL import returned, which TypeScript types as `any`.
 * @param value - The imported module namespace.
 * @returns {value is { createMcpServer: typeof createMcpServer }} Whether it exports the server.
 */
function isMcpModule(value: unknown): value is { createMcpServer: typeof createMcpServer } {
  return typeof value === "object" && value !== null && "createMcpServer" in value;
}

/**
 * A checkout serves the live source with its restart guard, so a change needs no `pnpm build`.
 * Node never strips types under `node_modules`; `BLOGS_DIST=1` keeps the bundle for tests.
 * @returns {boolean} Whether Node can load the checkout's TypeScript.
 */
function servesSource(): boolean {
  return (
    process.env["BLOGS_DIST"] !== "1" &&
    !sourceMcpPath.includes(`${sep}node_modules${sep}`) &&
    existsSync(sourceMcpPath)
  );
}

/**
 * Keep the checkout import dynamic so the bundle ships without `src/`.
 * @returns {Promise<void>} Once the server listens.
 */
async function serveMcp(): Promise<void> {
  const entry = servesSource() ? sourceMcp : new URL("../dist/mcp.mjs", import.meta.url);
  const module: unknown = await import(entry.href);
  if (!isMcpModule(module)) throw new TypeError(`${entry.href} has no createMcpServer`);
  const { serveStdio } = await import("@agntn/tools/stdio");
  serveStdio(() => module.createMcpServer());
}

const argv = process.argv.slice(2);
if (argv.length === 1 && argv[0] === "mcp") {
  await serveMcp();
} else {
  await runCli(
    {
      name: "blogs",
      version,
      description:
        "Read posts, categories and tags from WordPress, Ghost, Blogger, Medium and Substack",
      tools: blogTools,
      mcp: true,
    },
    argv,
  );
}
