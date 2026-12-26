import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  AuthError,
  BlogInputError,
  create,
  HTTPError,
  InvalidResponseError,
  PaymentError,
  RateLimitError,
} from "../src/index.ts";
import { publicLookup } from "../src/core/network.ts";

const site = { url: "https://example.org/" };
const { lookup } = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup }));

afterEach(() => {
  vi.unstubAllGlobals();
  lookup.mockReset();
});

describe("blog URLs", () => {
  it.each([
    "file:///etc/hosts",
    "http://example.org/",
    "https://localhost./",
    "https://x.localhost/",
    "https://127.1/",
    "https://0x7f000001/",
    "https://[::1]/",
    "https://[::ffff:192.168.1.1]/",
    "https://[fc00::1]/",
    "https://169.254.169.254/",
    "https://10.0.0.1/",
    "https://key:private@example.org/",
    "https://example.org/?key=private",
    "https://example.org/#private",
  ])("rejects %s without echoing credentials", (url) => {
    expect(() => create("wordpress", { url })).toThrow(BlogInputError);
    expect(() => create("wordpress", { url })).not.toThrow(/private/u);
  });

  it("rejects a mixed DNS answer at connection time, even after an earlier public answer", async () => {
    const external = { address: "93.184.216.34", family: 4 };
    const internal = { address: "127.0.0.1", family: 4 };
    lookup.mockResolvedValueOnce([external]).mockResolvedValueOnce([external, internal]);
    const connect = () => {
      const { promise, resolve, reject } = Promise.withResolvers<unknown>();
      publicLookup("example.org", { all: true }, (error, addresses) => {
        if (error) reject(error);
        else resolve(addresses);
      });
      return promise;
    };
    await expect(connect()).resolves.toEqual([external]);
    await expect(connect()).rejects.toThrow(BlogInputError);
  });
});

describe("response handling", () => {
  it.each([
    [401, AuthError],
    [402, PaymentError],
    [403, PaymentError],
    [404, HTTPError],
    [429, RateLimitError],
  ] as const)(
    "keeps status %i without reading the server's error body",
    async (status, ErrorClass) => {
      vi.stubGlobal("fetch", () =>
        Promise.resolve(new Response("private", { status, headers: { "Retry-After": "12" } })),
      );
      const result = create("wordpress", site).posts();
      await expect(result).rejects.toBeInstanceOf(ErrorClass);
      await expect(result).rejects.toMatchObject({
        provider: "wordpress",
        statusCode: status,
      });
      await expect(result).rejects.not.toThrow(/private/u);
      if (status === 429) await expect(result).rejects.toMatchObject({ retryAfter: "12" });
    },
  );

  it("refuses redirects instead of forwarding a key or following a private Location", async () => {
    const request = vi.fn((_url: URL, _init: { readonly redirect: string }) =>
      Promise.resolve(
        new Response(null, { status: 302, headers: { location: "https://127.0.0.1/" } }),
      ),
    );
    vi.stubGlobal("fetch", request);
    await expect(create("ghost", { ...site, apiKey: "sensitive" }).posts()).rejects.toMatchObject({
      statusCode: 302,
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[1].redirect).toBe("manual");
  });

  it("drops URL-bearing transport errors and their causes", async () => {
    vi.stubGlobal("fetch", (url: URL) => Promise.reject(new TypeError(url.href)));
    const result = create("ghost", { ...site, apiKey: "sensitive" }).posts();
    await expect(result).rejects.toMatchObject({
      statusCode: 0,
    });
    await expect(result).rejects.not.toThrow(/sensitive/u);
    await expect(result).rejects.not.toHaveProperty("cause");
  });

  it.each(["text/html", "application/json"])(
    "does not treat a %s error page as an empty collection",
    async (type) => {
      vi.stubGlobal("fetch", () =>
        Promise.resolve(new Response("<p>Not found</p>", { headers: { "content-type": type } })),
      );
      await expect(create("wordpress", site).posts()).rejects.toThrow(InvalidResponseError);
    },
  );

  it("counts streamed bytes and cancels excessive responses without trusting Content-Length", async () => {
    const cancel = vi.fn();
    const chunk = new Uint8Array(1024 * 1024).fill(32);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunk);
      },
      cancel,
    });
    vi.stubGlobal("fetch", () =>
      Promise.resolve(
        new Response(stream, {
          headers: { "content-type": "application/json", "content-length": "2" },
        }),
      ),
    );
    await expect(create("wordpress", site).posts()).rejects.toThrow(/8 MiB/u);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("propagates cancellation before and during fetch", async () => {
    const request = vi.fn((_url: URL, init: { readonly signal: AbortSignal }) => {
      const { promise, reject } = Promise.withResolvers<Response>();
      init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
      return promise;
    });
    vi.stubGlobal("fetch", request);
    const blog = create("wordpress", site);
    const reason = new Error("stop");
    await expect(blog.posts({ signal: AbortSignal.abort(reason) })).rejects.toBe(reason);
    expect(request).not.toHaveBeenCalled();
    const controller = new AbortController();
    const result = blog.posts({ signal: controller.signal });
    controller.abort(reason);
    await expect(result).rejects.toBe(reason);
    expect(request).toHaveBeenCalledOnce();
  });

  it("uses the requested timeout for the request signal", async () => {
    const reason = new DOMException("deadline", "TimeoutError");
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort(reason));
    try {
      await expect(create("wordpress", { ...site, timeout: 650 }).posts()).rejects.toBe(reason);
      expect(timeout).toHaveBeenCalledWith(650);
    } finally {
      timeout.mockRestore();
    }
  });
});
