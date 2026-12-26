import { InvalidResponseError } from "./errors.ts";

export function record(value: unknown): Readonly<Record<string, unknown>> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new InvalidResponseError("Expected an object in the blog response");
  }
  return value as Readonly<Record<string, unknown>>;
}

export function array(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) throw new InvalidResponseError("Expected a list in the blog response");
  return value;
}

export function string(value: unknown): string {
  if (typeof value !== "string")
    throw new InvalidResponseError("Expected text in the blog response");
  return value;
}

export function integer(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new InvalidResponseError("Expected a non-negative integer in the blog response");
  }
  return value;
}

export function webLink(value: unknown): URL {
  const url = URL.parse(string(value));
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new InvalidResponseError("Invalid web link in the blog response");
  }
  return url;
}

export function webUrl(value: unknown): string {
  return webLink(value).href;
}
