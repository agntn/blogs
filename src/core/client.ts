// Bun's built-in fetch and its "undici" shim ignore the DNS guard on the dispatcher.
import { Agent, fetch as packageFetch } from "undici/index.js";
import { version } from "../version.ts";
import {
  BlogError,
  BlogInputError,
  HTTPError,
  InvalidResponseError,
  responseError,
} from "./errors.ts";
import { publicLookup } from "./network.ts";
import type { BlogConfig, RequestOptions } from "./types.ts";

const MAX_BYTES = 8 * 1024 * 1024;
let agent: Agent | undefined;

interface ResponseBody extends AsyncIterable<Uint8Array> {
  cancel(): Promise<void>;
}

const formats = {
  JSON: { accept: "application/json", type: /^application\/(?:[\w.+-]+\+)?json\s*(?:;|$)/iu },
  RSS: {
    accept: "application/rss+xml, application/xml, text/xml",
    type: /^(?:application\/(?:rss\+)?xml|text\/xml)\s*(?:;|$)/iu,
  },
};

interface ReadOptions extends RequestOptions {
  readonly provider: string;
  readonly timeout?: number;
  readonly format: keyof typeof formats;
}

async function readText(body: Readonly<ResponseBody>): Promise<string> {
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  for await (const chunk of body) {
    bytes += chunk.byteLength;
    if (bytes > MAX_BYTES) throw new InvalidResponseError("Response exceeds 8 MiB.");
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

interface Reply {
  readonly data: unknown;
  readonly headers: Pick<Headers, "get">;
}

async function fetchText(url: URL, options: Required<Omit<ReadOptions, "timeout">>) {
  const { provider, signal, format } = options;
  const { accept, type } = formats[format];
  const init = {
    headers: { accept, "user-agent": `@agntn/blogs/${version}` },
    redirect: "manual" as const,
    dispatcher: (agent ??= new Agent({ connect: { lookup: publicLookup }, connections: 4 })),
    signal,
  };
  const response = await (process.versions.bun ? packageFetch : fetch)(url, init);
  const { headers, body, status } = response;
  if (response.ok && body && type.test(headers.get("content-type") ?? "")) {
    return { text: await readText(body), headers };
  }
  await body?.cancel();
  if (!response.ok) throw responseError(provider, status, headers.get("retry-after"));
  throw new InvalidResponseError(`Expected ${format}. Check the blog URL and provider.`);
}

export async function requestText(url: URL, options: ReadOptions) {
  const { provider, signal, format } = options;
  signal?.throwIfAborted();
  const deadline = AbortSignal.timeout(options.timeout ?? 15_000);
  const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
  combined.throwIfAborted();
  try {
    return await fetchText(url, { provider, signal: combined, format });
  } catch (error) {
    combined.throwIfAborted();
    if (error instanceof BlogError) throw error;
    if (error instanceof Error && error.cause instanceof BlogInputError) throw error.cause;
    throw new HTTPError(provider, 0, `Could not read the response from ${url.host}`);
  }
}

export function createClient(config: BlogConfig, provider: string) {
  return async (
    path: string,
    query: Readonly<Record<string, string | number>>,
    signal?: AbortSignal,
  ): Promise<Reply> => {
    const url = new URL(path, config.url);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
    const { text, headers } = await requestText(url, {
      provider,
      signal,
      timeout: config.timeout,
      format: "JSON",
    });
    try {
      return { data: JSON.parse(text) as unknown, headers };
    } catch {
      throw new InvalidResponseError("The blog returned invalid JSON");
    }
  };
}
