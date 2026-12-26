import { Blogger } from "./blogger.ts";
import { Ghost } from "./ghost.ts";
import { Medium } from "./medium.ts";
import { Substack } from "./substack.ts";
import { WordPress, WordPressCom } from "./wordpress.ts";

export const builtins = [WordPress, WordPressCom, Ghost, Blogger, Medium, Substack] as const;
