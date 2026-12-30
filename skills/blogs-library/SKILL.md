---
name: blogs-library
description: "Use @agntn/blogs in JavaScript or TypeScript. Choose this for code that selects a blog provider, fetches posts or handles optional categories and tags."
license: MIT
compatibility: "Install @agntn/blogs in a Node.js project. The example uses an ES module and reads a public site over HTTPS."
---

# Read a blog from JavaScript

Give `create` the blog home, including its path. Want the HTML in one call? The library returns the available body without the CLI's slice limit.

```js
import { create, resolveProvider } from "@agntn/blogs";

const url = "https://wordpress.org/news/";
const blog = create(resolveProvider(url), { url });
const page = await blog.posts({ perPage: 2 });
for (const item of page.items) console.log(item.id, item.title);

const [first] = page.items;
if (first) {
  const post = await blog.post(first.id);
  console.log(post.url, post.html === undefined ? "No body" : post.html.length);
}
```

Keep IDs as strings. Treat `html` as untrusted input. Even the whole feed copy can be a preview.

## Which provider answered?

Check `blog.name`. For a known platform on a custom domain, skip the guess and pass its name to `create` directly. `describeProviders()` lists capabilities and key requirements offline. For Ghost, use the site's Content API key as `apiKey`, never an Admin key.

Check `blog.capabilities()` before requesting tags or categories. In TypeScript, also narrow the optional method, for example with `if (blog.tags)` before calling `blog.tags()`. An absent method isn't an empty list.

For another page, pass a numeric `page.nextPage` as `page` and keep `perPage` fixed. See `blogs-find` for missing page markers and `blogs-tags` for counts.
