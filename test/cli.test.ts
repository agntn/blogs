import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vite-plus/test";

function run(...args: readonly string[]) {
  return spawnSync(process.execPath, ["src/cli.ts", ...args], {
    cwd: new URL("../", import.meta.url),
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: undefined },
    timeout: 5000,
  });
}

describe("blogs CLI", () => {
  it("explains how to read another slice of a post", () => {
    const help = run("post", "--help");
    expect(help.status).toBe(0);
    expect(help.stdout).toMatch(/blogs post .*url.*id/iu);
    expect(help.stdout).toContain("--offset");
    expect(help.stdout).toContain("--limit");
  });

  it("lists providers in text and JSON", () => {
    const text = run("providers");
    expect(text.status).toBe(0);
    expect(text.stdout).toMatch(/ghost: .*key required/u);
    const json = run("providers", "--json");
    expect(json.status).toBe(0);
    expect(JSON.parse(json.stdout)).toHaveProperty(
      "providers",
      expect.arrayContaining([expect.objectContaining({ name: "wordpress", requiresKey: false })]),
    );
  });

  it("reports the CLI spelling of an invalid page size", () => {
    const error = run("posts", "https://example.org", "--per-page", "101");
    expect(error.status).toBe(1);
    expect(error.stderr).toContain("--per-page");
    expect(error.stdout).toBe("");
  });
});
