# Changelog

## 0.1.3

- RFC 850 dates (`Sunday, 06-Nov-94 08:49:37 GMT`) in `Retry-After` and reset headers now read the
  two-digit year the way RFC 9110 asks: the nearest matching year no more than 50 years after the
  `now` passed to `parse`. Before, a fixed 1969 pivot was used, so in 2026 a year like `70` was read
  as 1970 instead of 2070. The other two date forms are unchanged.

## 0.1.2

Type fixes only, no runtime changes.

- The published types no longer need the DOM lib or `@types/node`. `withRetry(myFetch)` now returns
  the type of the function you pass, and `retryOn`/`onWait` see that function's response type.
  New exported types: `ResponseLike`, `AnyFetch`.
- `new RateLimitInfo()` no longer type-checks, and the class can no longer be subclassed. Use `parse`.
- package.json `author` now matches the license.

## 0.1.1

No code changes. Published from GitHub Actions with npm provenance.

## 0.1.0

First release. Port of the Go package github.com/happyx94/ratehdr v0.1.x.

- `parse` reads `Retry-After`, `retry-after-ms`, IETF `RateLimit`/`RateLimit-Policy` (draft 12, plus
  the `r`/`t` form from drafts 08 to 11), the draft 06 `RateLimit-*` trio, OpenAI-style
  `x-ratelimit-*-{name}`, Anthropic `anthropic-ratelimit-*`, and GitHub/OpenRouter `x-ratelimit-*`.
- `waitFor` and `waitForRetry` say how long to wait before retrying.
- `withRetry` wraps fetch and retries 429 and 503 with header-based waits or capped, jittered backoff.
