import { dirname } from "node:path";
import { createEventExtensions } from "@agntn/tools/events";
import { createMcpServer as createToolServer } from "@agntn/tools/mcp";
import { loadPackageSkills } from "@agntn/tools/skills";
import type { Server } from "@modelcontextprotocol/server";
import { postEvents } from "./post-events.ts";
import { sourceChangeCheck } from "./source-change.ts";
import { blogTools } from "./tools.ts";
import { version } from "./version.ts";

const extensions = [
  ...(await loadPackageSkills(dirname(import.meta.dirname))),
  ...createEventExtensions(postEvents, { checkIntervalMs: 30_000 }),
];
const restart = "src/ changed under this server, restart it to load the new code";

/** Counted from the process start, so a pull during startup counts too. */
const changed = import.meta.url.endsWith(".ts")
  ? sourceChangeCheck(import.meta.dirname, performance.timeOrigin)
  : undefined;

/**
 * Creates an unconnected MCP server. From `src/`, it refuses every call once that tree changes.
 *
 * @returns {Server} Unconnected MCP server.
 */
export function createMcpServer(): Server {
  return createToolServer({ name: "blogs", version }, blogTools, {
    extensions,
    refuse: () => (changed?.() ? restart : undefined),
  }).server;
}
