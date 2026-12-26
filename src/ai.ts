import { toAiTools, type AiTools } from "@agntn/tools/ai";
import { blogTools } from "./tools.ts";

/** AI SDK tools keyed by the same names as MCP, Pi and OMP. */
export const blogsAiTools: AiTools<typeof blogTools> = toAiTools(blogTools);
