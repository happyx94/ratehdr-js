# Changelog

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
