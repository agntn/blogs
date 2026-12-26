/** Blog errors never carry the request query, response body or transport diagnostics. */
export class BlogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class BlogInputError extends BlogError {}

export class UnknownProviderError extends BlogInputError {
  constructor(provider: string) {
    super(`Unknown blog provider: ${provider}`);
  }
}

export class UnsupportedOperationError extends BlogInputError {
  constructor(provider: string, operation: string) {
    super(`${provider} does not support ${operation}`);
  }
}

export class InvalidResponseError extends BlogError {
  constructor(message = "Unexpected blog API response") {
    super(message);
  }
}

export class HTTPError extends BlogError {
  readonly statusCode: number;
  readonly provider: string;

  constructor(provider: string, statusCode: number, message?: string) {
    super(`${provider}: ${message ?? `HTTP ${statusCode}`}`);
    this.statusCode = statusCode;
    this.provider = provider;
  }
}

export class AuthError extends HTTPError {}
export class PaymentError extends HTTPError {}

export class RateLimitError extends HTTPError {
  readonly retryAfter: string | null;

  constructor(provider: string, retryAfter: string | null) {
    super(provider, 429);
    this.retryAfter = retryAfter;
  }
}

export function responseError(
  provider: string,
  status: number,
  retryAfter: string | null,
): HTTPError {
  if (status === 401) return new AuthError(provider, status);
  if (status === 402 || status === 403) return new PaymentError(provider, status);
  if (status === 429) return new RateLimitError(provider, retryAfter);
  if (status >= 300 && status < 400) {
    return new HTTPError(
      provider,
      status,
      `HTTP ${status}: use the canonical blog URL instead of a redirect`,
    );
  }
  return new HTTPError(provider, status);
}
