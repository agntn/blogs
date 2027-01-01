import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createMcpServer } from "@agntn/blogs/mcp";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const pkg = join(import.meta.dirname, "node_modules/@agntn/blogs");
const names = (await readdir(join(pkg, "skills"))).sort();
const stdio = new StdioClientTransport({
  command: process.execPath,
  args: [join(pkg, "dist/cli.mjs"), "mcp"],
});
const [reader, writer] = InMemoryTransport.createLinkedPair();
const server = createMcpServer();
await server.connect(writer);
try {
  for (const transport of [reader, stdio]) {
    const client = new Client({ name: "blogs-consumer", version: "1" });
    try {
      await client.connect(transport);
      const catalog = new SkillsClient(client);
      const { skills } = await catalog.list();
      assert.deepEqual(skills.map(({ frontmatter }) => frontmatter.name).sort(), names);
      for (const listed of skills) {
        const { skill } = await catalog.get(listed.uri);
        assert.deepEqual(skill, listed);
        const { name, description } = skill.frontmatter;
        const manifest = await readFile(join(pkg, "skills", name, "SKILL.md"));
        assert.ok(manifest.includes(`description: ${JSON.stringify(description)}`));
        const file = await catalog.read(skill);
        assert.equal(file.verified, true);
        assert.deepEqual(Buffer.from(file.bytes), manifest);
      }
      const { tools } = await client.listTools();
      assert.ok(tools.some(({ name }) => name === "blogs_providers"));
      const result = await client.callTool({ name: "blogs_providers", arguments: {} });
      assert.ok(JSON.stringify(result.content).includes("wordpress-com"));
    } finally {
      await client.close();
    }
  }
} finally {
  await server.close();
}
