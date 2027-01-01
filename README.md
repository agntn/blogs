# @agntn/blogs

[![npm version](https://npmx.dev/api/registry/badge/version/@agntn/blogs)](https://npmx.dev/package/@agntn/blogs)
[![npm downloads](https://npmx.dev/api/registry/badge/downloads/@agntn/blogs)](https://npmx.dev/package/@agntn/blogs)
[![license](https://npmx.dev/api/registry/badge/license/@agntn/blogs)](https://npmx.dev/package/@agntn/blogs)
[![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/agntn/blogs)

Read posts, categories and tags from WordPress, Ghost, Blogger, Medium and Substack. Start with the blog's URL.

## Why?

What's the second page of a blog? WordPress wants a page number. Blogger wants the position of the first post. With `blogs` you ask both for page 2.

## Features

- **Post summaries.** Browse titles, authors and links without printing entire articles.
- **Post bodies.** Pick an ID and read the HTML the blog makes public.
- **Categories and tags.** Get post counts where the site supplies them.
- **Pagination.** Follow `nextPage` and keep the same page size.
- **String IDs.** A Blogger post ID can be too large for a JavaScript number.
- **JSON output.** Add `--json` to get structured results instead of terminal text.

## Install

Use Node.js 26 or newer.

```sh
pnpm add @agntn/blogs
```

## First call

```sh
npx @agntn/blogs posts https://wordpress.org/news/ --per-page 2
```

```text
wordpress: page 1, perPage 2, 2 of 1130 items
22268: WordPress Browser Extension Now Available for Firefox by Jake Goldman (2026-12-17T17:11:19Z)
  https://wordpress.org/news/2026/12/wp-browser-extension-firefox/
22249: The WordPress Ski Club Collection Is Now Available by Brett McSherry (2026-12-16T15:17:16Z)
  https://wordpress.org/news/2026/12/wp-ski-club-collection/
nextPage: 2 (keep perPage 2)
```

No key for this one. Want the Firefox post? Keep the blog URL and pass `22268` to `post`. Run `pnpm exec blogs` locally or install once with `pnpm add -g @agntn/blogs`.

```sh
blogs post https://wordpress.org/news/ 22268 --limit 100
blogs posts https://wordpress.org/news/ --page 2 --per-page 2 --json
blogs posts https://medium.com/@ev --per-page 2
blogs tags https://medium.com/backchannel
blogs posts https://on.substack.com
blogs posts https://www.oneusefulthing.org --provider substack
```

### Commands

| Command                  | What you get                                                    |
| ------------------------ | --------------------------------------------------------------- |
| `blogs providers`        | Supported operations and key requirements, offline              |
| `blogs posts <url>`      | A page of published posts                                       |
| `blogs post <url> <id>`  | One post and up to 4,000 Unicode code points of HTML by default |
| `blogs categories <url>` | WordPress categories                                            |
| `blogs tags <url>`       | Tags or Blogger labels                                          |
| `blogs mcp`              | An MCP server on standard input and output                      |

Lists start at page 1 with 10 items. Use `--per-page` for up to 100. To continue a post, pass `nextOffset` as `--offset`. Each call reads the post again. See `blogs post --help` for the slice limits.

## Library

```ts
import { create, resolveProvider } from "@agntn/blogs";

const url = "https://wordpress.org/news/";
const blog = create(resolveProvider(url), { url });
const { items, nextPage } = await blog.posts({ perPage: 2 });
const [first] = items;
if (first) {
  const post = await blog.post(first.id);
  console.log(post.title, post.html?.length);
}
console.log(nextPage);
```

`nextPage` is `null` at the end. It's absent if the server doesn't tell us. If `scope` is `feed` or `recent-posts`, `total` and `nextPage` describe that selection, not the full archive. Unlike the CLI, `post()` returns all available HTML. Treat HTML and excerpts as untrusted input. Never insert them directly into a page.

See the [types](./src/core/types.ts) and [errors](./src/core/errors.ts).

## Providers

| `--provider`    | Blog URL                                                                                                                                 | Categories | Tags            | Key             |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------- | --------------- | --------------- |
| `wordpress`     | WordPress installation, including its subdirectory                                                                                       | Yes        | Yes             | None            |
| `wordpress-com` | WordPress.com site domain                                                                                                                | Yes        | Yes             | None            |
| `blogger`       | Blog with a public Blogger JSON feed                                                                                                     | No         | Labels          | None            |
| `ghost`         | Ghost site with a Content API integration                                                                                                | No         | Yes             | Content API key |
| `medium`        | [Profile, publication or topic](https://help.medium.com/hc/en-us/articles/214874118-Using-RSS-feeds-of-profiles-publications-and-topics) | No         | Current feed    | None            |
| `substack`      | [Publication](https://support.substack.com/hc/en-us/articles/360038239391-Is-there-an-RSS-feed-for-my-publication), not a reader profile | No         | Latest 20 posts | None            |

Use the canonical public HTTPS address. Redirects and private addresses are blocked. The hostname selects the provider on WordPress.com, Blogspot, Google Blog, Medium and Substack. For custom domains, pass `--provider` or use `create("substack", { url })` with the appropriate provider name. Other sites default to `wordpress` unless they match `GHOST_URL`.

### Ghost

Set `GHOST_URL` to the blog home and `GHOST_CONTENT_API_KEY` to its Content API key. Both the domain and the path must match. In library code you can pass `apiKey` directly to `create("ghost", { url, apiKey })`. Don't use an Admin API key.

### Limits

Medium and Substack serve recent posts through RSS. Each call reads the current feed, so an ID can disappear as new posts arrive. A feed may include only an excerpt or a shorter version of the article. Substack's feed omits tags, so `tags()` reads public tag metadata from the latest 20 posts in its archive instead.

Check `blog.capabilities()` before calling `categories()` or `tags()`. Blogger returns all labels together, then `blogs` pages them locally. Each request has a 15 second deadline and an 8 MiB response limit. Use `timeout` in milliseconds to change the deadline or pass `signal` to cancel a read.

## Agents

```sh
pi install npm:@agntn/blogs
omp install npm:@agntn/blogs
```

For an MCP client, use this server entry:

```json
{
  "mcpServers": {
    "blogs": { "command": "npx", "args": ["-y", "@agntn/blogs", "mcp"] }
  }
}
```

With MCP Events, subscribe to `blogs.post.published` or `blogs.post.updated` with the same `url` and optional `provider` as `blogs_posts`. The first check bookmarks up to 100 posts from the latest page or the current RSS feed. Each event gives you `id`, `title`, `url` and, when available, `publishedAt` and `updatedAt`. Pass `id` to `blogs_post` when you want the article.

A pinned post can sit at the top for years. Moving it doesn't count as an edit. The server compares update dates or RSS bodies, never excerpts. Save the cursor to resume. If none of the bookmarked posts remain, the server reports a gap. Changes between checks or outside that window can go unnoticed.

The AI SDK entry exports `blogsAiTools` from `@agntn/blogs/ai`. All four integrations use `blogs_providers`, `blogs_posts`, `blogs_post`, `blogs_categories` and `blogs_tags`.

Just the headlines? Pick `blogs_posts` from `blogTools` before passing it to your adapter. Here's how to do that with `@agntn/tools` and the AI SDK, without starting an MCP server:

```ts
import { blogTools } from "@agntn/blogs/tools";
import { toAiTools } from "@agntn/tools/ai";

const tools = toAiTools(blogTools.filter((tool) => tool.name === "blogs_posts"));
```

## What this does not do

`blogs` reads published content. It doesn't publish drafts, edit posts or retrieve subscriber-only articles. If you have an article URL rather than a blog API, try [@agntn/web](https://github.com/agntn/web).

## Adding a provider

Implement [the provider contract](./src/core/types.ts) and pass your class to `register()`. The [Blogger reader](./src/providers/blogger.ts) shows how to handle a platform without categories.

## Development

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm lint
pnpm typecheck
pnpm test
node dist/cli.mjs providers
```

## Thanks

[Claude for Open Source](https://claude.com/contact-sales/claude-for-oss) and [Codex for Open Source](https://developers.openai.com/community/codex-for-oss) support work on this package.

## License

[MIT](./LICENSE)
