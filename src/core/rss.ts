import { SaxesParser } from "saxes";
import { string, webLink } from "./data.ts";
import { InvalidResponseError } from "./errors.ts";
import type { Post } from "./types.ts";

interface FeedOptions {
  readonly provider: string;
  readonly includeHtml: boolean;
  readonly identify: (guid: string | undefined, url: URL) => Pick<Post, "id" | "slug">;
}

function invalid(): never {
  throw new InvalidResponseError(
    "Expected a well-formed RSS feed without a document type declaration.",
  );
}

function fieldName(uri: string, local: string): string {
  switch (uri) {
    case "":
      return local;
    case "http://purl.org/dc/elements/1.1/":
      return `dc:${local}`;
    case "http://purl.org/rss/1.0/modules/content/":
      return `content:${local}`;
    case "http://www.w3.org/2005/Atom":
      return `atom:${local}`;
    default:
      return "";
  }
}

function timestamp(value: string): string {
  const date = Date.parse(value);
  if (!Number.isFinite(date)) throw new InvalidResponseError("Invalid RSS date.");
  return new Date(date).toISOString();
}

function isPermalink(flag: string | undefined): boolean {
  return flag === undefined || flag === "true";
}

class Item {
  #guidIsPermalink = false;
  readonly #fields = new Map<string, string>();
  readonly #authors = new Set<string>();
  readonly #tags = new Set<string>();

  add(name: string, text: string, permalink: string | undefined): void {
    const value = name === "content:encoded" ? text : text.trim();
    if (name === "category") {
      if (value) this.#tags.add(value);
    } else if (name === "dc:creator" || name === "author") {
      if (value) this.#authors.add(value);
    } else {
      if (this.#fields.has(name)) invalid();
      if (name === "guid") this.#guidIsPermalink = isPermalink(permalink);
      this.#fields.set(name, value);
    }
  }

  post(identify: FeedOptions["identify"]): Post {
    const guid = this.#fields.get("guid");
    const url = webLink(this.#fields.get("link") ?? (this.#guidIsPermalink ? guid : undefined));
    const published = this.#fields.get("pubDate") || this.#fields.get("atom:published");
    const updated = this.#fields.get("atom:updated");
    const excerpt = this.#fields.get("description");
    const html = this.#fields.get("content:encoded");
    return {
      ...identify(guid, url),
      title: string(this.#fields.get("title")),
      url: url.href,
      authors: [...this.#authors],
      ...(published && { publishedAt: timestamp(published) }),
      ...(updated && { updatedAt: timestamp(updated) }),
      ...(this.#tags.size > 0 && { tags: Array.from(this.#tags, (name) => ({ id: name, name })) }),
      ...(excerpt && { excerpt }),
      ...(html !== undefined && { html }),
    };
  }
}

const metadata =
  /^(?:guid|title|link|pubDate|atom:published|atom:updated|category|dc:creator|author|description)$/u;

export function parseRss(xml: string, options: FeedOptions): readonly Post[] {
  const parser = new SaxesParser({ xmlns: true, position: false });
  const posts: Post[] = [];
  const ids = new Set<string>();
  let depth = 0;
  let nodes = 0;
  let channel = false;
  let item: Item | undefined;
  let field = "";
  let value = "";

  function countNode(): void {
    if (++nodes > 20_000 || depth > 32)
      throw new InvalidResponseError("RSS structure exceeds the parsing limit.");
  }

  function openChannel(name: string): void {
    if (depth === 1) {
      if (name !== "rss") invalid();
    } else if (depth === 2) {
      if (channel || name !== "channel") invalid();
      channel = true;
    } else if (name === "generator") {
      field = name;
    } else if (name === "item") {
      item = new Item();
    }
  }

  function append(text: string): void {
    if (field) value += text;
  }

  parser.on("error", invalid);
  parser.on("doctype", invalid);
  parser.on("attribute", countNode);
  parser.on("opentag", ({ uri, local }) => {
    depth += 1;
    countNode();
    if (field) invalid();
    const name = fieldName(uri, local);
    if (depth <= 3) openChannel(name);
    else if (
      depth === 4 &&
      item &&
      (metadata.test(name) || (options.includeHtml && name === "content:encoded"))
    )
      field = name;
  });
  parser.on("text", append);
  parser.on("cdata", append);
  parser.on("closetag", ({ attributes }) => {
    if (field) {
      if (field === "generator" && value.trim().toLowerCase() !== options.provider) {
        throw new InvalidResponseError(`The RSS feed does not match ${options.provider}.`);
      }
      item?.add(field, value, attributes["isPermaLink"]?.value);
      field = "";
      value = "";
    }
    if (depth === 3 && item) {
      const post = item.post(options.identify);
      if (ids.has(post.id)) throw new InvalidResponseError("Duplicate RSS post ID.");
      ids.add(post.id);
      posts.push(post);
      item = undefined;
    }
    depth -= 1;
  });
  parser.write(xml).close();
  if (!channel) invalid();
  return posts;
}
