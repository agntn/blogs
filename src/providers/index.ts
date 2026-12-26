import { Blogger } from "./blogger.ts";
import { Ghost } from "./ghost.ts";
import { WordPress, WordPressCom } from "./wordpress.ts";

export const builtins = [WordPress, WordPressCom, Ghost, Blogger] as const;
