# ratehdr

[![npm](https://img.shields.io/npm/v/ratehdr)](https://www.npmjs.com/package/ratehdr)
[![CI](https://github.com/happyx94/ratehdr-js/actions/workflows/ci.yml/badge.svg)](https://github.com/happyx94/ratehdr-js/actions/workflows/ci.yml)

Parse rate limit headers (Retry-After, IETF RateLimit, OpenAI, Anthropic, GitHub, GitLab, X, Linear,
HubSpot, Shopify, Discord, Reddit, Zendesk, Mapbox) and retry fetch on 429.

Every API spells its limits differently: OpenAI sends `6m0s`, Anthropic sends an RFC 3339 time,
GitHub sends Unix seconds, OpenRouter sends Unix milliseconds, Cloudflare sends an IETF structured field.
This package reads all of them into one shape, and wraps `fetch` so it waits the right amount of time
on 429 and 503. No dependencies. Works in Node 18+, Deno, Bun, browsers and workers.

TypeScript port of the Go package [ratehdr](https://github.com/happyx94/ratehdr), with the same parsing rules and test cases.
The retry API is shaped for fetch, so a few things differ (see Notes).

```
npm install ratehdr
```

## Parse

```ts
import { parse } from 'ratehdr';

const res = await fetch(url);
const info = parse(res.headers);

for (const l of info.limits) {
  console.log(l.scheme, l.name, `${l.remaining} of ${l.max} left, resets ${l.reset?.toISOString()}`);
}

const tok = info.find('tokens');
if (tok?.remaining !== undefined && tok.remaining < 1000) {
  // slow down before the server makes you
}

const wait = info.waitFor();
if (wait !== undefined) console.log(`safe to retry in ${wait} ms`);
```

`parse` takes fetch `Headers`, a plain object (Node's `IncomingHttpHeaders`, axios, got), a `Map` or a
list of `[name, value]` pairs. An optional second argument is the time the response arrived, as a
`Date` or epoch milliseconds; relative values are resolved against it.

Each `Limit` has `name`, `kind` (`requests`, `tokens`, `input_tokens`, `output_tokens`,
`concurrent_requests`, or the raw unit), `scheme`, `max`, `remaining`, `used`, `reset` (a `Date`) and
`windowMs`. Fields the server did not send are `undefined`. Limits are sorted by scheme, then name.

`waitFor()` uses `Retry-After` when present, otherwise the latest reset among limits with nothing
remaining. It returns `undefined` when the headers do not say, so you can fall back to your own backoff.
`waitForRetry()` is for a response that was already a 429 or 503: if `waitFor()` has no answer it uses
the earliest future reset of any limit, since OpenAI often rejects without showing an empty bucket.
Both return milliseconds.

## Retry

```ts
import { withRetry } from 'ratehdr';

const fetchRetry = withRetry(fetch, {
  maxRetries: 3,      // default 2; 0 disables
  maxWaitMs: 30_000,  // longer server waits are returned to you, not slept
  onWait: ({ response, retry, waitMs }) => console.log(`${response.status}: retry ${retry} in ${waitMs} ms`),
});

const res = await fetchRetry('https://api.example.com/v1/things', { method: 'POST', body: JSON.stringify(data) });
```

- Retries 429 and 503 by default. Pass `retryOn` to change that (for example GitHub's 403 with
  `x-ratelimit-remaining: 0`).
- Waits what the headers say (`waitForRetry`), plus up to 10% jitter (at most 1s). If `Retry-After`
  or an empty bucket asks for more than `maxWaitMs`, the response is returned. A wait guessed from the
  earliest reset is capped at `maxWaitMs` instead.
- With no usable header, or a wait of zero, it backs off exponentially from 500ms, capped at 30s and
  at `maxWaitMs`, with jitter.
- Retries any request whose body can be sent again, POST included: no body, a string, `Blob`,
  `ArrayBuffer`, typed array, `FormData` or `URLSearchParams`, or a `Request` (cloned before each try).
  A `ReadableStream` body is sent once. If a duplicate POST would be a problem, send an idempotency
  key, narrow `retryOn`, or set `maxRetries: 0`.
- Aborting the request's `signal` (or `AbortSignal.timeout(...)`) also cancels a pending wait.
- Network errors are thrown as is.
- `withRetry()` with no fetch argument calls `globalThis.fetch` at request time.

## Supported headers

| Scheme | Headers | Reset format | Docs |
| --- | --- | --- | --- |
| `retry-after` | `Retry-After`, `retry-after-ms` | seconds, HTTP-date, ms | [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110#section-10.2.3), [Azure OpenAI](https://learn.microsoft.com/en-us/azure/ai-foundry/openai/how-to/quota) |
| `ietf` | `RateLimit`, `RateLimit-Policy` | seconds | [draft 12](https://www.ietf.org/archive/id/draft-ietf-httpapi-ratelimit-headers-12.html), [Cloudflare](https://developers.cloudflare.com/fundamentals/api/reference/limits/) |
| `ietf-legacy` | `RateLimit-Limit`, `-Remaining`, `-Reset`, plus GitLab's `-Name`, `-Observed`, `-ResetTime` | seconds, Unix s (GitLab) | [draft 06](https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-ratelimit-headers-06), [GitLab](https://docs.gitlab.com/administration/settings/user_and_ip_rate_limits/) |
| `openai` | `x-ratelimit-{limit,remaining,reset}-{name}` | `1s`, `6m0s`, `20ms`, or seconds | [OpenAI](https://developers.openai.com/api/docs/guides/rate-limits), [Azure OpenAI](https://learn.microsoft.com/en-us/azure/ai-foundry/openai/how-to/quota), [Groq](https://console.groq.com/docs/rate-limits), [Mistral](https://docs.mistral.ai/resources/known-limitations) |
| `anthropic` | `anthropic-ratelimit-{name}-{limit,remaining,reset}`, `anthropic-priority-*`, `anthropic-fast-*` | RFC 3339 | [Anthropic](https://platform.claude.com/docs/en/api/rate-limits) |
| `x-ratelimit` | `x-ratelimit-{limit,remaining,used,reset,resource}`, plus Discord's `-reset-after` and `-bucket` (and `-global` and `-scope` on a 429, read into `global` and `scope`) | Unix s or ms, seconds (`-reset-after`) | [GitHub](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api), [OpenRouter](https://openrouter.ai/docs/api-reference/limits), [Discord](https://docs.discord.com/developers/topics/rate-limits), [Reddit](https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki) |
| `x-ratelimit-named` | `x-ratelimit-{name}-{limit,remaining,reset}` | Unix ms (Linear), or by size | [Linear](https://linear.app/developers/rate-limiting) |
| `x-rate-limit` | `x-rate-limit-{limit,remaining,reset}`, `x-app-limit-24hour-*`, `x-user-limit-24hour-*`, plus Mapbox's `-interval` and Zendesk's bare `x-rate-limit` | Unix s | [X](https://docs.x.com/x-api/fundamentals/rate-limits), [Mapbox](https://docs.mapbox.com/api/), [Zendesk](https://developer.zendesk.com/documentation/api-basics/best-practices/best-practices-for-avoiding-rate-limiting) |
| `hubspot` | `X-HubSpot-RateLimit-{Max,Remaining,Interval-Milliseconds}`, `-Daily`, `-Daily-Remaining` | none | [HubSpot](https://developers.hubspot.com/docs/developer-tooling/platform/usage-guidelines) |
| `shopify` | `X-Shopify-Shop-Api-Call-Limit` (`32/40`) | none | [Shopify](https://shopify.dev/docs/api/admin-rest/usage/rate-limits) |
| `zendesk` | `Zendesk-RateLimit-{endpoint}` (`total=100; remaining=99; resets=41`) | seconds | [Zendesk](https://developer.zendesk.com/api-reference/ticketing/tickets/tickets/) |

`info.sources` lists every scheme that matched, since one response often carries several
(`Retry-After` plus `x-ratelimit-*`).

### Notes

- **Reset values without a unit.** A bare number is read by size: 1e12 and up is Unix milliseconds,
  1e9 and up is Unix seconds, anything smaller is seconds from now. 1e9 seconds is September 2001 and
  1e9 seconds from now is the year 2058, so real values do not overlap. Values above 1e14 (Unix ms for
  the year 5138) are dropped, since they are likely microseconds or nanoseconds. Duration strings,
  RFC 3339 and HTTP-dates are accepted in any reset header.
- **Two-digit years.** The old RFC 850 date form (`Sunday, 06-Nov-94 08:49:37 GMT`) reads its year
  the way RFC 9110 asks: the nearest matching year no more than 50 years after `now`. So in 2026,
  `70` is 2070, not 1970.
- **Huge waits.** A `Retry-After` too large to represent is clamped to `Number.MAX_SAFE_INTEGER` ms,
  so `withRetry` returns the response instead of retrying.
- **IETF draft versions.** Draft 12 renamed the `RateLimit` parameters `r`/`t` to `a`/`w`. Both are
  read, because Cloudflare still sends `r`/`t`. Per the draft, a field that is not a valid structured
  field is ignored as a whole.
- **Mistral** OCR puts the window in the header name (`x-ratelimit-limit-ocr-pages-minute`) and sends
  no reset. `windowMs` is set; `reset` stays undefined.
- **Groq** `-requests` headers count per day and `-tokens` per minute, but the headers do not say so.
- **Anthropic** rounds token `remaining` to the nearest thousand, so 0 does not always mean empty.
  The undocumented `anthropic-ratelimit-unified-*` headers are skipped.
- **Linear** sends `requests` and `complexity` buckets. When a query or mutation has its own
  [request limit](https://linear.app/developers/rate-limiting#query--and-mutation--specific-request-limits),
  `X-RateLimit-Endpoint-Name` gives that limit its name (for example, `issueCreate`). The name
  stays `endpoint-requests` if the header is missing, invalid or matches another bucket ignoring
  case. The kind stays `requests`. `X-Complexity` is not read. Other APIs that put the bucket
  name first are read the same way.
- **X** gives the per-endpoint window (15 minutes on most endpoints) the name `default` and the posting caps `app-24hour` and
  `user-24hour`. When the daily user cap is spent, `waitFor()` returns the time until it resets,
  which can be hours; `withRetry` hands that response back instead of sleeping past `maxWaitMs`.
- **HubSpot** sends no reset time. The rolling window is `interval` (its `windowMs` comes from
  `-Interval-Milliseconds`) and the daily cap is `daily`, which resets at midnight in the account's
  time zone. Search endpoints send none of these headers. On a 429 without `Retry-After`, `withRetry` falls back to backoff. The deprecated
  `-Secondly` pair is skipped.
- **GitLab** sends the draft 06 trio with a Unix-seconds reset, plus `RateLimit-Name` (used as the
  limit's `name`, for example `throttle_authenticated_api`) and `RateLimit-Observed` (`used`). It
  rounds `RateLimit-Limit` to a per-minute figure but counts `RateLimit-Remaining` against the real
  limit, so on a self-managed instance with a one-hour window the headers can say 120 max and 7150
  remaining. When `Observed` is sent and something remains, `max` is `remaining + used` instead.
  When `remaining` is 0 the real limit can't be recovered, so `max` stays the per-minute figure and
  `used` may be larger than it. Only the most restrictive throttle is reported, and
  per-action limits such as issue creation are not in these headers at all.
- **Shopify** REST reports a leaky bucket as `used/size`. `used` and `max` come from it and
  `remaining` is the difference. There is no reset time; the bucket drains at a rate set by the plan.
- **Discord** names each limit by `X-RateLimit-Bucket`. The bucket leaves out the route's top-level
  resource (channel, guild or webhook id), and routes with different ids can have separate limits, so
  key a queue on the bucket plus that id. `X-RateLimit-Reset-After` is read before the absolute
  `X-RateLimit-Reset`, so a wrong local clock doesn't change the wait. On a 429 Discord also sends
  `X-RateLimit-Scope` (`user`, `global` or `shared`), which fills `scope`, and on a global one
  `X-RateLimit-Global: true`. Either one sets `global`: pause every queue, not just this route's. A
  `shared` 429 comes from a per-resource limit and doesn't count toward Discord's invalid request limit.
  The JSON body's `retry_after` is more precise than `Retry-After` if you need sub-second waits.
- **Reddit** sends `X-Ratelimit-Used` and `-Remaining` but no limit, so `max` is their sum. Reddit
  calls all three values approximate. Whenever `x-ratelimit-limit` is missing or unreadable and both
  of the others are present, `max` is filled the same way.
- **Zendesk** sends the account limit twice: the `RateLimit-*` trio (`ietf-legacy`) and `X-Rate-Limit`
  with `-Remaining` (`x-rate-limit`, `max` from the bare header when `X-Rate-Limit-Limit` is absent).
  Some endpoints also send their own limit in `Zendesk-RateLimit-{endpoint}`, which becomes a
  `zendesk` limit named after the endpoint (`tickets-index`, `tickets-update`, `search-index`).
- **Mapbox** sends `X-Rate-Limit-Interval` (always 60), which becomes `windowMs`, and no remaining
  count.
- **Clock skew.** Absolute resets (Anthropic, GitHub, GitLab, OpenRouter, Linear, X, Mapbox) are compared with
  your clock. If your clock is off, so is the wait.
- **Browsers** only expose headers the server lists in `Access-Control-Expose-Headers` on
  cross-origin responses.
- **Differences from the Go package.** Times are epoch ms and `Date`s, durations are ms, missing
  numbers are `undefined` instead of -1, and counts above 2^53 are dropped. `maxRetries: 0` disables
  retries. There is no context deadline; use an `AbortSignal` instead. HTTP-dates must end in `GMT`.
- **Custom fetch.** `withRetry` takes any fetch-shaped function (undici, node-fetch, a test stub) and
  returns the same type. The types only need `status`, `headers` and an optional `body` from the
  response, so they compile without the DOM lib. The returned function is typed as the one you passed,
  but extra properties on it (a mock's `.calls`, Bun's `fetch.preconnect`) are not copied over.
- **Repeated headers.** The first non-empty value of an unstructured header wins and every `RateLimit`
  line is read. fetch `Headers` (and some proxies) join repeated lines with `", "`, so
  `Retry-After: 5` sent twice arrives as `5, 5`. Those values are split back at the commas (HTTP
  dates stay whole) and the first non-empty piece is used. `RateLimit`, `RateLimit-Policy` and
  `RateLimit-Limit` are lists and are read whole.
- Header names are matched case-insensitively.

## License

Apache 2.0. Copyright 2026 happyx94.
