---
name: blogs-tags
description: "Look up a blog's categories, tags or Blogger labels with @agntn/blogs. Use when a post count is missing or a tag list covers only recent posts."
license: MIT
compatibility: "Requires the blogs CLI from @agntn/blogs or its blog tools. Provider discovery works offline. Term lists need network access."
---

# Count posts under a tag or category

Check `blogs providers` or `blogs_providers` first. Does the provider support `categories` or `tags`? An unsupported operation says nothing about how many tags the blog has.

```sh
blogs categories https://wordpress.org/news/ --per-page 2 --json
blogs tags https://wordpress.org/news/ --per-page 2 --json
```

For `blogs_categories` and `blogs_tags`, pass the blog home as `url` and the page size as `perPage`. Use tags for Blogger labels. Follow numeric `nextPage` values with the same page size and provider, as in `blogs-find`.

## Two tags. Two posts?

`total` counts terms in the selection. Only `items[].count` counts posts under a term. Keep a reported zero. Leave a missing count unknown. Adding the counts can count the same post twice.

Report the term name and its count with the scope. `feed` means the current feed. For Substack, `recent-posts` means tags came from recent archive entries, not the RSS feed. Neither is a complete tag history.
