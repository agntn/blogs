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
import type { BlogConfig } from "./types.ts";

const MAX_BYTES = 8 * 1024 * 1024;
let agent: Agent | undefined;

interface ResponseBody extends AsyncIterable<Uint8Array> {
  cancel(): Promise<void>;
}

async function readJson(
  body: Readonly<ResponseBody> | null,
  type: string | null,
): Promise<unknown> {
  if (!body || !type || !/^application\/(?:[\w.+-]+\+)?json\s*(?:;|$)/iu.test(type)) {
    await body?.cancel();
    throw new InvalidResponseError("Expected a JSON response. Check the blog URL and provider.");
  }
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  for await (const chunk of body) {
    bytes += chunk.byteLength;
    if (bytes > MAX_BYTES)
      throw new InvalidResponseError("Response exceeds 8 MiB. Request a smaller page.");
    text += decoder.decode(chunk, { stream: true });
  }
  try {
    return JSON.parse(text + decoder.decode()) as unknown;
  } catch {
    throw new InvalidResponseError("The blog returned invalid JSON");
  }
}

interface Reply {
  readonly data: unknown;
  readonly headers: Pick<Headers, "get">;
}

async function request(url: URL, provider: string, signal: AbortSignal): Promise<Reply> {
  const init = {
    headers: { accept: "application/json", "user-agent": `@agntn/blogs/${version}` },
    redirect: "manual" as const,
    dispatcher: (agent ??= new Agent({ connect: { lookup: publicLookup }, connections: 4 })),
    signal,
  };
  signal.throwIfAborted();
  const response = await (process.versions.bun ? packageFetch : fetch)(url, init);
  if (!response.ok) {
    await response.body?.cancel();
    throw responseError(provider, response.status, response.headers.get("retry-after"));
  }
  const { headers, body } = response;
  return { data: await readJson(body, headers.get("content-type")), headers };
}

export function createClient(config: BlogConfig, provider: string) {
  return async (
    path: string,
    query: Readonly<Record<string, string | number>>,
    signal?: AbortSignal,
  ): Promise<Reply> => {
    signal?.throwIfAborted();
    const url = new URL(path, config.url);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
    const deadline = AbortSignal.timeout(config.timeout ?? 15_000);
    const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
    try {
      return await request(url, provider, combined);
    } catch (error) {
      combined.throwIfAborted();
      if (error instanceof BlogError) throw error;
      if (error instanceof Error && error.cause instanceof BlogInputError) throw error.cause;
      throw new HTTPError(provider, 0, `Could not read the response from ${url.host}`);
    }
  };
}
