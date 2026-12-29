# Changelog

## 0.3.0

Matches Go ratehdr v0.3.0.

- GitLab: `RateLimit-Name` becomes the limit's `name` (it was always `default`), `RateLimit-Observed`
  fills `used`, and `RateLimit-ResetTime` is used when `RateLimit-Reset` is missing or
  unparsable.
- GitLab rounds `RateLimit-Limit` to a per-minute figure while `RateLimit-Remaining` counts against
  the real limit. With a window other than one minute, `max` was wrong (120 max, 7150 remaining on
  self-managed defaults). When `RateLimit-Observed` is sent and something remains, `max` is now
  `remaining + used`.
- Servers that send only `RateLimit-Limit`, `-Remaining` and `-Reset` parse exactly as before. Code
  that matched a GitLab limit by the name `default` needs the throttle name now.

## 0.2.0

New header families, matching Go ratehdr v0.2.0. Additions only: limits that parsed before still parse the same way.

- Linear: `x-ratelimit-{name}-{limit,remaining,reset}` with the bucket name first (`requests`,
  `complexity`, `endpoint-requests`), resets in Unix milliseconds. New scheme `x-ratelimit-named`.
  Other APIs that put the bucket name first are read the same way.
- X API: `x-rate-limit-{limit,remaining,reset}` plus the 24-hour `x-app-limit-24hour-*` and
  `x-user-limit-24hour-*` caps on posting endpoints. New scheme `x-rate-limit`.
- HubSpot: `X-HubSpot-RateLimit-Max`, `-Remaining` and `-Interval-Milliseconds` as the `interval`
  limit, `-Daily` and `-Daily-Remaining` as `daily`. New scheme `hubspot`.
- Shopify REST: `X-Shopify-Shop-Api-Call-Limit` (`32/40`) with `used`, `max` and `remaining`. New
  scheme `shopify`.
- `Scheme` and `SCHEMES` gain the four new names. Code with an exhaustive `switch` over `Scheme`
  needs the new cases.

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
