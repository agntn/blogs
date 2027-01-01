import { Type } from "@agntn/tools";

export const site = {
  url: Type.String({
    description:
      "HTTPS blog home, Medium profile, publication or topic, or Substack publication. Omit query and fragment.",
    minLength: 1,
    maxLength: 2048,
  }),
  provider: Type.Optional(
    Type.String({
      description:
        "Name from blogs_providers. Specify it for custom domains. Unrecognized hosts default to wordpress.",
      pattern: "^[a-z][a-z0-9-]*$",
      maxLength: 64,
    }),
  ),
};

/** Number of Unicode code points in a post slice unless the caller asks for fewer or more. */
export const DEFAULT_LIMIT = 4000;

/** Largest HTML slice on any tool surface. */
export const MAX_LIMIT = 20_000;
