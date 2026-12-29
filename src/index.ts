/**
 * Parse HTTP rate limit response headers (Retry-After, IETF RateLimit,
 * OpenAI, Anthropic, GitHub, X, Linear, HubSpot, Shopify and friends) into
 * one shape, and retry fetch on 429 and 503 for as long as the server asks.
 *
 * @packageDocumentation
 */
export { parse, RateLimitInfo, SCHEMES, MAX_WAIT_MS } from './parse.js';
export type { Scheme, Kind, Limit, HeadersInput, HeaderValue } from './parse.js';
export { withRetry, DEFAULT_MAX_RETRIES, DEFAULT_MAX_WAIT_MS } from './retry.js';
export type { AnyFetch, FetchLike, ResponseLike, RetryOptions, WaitEvent } from './retry.js';
