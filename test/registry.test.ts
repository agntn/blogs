import { readdirSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  BlogInputError,
  create,
  describeProviders,
  type ProviderClass,
  resolveProvider,
  UnknownProviderError,
} from "../src/index.ts";
import { builtins } from "../src/providers/index.ts";
import { WordPress } from "../src/providers/wordpress.ts";

const url = "https://example.org/news/";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("provider selection", () => {
  it("knows each platform and exposes only the term collections the site supports", () => {
    const files = readdirSync(new URL("../src/providers/", import.meta.url)).filter(
      (file) => file.endsWith(".ts") && file !== "index.ts",
    );
    expect(new Set(builtins.map(({ key }) => `${key.split("-")[0]}.ts`))).toEqual(new Set(files));
    for (const info of describeProviders()) {
      const blog = create(info.name, { url: "https://example.org", apiKey: "fixture" });
      expect(blog.name).toBe(info.name);
      expect(blog.capabilities()).toEqual(info.capabilities);
      for (const operation of ["posts", "post", "categories", "tags"] as const) {
        expect(typeof blog[operation] === "function").toBe(info.capabilities[operation]);
      }
    }
  });

  it("uses hostname boundaries and honors explicit overrides", () => {
    vi.stubEnv("GHOST_URL", undefined);
    expect(resolveProvider("https://en.blog.wordpress.com")).toBe("wordpress-com");
    expect(resolveProvider("https://example.blogspot.com")).toBe("blogger");
    expect(resolveProvider("https://example.googleblog.com")).toBe("blogger");
    expect(resolveProvider("https://medium.com/@ev")).toBe("medium");
    expect(resolveProvider("https://ev.medium.com/")).toBe("medium");
    expect(resolveProvider("https://on.substack.com/")).toBe("substack");
    expect(resolveProvider("https://medium.com.example.org/")).toBe("wordpress");
    expect(resolveProvider("https://notsubstack.com/")).toBe("wordpress");
    expect(resolveProvider("https://example.org", "medium")).toBe("medium");
    expect(resolveProvider("https://example.org", "substack")).toBe("substack");
    expect(resolveProvider("https://on.substack.com/", "wordpress")).toBe("wordpress");
    vi.stubEnv("GHOST_URL", "https://author.medium.com/");
    expect(resolveProvider("https://author.medium.com/")).toBe("ghost");
    expect(resolveProvider("https://notwordpress.com")).toBe("wordpress");
    expect(resolveProvider("https://blogspot.com.example.org")).toBe("wordpress");
    expect(resolveProvider("https://example.wordpress.com", "ghost")).toBe("ghost");
    expect(() => resolveProvider(url, "missing")).toThrow(UnknownProviderError);
    expect(() => create("missing", { url })).toThrow(UnknownProviderError);
  });

  it("supports an extra provider without replacing a built-in", async () => {
    // Exercise a fresh module so the custom provider never escapes this test.
    vi.resetModules();
    const registry = await import("../src/core/registry.ts");
    const Base: ProviderClass = WordPress;
    class Reader extends Base {
      static override readonly key = "reader";
      override readonly name = Reader.key;
    }
    const before = registry.providers();
    expect(registry.has(Reader.key)).toBe(false);
    registry.register(Reader);
    expect(registry.providers()).toEqual([...before, "reader"]);
    expect(registry.create("reader", { url }).name).toBe("reader");
    expect(() => registry.register(WordPress)).toThrow(/duplicate/u);
    vi.resetModules();
  });
});

describe("page boundaries", () => {
  it.each([
    { page: 0 },
    { page: 1.5 },
    { page: Infinity },
    { perPage: 0 },
    { perPage: 101 },
    { perPage: NaN },
  ])("rejects invalid paging before a request %#", async (options) => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    await expect(create("wordpress", { url }).posts(options)).rejects.toThrow(BlogInputError);
    expect(request).not.toHaveBeenCalled();
  });
  it("does not invent a total or an end marker for a full page without headers", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(Response.json([{ id: 1, name: "Food" }])));
    const blog = create("wordpress", { url });
    const first = await blog.categories?.({ perPage: 1 });
    expect(first?.items).toEqual([{ id: "1", name: "Food" }]);
    expect(first?.total).toBeUndefined();
    expect(first?.nextPage).toBeUndefined();
    expect((await blog.categories?.({ perPage: 2 }))?.nextPage).toBeNull();
  });
});
