import { BlogInputError, InvalidResponseError } from "./errors.ts";
import type { ListOptions, Page } from "./types.ts";

interface Paging {
  readonly page: number;
  readonly perPage: number;
}

function pageNumber(value: number, name: string, maximum: number): number {
  if (!Number.isInteger(value) || value < 1 || value > maximum) {
    throw new BlogInputError(`${name} must be an integer from 1 to ${maximum}`);
  }
  return value;
}

export function pagination(options: ListOptions = {}): Paging {
  const { page = 1, perPage = 10 } = options;
  return {
    page: pageNumber(page, "page", 2_147_483_647),
    perPage: pageNumber(perPage, "perPage", 100),
  };
}

export function pageOf<T>(items: readonly T[], paging: Paging, total?: number): Page<T> {
  const { page, perPage } = paging;
  if (items.length > perPage)
    throw new InvalidResponseError("Blog returned more items than requested");
  if (total === undefined) {
    return items.length < perPage
      ? { items, page, perPage, nextPage: null }
      : { items, page, perPage };
  }
  return { items, page, perPage, total, nextPage: page * perPage < total ? page + 1 : null };
}
