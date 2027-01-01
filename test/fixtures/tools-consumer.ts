import { blogTools } from "@agntn/blogs/tools";
import { toAiTools } from "@agntn/tools/ai";

const tools = toAiTools(blogTools.filter((tool) => tool.name === "blogs_providers"));
const result = await tools.blogs_providers.execute?.(
  {},
  { toolCallId: "probe", messages: [], context: undefined },
);

console.log(
  JSON.stringify({
    names: blogTools.map(({ name }) => name).sort(),
    selected: Object.keys(tools),
    result,
  }),
);
