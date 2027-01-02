# Changelog

## Unreleased

- Linear: use `X-RateLimit-Endpoint-Name` for an endpoint's request limit when the name is valid
  and doesn't collide with another bucket.

## 0.5.0

Matches Go ratehdr v0.5.0.

- Discord: on a 429, `X-RateLimit-Global` and `X-RateLimit-Scope` are read into the new `RateLimitInfo`
  fields `global` and `scope`. `global` is true when either header says the limit is global; then pause
  every queue. They add no limit and no scheme.
- A value joined from repeated header lines with `", "` (fetch `Headers` always does this, and some
  proxies do) is split back at the commas and the first non-empty piece is used, as the Swift port
  already did. HTTP dates stay whole, and `RateLimit`, `RateLimit-Policy` and `RateLimit-Limit` are
  still read whole as lists. Before, a value like `5, 5` was not a number, so the header was
  skipped.

## 0.4.0

Matches Go ratehdr v0.4.0.

Breaking:

- Discord limits are named by `X-RateLimit-Bucket` instead of `default`.
- `Scheme` gains `'zendesk'` (`SCHEMES` has 11 entries). An exhaustive `switch` with a `never` check
  stops compiling until it handles it.
- `max` is now filled for responses with `x-ratelimit-used` and `-remaining` but no readable
  `-limit`, where it was undefined.
- A response with only a bare `X-Rate-Limit` header now yields a `x-rate-limit` limit.

Changes:

- Discord: `X-RateLimit-Bucket` becomes the limit's `name`. Pair it with the route's channel,
  guild or webhook id to key a queue. `X-RateLimit-Reset-After` was already preferred over
  `X-RateLimit-Reset`.
- Reddit, and any API that sends `x-ratelimit-used` and `-remaining` without `-limit`: `max` is
  `used + remaining`.
- Zendesk: the per-endpoint `Zendesk-RateLimit-{endpoint}` headers (`total=100; remaining=99;
  resets=41`) are read. New scheme `zendesk`, with the endpoint as the name. The bare `X-Rate-Limit`
  account limit fills `max` of the `x-rate-limit` limit when `X-Rate-Limit-Limit` is absent.
- Mapbox: `X-Rate-Limit-Interval` fills `windowMs`.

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
