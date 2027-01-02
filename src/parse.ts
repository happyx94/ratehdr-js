import { intParam, parseSFList, strParam } from './sf.js';

/**
 * A header family. `RateLimitInfo.sources` lists the schemes that matched.
 *
 * - `retry-after`: Retry-After or retry-after-ms.
 * - `ietf`: the structured RateLimit / RateLimit-Policy pair.
 * - `ietf-legacy`: the RateLimit-Limit / -Remaining / -Reset trio.
 * - `openai`: x-ratelimit-{limit,remaining,reset}-{name}, also used by Azure OpenAI, Groq and Mistral.
 * - `anthropic`: anthropic-*-{limit,remaining,reset}.
 * - `x-ratelimit`: x-ratelimit-{limit,remaining,reset} without a suffix (GitHub, OpenRouter,
 *   Discord with -reset-after and -bucket, Reddit).
 * - `x-ratelimit-named`: x-ratelimit-{name}-{limit,remaining,reset}, bucket name first (Linear).
 * - `x-rate-limit`: x-rate-limit-{limit,remaining,reset} plus x-app-limit-24hour-* and
 *   x-user-limit-24hour-* (X API), Mapbox's x-rate-limit-interval and Zendesk's bare x-rate-limit.
 * - `hubspot`: X-HubSpot-RateLimit-{Max,Remaining,Interval-Milliseconds,Daily,Daily-Remaining}.
 * - `shopify`: X-Shopify-Shop-Api-Call-Limit ("32/40").
 * - `zendesk`: Zendesk-RateLimit-{endpoint} ("total=100; remaining=99; resets=41").
 */
export type Scheme =
  | 'retry-after'
  | 'ietf'
  | 'ietf-legacy'
  | 'openai'
  | 'anthropic'
  | 'x-ratelimit'
  | 'x-ratelimit-named'
  | 'x-rate-limit'
  | 'hubspot'
  | 'shopify'
  | 'zendesk';

/** All schemes, in the order used for sorting. */
export const SCHEMES: readonly Scheme[] = Object.freeze([
  'retry-after',
  'ietf',
  'ietf-legacy',
  'openai',
  'anthropic',
  'x-ratelimit',
  'x-ratelimit-named',
  'x-rate-limit',
  'hubspot',
  'shopify',
  'zendesk',
] as const);

/**
 * What a limit counts. Other values are passed through in lower case with "-"
 * replaced by "_" (for example the IETF quota unit "content_bytes").
 * `concurrent_requests` caps requests in flight, not a count per window.
 */
export type Kind =
  | 'requests'
  | 'tokens'
  | 'input_tokens'
  | 'output_tokens'
  | 'concurrent_requests'
  // eslint-disable-next-line @typescript-eslint/ban-types
  | (string & {});

/** One rate limit bucket reported by the server. Fields the server did not send are undefined. */
export interface Limit {
  /**
   * Identifies the bucket within its scheme: "requests", "project-tokens",
   * "priority-input-tokens", an IETF policy name, a GitLab throttle, or a
   * GitHub resource such as "core". Never empty.
   */
  name: string;
  kind: Kind;
  scheme: Scheme;
  /** Size of the bucket. */
  max: number | undefined;
  remaining: number | undefined;
  /** Only sent by some APIs (x-ratelimit-used on GitHub, RateLimit-Observed on GitLab, Shopify's call limit). */
  used: number | undefined;
  /** When the bucket is expected to be full again (for IETF RateLimit, the end of the window). */
  reset: Date | undefined;
  /** Length of the quota window in milliseconds, if the server says so. */
  windowMs: number | undefined;
}

/** Anything that looks like a set of response headers. */
export type HeadersInput =
  | { forEach(cb: (value: string, key: string) => void): void; get(name: string): string | null }
  | Iterable<readonly [string, HeaderValue]>
  | Readonly<Record<string, HeaderValue>>;

/** A header value as found in fetch Headers, Node's IncomingHttpHeaders, axios and friends. */
export type HeaderValue = string | number | readonly string[] | null | undefined;

// Epoch thresholds for the reset heuristic. 1e9 seconds is 2001-09-09 and 1e12
// milliseconds is the same instant, so any real delta is far below the first
// and any epoch-seconds value is far below the second. 1e14 ms (about year
// 5138) is the upper bound: larger values are most likely microseconds or
// nanoseconds and are rejected rather than guessed at.
const EPOCH_SECONDS_MIN = 1e9;
const EPOCH_MILLIS_MIN = 1e12;
const EPOCH_MILLIS_MAX = 1e14;

// The largest time a Date can hold, in ms from the epoch.
const DATE_MAX_MS = 8.64e15;

function toDate(ms: number): Date | undefined {
  return Number.isFinite(ms) && Math.abs(ms) <= DATE_MAX_MS ? new Date(ms) : undefined;
}

/** Waits too large to represent are clamped to this many milliseconds. */
export const MAX_WAIT_MS = Number.MAX_SAFE_INTEGER;

/** The parsed result. */
export class RateLimitInfo {
  /** The time passed to parse. Relative values are resolved against it. */
  readonly at: Date;
  /** Schemes that matched at least one header, in SCHEMES order. */
  readonly sources: readonly Scheme[];
  /** Sorted by scheme, then name. */
  readonly limits: readonly Limit[];
  /**
   * The server's requested delay in milliseconds, or undefined if it sent
   * none. A Retry-After date in the past gives 0; a huge value is clamped to
   * MAX_WAIT_MS.
   */
  readonly retryAfterMs: number | undefined;
  /**
   * True when the server says a 429 came from a limit on all of the caller's
   * requests, not one route: Discord's `X-RateLimit-Global: true` or
   * `X-RateLimit-Scope: global`. Pause every queue, not just the one for this
   * route.
   */
  readonly global: boolean;
  /**
   * Discord's `X-RateLimit-Scope` in lower case, sent only on a 429: `user`
   * (a per-route limit for this bot or user), `global` (the caller's limit across all routes)
   * or `shared` (a limit on the resource, which doesn't count toward
   * Discord's invalid request limit). Undefined when not sent.
   */
  readonly scope: string | undefined;

  // Private so only parse() can build one; create() is stripped from the
  // published types.
  private constructor(
    at: Date,
    sources: readonly Scheme[],
    limits: readonly Limit[],
    retryAfterMs: number | undefined,
    global: boolean,
    scope: string | undefined,
  ) {
    this.at = at;
    this.sources = sources;
    this.limits = limits;
    this.retryAfterMs = retryAfterMs;
    this.global = global;
    this.scope = scope;
  }

  /** @internal */
  static create(
    at: Date,
    sources: readonly Scheme[],
    limits: readonly Limit[],
    retryAfterMs: number | undefined,
    global = false,
    scope?: string,
  ): RateLimitInfo {
    return new RateLimitInfo(at, sources, limits, retryAfterMs, global, scope);
  }

  /** Reports whether scheme s matched. */
  has(s: Scheme): boolean {
    return this.sources.includes(s);
  }

  /** Returns the first limit of the given kind. */
  find(kind: Kind): Limit | undefined {
    return this.limits.find((l) => l.kind === kind);
  }

  /**
   * How long to wait in milliseconds, measured from `at`, before a retry is
   * expected to succeed. Retry-After wins when present. Otherwise it is the
   * latest reset among limits with nothing remaining. Undefined if the
   * headers give no basis for a wait; fall back to your own backoff.
   *
   * Some APIs round remaining counts (Anthropic rounds tokens to the nearest
   * thousand), so an empty bucket on a successful response is only a hint.
   */
  waitFor(): number | undefined {
    if (this.retryAfterMs !== undefined) return this.retryAfterMs;
    const at = this.at.getTime();
    let wait: number | undefined;
    for (const l of this.limits) {
      if (l.remaining !== 0 || !l.reset) continue;
      const d = Math.max(0, l.reset.getTime() - at);
      if (wait === undefined || d > wait) wait = d;
    }
    return wait;
  }

  /**
   * waitFor for a response that was already rejected (429 or 503). If
   * waitFor has no answer, it falls back to the earliest future reset among
   * all limits: a server that refused without saying which bucket is empty
   * (OpenAI often does) will usually accept the request once the next bucket
   * refills. Undefined if no limit has a future reset.
   */
  waitForRetry(): number | undefined {
    return retryWait(this)?.ms;
  }
}

/**
 * Like waitForRetry, but also reports whether the wait was stated by the
 * server (Retry-After or an empty bucket) rather than guessed.
 * @internal
 */
export function retryWait(info: RateLimitInfo): { ms: number; stated: boolean } | undefined {
  const w = info.waitFor();
  if (w !== undefined) return { ms: w, stated: true };
  const at = info.at.getTime();
  let ms: number | undefined;
  for (const l of info.limits) {
    if (!l.reset) continue;
    const d = l.reset.getTime() - at;
    if (d > 0 && (ms === undefined || d < ms)) ms = d;
  }
  return ms === undefined ? undefined : { ms, stated: false };
}

/**
 * Reads rate limit headers. `now` is when the response was received (default
 * Date.now()); relative values are resolved against it. Header names are
 * matched case-insensitively. Unknown or malformed values are skipped; parse
 * never throws.
 */
export function parse(headers: HeadersInput, now: Date | number = Date.now()): RateLimitInfo {
  const nowMs = typeof now === 'number' ? now : now.getTime();
  const { vals, rl, rlp } = collect(headers);

  const sources = new Set<Scheme>();
  const retryAfterMs = parseRetryAfter(vals, nowMs);
  if (retryAfterMs !== undefined) sources.add('retry-after');

  // Discord's X-RateLimit-Global and X-RateLimit-Scope, sent only on a 429.
  // They add no limit and no source.
  // https://docs.discord.com/developers/topics/rate-limits
  const rawScope = vals.get('x-ratelimit-scope');
  const scope = rawScope !== undefined && isLimitName(rawScope) ? rawScope.toLowerCase() : undefined;
  const global = vals.get('x-ratelimit-global')?.toLowerCase() === 'true' || scope === 'global';

  const limits = [
    ...parseIETF(rl, rlp, nowMs),
    ...parseIETFLegacy(vals, nowMs),
    ...parseSuffixed(vals, nowMs),
    ...parseAnthropic(vals, nowMs),
    ...parseXRateLimit(vals, nowMs),
    ...parseNamed(vals, nowMs),
    ...parseDashed(vals, nowMs),
    ...parseHubSpot(vals),
    ...parseShopify(vals),
    ...parseZendesk(vals, nowMs),
  ];
  for (const l of limits) sources.add(l.scheme);
  limits.sort((a, b) => {
    const s = SCHEMES.indexOf(a.scheme) - SCHEMES.indexOf(b.scheme);
    if (s !== 0) return s;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
  return RateLimitInfo.create(
    toDate(nowMs) ?? new Date(),
    Object.freeze(SCHEMES.filter((s) => sources.has(s))),
    Object.freeze(limits),
    retryAfterMs,
    global,
    scope,
  );
}

function toList(v: HeaderValue): string[] {
  if (v === null || v === undefined) return [];
  if (typeof v === 'string') return [v];
  if (typeof v === 'number') return [String(v)];
  return Array.from(v, String);
}

function isHeadersLike(h: unknown): h is { forEach(cb: (value: string, key: string) => void): void } {
  const o = h as { forEach?: unknown; get?: unknown };
  return typeof o.forEach === 'function' && typeof o.get === 'function' && !Array.isArray(h);
}

// Lower-cased name -> first non-empty value, plus all values of the structured
// fields, which may span several lines. If the input holds the same name under
// several spellings, keys are taken in sorted order and the first one wins, so
// the result does not depend on insertion order.
function collect(headers: HeadersInput): { vals: Map<string, string>; rl: string[]; rlp: string[] } {
  const byKey = new Map<string, string[]>();
  const add = (k: string, v: HeaderValue) => {
    const list = byKey.get(k);
    if (list) list.push(...toList(v));
    else byKey.set(k, toList(v));
  };
  if (headers && typeof headers === 'object') {
    if (isHeadersLike(headers)) {
      headers.forEach((v, k) => add(k, v));
    } else if (typeof (headers as Iterable<unknown>)[Symbol.iterator] === 'function') {
      for (const pair of headers as Iterable<readonly [string, HeaderValue]>) {
        if (Array.isArray(pair) && typeof pair[0] === 'string') add(pair[0], pair[1] as HeaderValue);
      }
    } else {
      for (const k of Object.keys(headers)) add(k, (headers as Record<string, HeaderValue>)[k]);
    }
  }

  const keys = [...byKey.keys()].sort();
  const vals = new Map<string, string>();
  const rl: string[] = [];
  const rlp: string[] = [];
  for (const k of keys) {
    const vs = byKey.get(k)!;
    const lk = k.toLowerCase();
    if (lk === 'ratelimit') {
      rl.push(...vs);
      continue;
    }
    if (lk === 'ratelimit-policy') {
      rlp.push(...vs);
      continue;
    }
    if (vals.has(lk)) continue;
    lines: for (const raw of vs) {
      // fetch Headers and some proxies join repeated lines with ", ".
      for (const piece of splitJoined(lk, raw)) {
        const v = piece.trim();
        if (v !== '') {
          vals.set(lk, v);
          break lines;
        }
      }
    }
  }
  return { vals, rl, rlp };
}

const SPLIT_PREFIXES = [
  'retry-after',
  'x-ratelimit-',
  'ratelimit-',
  'anthropic-',
  'x-rate-limit',
  'x-app-limit-',
  'x-user-limit-',
  'x-hubspot-ratelimit-',
  'x-shopify-shop-api-call-limit',
  'zendesk-ratelimit-',
];
const DAY_NAMES = new Set([
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
  'sun',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
]);

/**
 * Splits a value that was joined from repeated header lines with ", ", in
 * order. A piece that is only a day name is kept together with the next one,
 * so "Wed, 21 Oct 2015 07:28:00 GMT" (and the RFC 850 form) stays whole.
 * `name` must be lower case. Only rate limit headers are split, and not the
 * lists (ratelimit, ratelimit-policy, ratelimit-limit).
 * @internal
 */
export function splitJoined(name: string, value: string): string[] {
  if (
    !value.includes(',') ||
    name === 'ratelimit-limit' ||
    name === 'ratelimit-policy' ||
    !SPLIT_PREFIXES.some((p) => name.startsWith(p))
  ) {
    return [value];
  }
  const parts = value.split(',');
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (DAY_NAMES.has(parts[i]!.trim().toLowerCase()) && i + 1 < parts.length) {
      out.push(parts[i]! + ',' + parts[i + 1]!);
      i++;
    } else {
      out.push(parts[i]!);
    }
  }
  return out;
}

// Retry-After (RFC 9110 section 10.2.3) and retry-after-ms. retry-after-ms is
// preferred when both are present because it is more precise; the OpenAI SDKs
// do the same.
//
// https://www.rfc-editor.org/rfc/rfc9110#section-10.2.3
// https://learn.microsoft.com/en-us/azure/ai-foundry/openai/how-to/quota
function parseRetryAfter(vals: Map<string, string>, nowMs: number): number | undefined {
  const ms = vals.get('retry-after-ms');
  if (ms !== undefined) {
    const f = parsePlainFloat(ms);
    if (f !== undefined) return clampMs(f);
  }
  const v = vals.get('retry-after');
  if (v === undefined) return undefined;
  const s = parsePlainFloat(v);
  if (s !== undefined) return clampMs(s * 1000);
  const t = parseHTTPDate(v, nowMs);
  if (t !== undefined) return clampMs(t - nowMs);
  return undefined;
}

// Digits with an optional dot. Values too large for a double come back as
// Infinity; the spec only allows integers, but fractions show up in the wild.
function parsePlainFloat(v: string): number | undefined {
  if (!isPlainNumber(v)) return undefined;
  const f = Number(v);
  return Number.isNaN(f) ? undefined : f;
}

function clampMs(ms: number): number {
  if (!(ms > 0)) return 0;
  return ms >= MAX_WAIT_MS ? MAX_WAIT_MS : ms;
}

function isPlainNumber(v: string): boolean {
  return /^[0-9]*\.?[0-9]*$/.test(v) && /[0-9]/.test(v);
}

/** @internal */
export function parseCount(raw: string): number | undefined {
  const v = raw.trim();
  // Some servers send "100.0".
  if (!/^\+?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/.test(v)) return undefined;
  const n = Number(v);
  return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

/**
 * Turns a reset value into epoch milliseconds. Accepts RFC 3339 timestamps
 * (Anthropic), HTTP-dates, Go-style durations such as "1s", "6m0s", "20ms"
 * (OpenAI, Groq), and bare numbers, resolved by size: >= 1e12 is Unix
 * milliseconds (OpenRouter), >= 1e9 is Unix seconds (GitHub), anything
 * smaller is seconds from now (IETF, Azure OpenAI). Values above 1e14 are
 * rejected; they are most likely microseconds or nanoseconds.
 * @internal
 */
export function parseReset(raw: string, nowMs: number): number | undefined {
  const v = raw.trim();
  if (v === '') return undefined;
  if (isPlainNumber(v)) {
    const f = Number(v);
    if (!Number.isFinite(f)) return undefined;
    if (f >= EPOCH_MILLIS_MIN) return f > EPOCH_MILLIS_MAX ? undefined : Math.trunc(f);
    if (f >= EPOCH_SECONDS_MIN) return f * 1000;
    return nowMs + f * 1000;
  }
  const t = parseRFC3339(v) ?? parseHTTPDate(v, nowMs);
  if (t !== undefined) return t;
  const d = parseDuration(v);
  return d === undefined ? undefined : nowMs + d;
}

const UNIT_MS: Record<string, number> = { ns: 1e-6, us: 1e-3, 'µs': 1e-3, 'μs': 1e-3, ms: 1, s: 1000, m: 60000, h: 3600000 };

/**
 * Parses a non-negative Go duration string ("1h2m3.5s", "20ms", "0") into
 * milliseconds.
 * @internal
 */
export function parseDuration(v: string): number | undefined {
  let s = v.startsWith('+') ? v.slice(1) : v;
  if (s === '0') return 0;
  if (s === '') return undefined;
  const re = /^([0-9]*)(?:\.([0-9]*))?(ns|us|µs|μs|ms|s|m|h)/;
  let total = 0;
  while (s !== '') {
    const m = re.exec(s);
    if (!m || (m[1] === '' && (m[2] === undefined || m[2] === ''))) return undefined;
    total += Number(`${m[1] || '0'}.${m[2] || '0'}`) * UNIT_MS[m[3]!]!;
    s = s.slice(m[0].length);
  }
  return Number.isFinite(total) ? total : undefined;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function utc(y: number, mo: number, d: number, h: number, mi: number, s: number): number | undefined {
  if (mo < 0 || h > 23 || mi > 59 || s > 59) return undefined;
  // Date.UTC maps years 0-99 to 1900-1999, so build in 2000 (a leap year)
  // and set the real year after; an invalid day then rolls over and fails.
  const dt = new Date(Date.UTC(2000, mo, d, h, mi, s));
  dt.setUTCFullYear(y);
  if (dt.getUTCDate() !== d || dt.getUTCMonth() !== mo) return undefined;
  return dt.getTime();
}

const IMF = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\d{2}) ([A-Z][a-z]{2}) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/;
const RFC850 =
  /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d{2})-([A-Z][a-z]{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) GMT$/;
const ASCTIME = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) ([A-Z][a-z]{2}) ([ \d]\d) (\d{2}):(\d{2}):(\d{2}) (\d{4})$/;

/**
 * Parses the three HTTP-date formats of RFC 9110 section 5.6.7 into epoch
 * milliseconds. Stricter than Date.parse on purpose.
 *
 * RFC 850 dates have a two-digit year. RFC 9110 says to read it as the
 * nearest matching year that is not more than 50 years after nowMs, so on
 * 2026-12-22, 22-Dec-76 is 2076 but 01-Jan-77 is 1977.
 * @internal
 */
export function parseHTTPDate(v: string, nowMs: number): number | undefined {
  let m = IMF.exec(v);
  if (m) return utc(+m[3]!, MONTHS.indexOf(m[2]!), +m[1]!, +m[4]!, +m[5]!, +m[6]!);
  m = RFC850.exec(v);
  if (m) return rfc850(+m[3]!, MONTHS.indexOf(m[2]!), +m[1]!, +m[4]!, +m[5]!, +m[6]!, nowMs);
  m = ASCTIME.exec(v);
  if (m) return utc(+m[6]!, MONTHS.indexOf(m[1]!), +m[2]!.trim(), +m[3]!, +m[4]!, +m[5]!);
  return undefined;
}

// The window (now - 50 years, now + 50 years] holds exactly one year with
// these last two digits; undefined if that year has no such date (29 Feb) or
// now is too close to the ends of the Date range.
function rfc850(yy: number, mo: number, d: number, h: number, mi: number, s: number, nowMs: number): number | undefined {
  const low = addYears(nowMs, -50);
  const high = addYears(nowMs, 50);
  if (low === undefined || high === undefined) return undefined;
  const ny = new Date(nowMs).getUTCFullYear();
  const base = ny - (((ny % 100) + 100) % 100) + yy;
  for (const y of [base, base - 100, base + 100]) {
    const t = utc(y, mo, d, h, mi, s);
    if (t !== undefined && t > low && t <= high) return t;
  }
  return undefined;
}

// Adds n years in UTC, moving 29 Feb to 28 Feb in a non-leap year.
function addYears(ms: number, n: number): number | undefined {
  const now = new Date(ms);
  if (Number.isNaN(now.getTime())) return undefined;
  const y = now.getUTCFullYear() + n;
  const mo = now.getUTCMonth();
  let d = now.getUTCDate();
  if (mo === 1 && d === 29 && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0))) d = 28;
  // 2000 is a leap year, so any day of mo is valid before the year is set.
  const dt = new Date(Date.UTC(2000, mo, d, now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds(), now.getUTCMilliseconds()));
  const t = dt.setUTCFullYear(y);
  return Number.isNaN(t) ? undefined : t;
}

const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(?:Z|([+-])(\d{2}):(\d{2}))$/;

/** @internal */
export function parseRFC3339(v: string): number | undefined {
  const m = RFC3339.exec(v);
  if (!m) return undefined;
  const t = utc(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!);
  if (t === undefined) return undefined;
  let ms = t + (m[7] ? Number(`0${m[7]}`) * 1000 : 0);
  if (m[8]) {
    const oh = +m[9]!;
    const om = +m[10]!;
    if (oh > 23 || om > 59) return undefined;
    ms -= (m[8] === '+' ? 1 : -1) * (oh * 60 + om) * 60000;
  }
  return ms;
}

function newLimit(name: string, kind: Kind, scheme: Scheme): Limit {
  return { name, kind, scheme, max: undefined, remaining: undefined, used: undefined, reset: undefined, windowMs: undefined };
}

const WINDOWS: ReadonlyArray<readonly [string, number]> = [
  ['-second', 1000],
  ['-minute', 60000],
  ['-hour', 3600000],
  ['-day', 86400000],
];

/** Maps a bucket name to a Kind. @internal */
export function kindOf(name: string): Kind {
  let n = name.replaceAll('_', '-').toLowerCase();
  for (const [suffix] of WINDOWS) {
    if (n.endsWith(suffix)) {
      n = n.slice(0, -suffix.length);
      break;
    }
  }
  if (n.endsWith('input-tokens')) return 'input_tokens';
  if (n.endsWith('output-tokens')) return 'output_tokens';
  if (n.includes('tokens')) return 'tokens';
  if (n === 'concurrent-requests') return 'concurrent_requests';
  if (n === 'requests' || n === 'req' || n.endsWith('-requests') || n.endsWith('-req')) return 'requests';
  return n.replaceAll('-', '_');
}

// Infers the window from names such as "tokens-minute" (Mistral).
function windowOf(name: string): number | undefined {
  for (const [suffix, ms] of WINDOWS) if (name.endsWith(suffix)) return ms;
  return undefined;
}

type Field = 'limit' | 'remaining' | 'reset';
type Triple = Partial<Record<Field, string>>;
const isField = (f: string): f is Field => f === 'limit' || f === 'remaining' || f === 'reset';

function group(groups: Map<string, Triple>, name: string, field: Field, v: string) {
  let g = groups.get(name);
  if (!g) groups.set(name, (g = {}));
  g[field] = v;
}

function buildLimits(groups: Map<string, Triple>, scheme: Scheme, nowMs: number): Limit[] {
  const out: Limit[] = [];
  for (const [name, g] of groups) {
    const l = newLimit(name, kindOf(name), scheme);
    l.windowMs = windowOf(name);
    if (g.limit !== undefined) l.max = parseCount(g.limit);
    if (g.remaining !== undefined) l.remaining = parseCount(g.remaining);
    if (g.reset !== undefined) {
      const t = parseReset(g.reset, nowMs);
      if (t !== undefined) l.reset = toDate(t);
    }
    if (l.max === undefined && l.remaining === undefined && !l.reset) continue;
    out.push(l);
  }
  return out;
}

// x-ratelimit-{limit,remaining,reset}-{name}.
//
// OpenAI:  https://developers.openai.com/api/docs/guides/rate-limits
// Azure:   https://learn.microsoft.com/en-us/azure/ai-foundry/openai/how-to/quota
// Groq:    https://console.groq.com/docs/rate-limits
// Mistral: https://docs.mistral.ai/resources/known-limitations
function parseSuffixed(vals: Map<string, string>, nowMs: number): Limit[] {
  const groups = new Map<string, Triple>();
  for (const [k, v] of vals) {
    if (!k.startsWith('x-ratelimit-')) continue;
    const rest = k.slice('x-ratelimit-'.length);
    const i = rest.indexOf('-');
    if (i < 0) continue;
    const field = rest.slice(0, i);
    const name = rest.slice(i + 1);
    if (name === '' || !isField(field)) continue;
    if (field === 'reset' && name === 'after') continue; // x-ratelimit-reset-after, see parseXRateLimit
    group(groups, name, field, v);
  }
  return buildLimits(groups, 'openai', nowMs);
}

// anthropic-ratelimit-{name}-{limit,remaining,reset} and the
// anthropic-priority-* / anthropic-fast-* families. Resets are RFC 3339. The
// anthropic-ratelimit-unified-* headers are skipped: they are not part of the
// documented API.
//
// https://platform.claude.com/docs/en/api/rate-limits
function parseAnthropic(vals: Map<string, string>, nowMs: number): Limit[] {
  const groups = new Map<string, Triple>();
  for (const [k, v] of vals) {
    if (!k.startsWith('anthropic-')) continue;
    const rest = k.slice('anthropic-'.length);
    const i = rest.lastIndexOf('-');
    if (i <= 0) continue;
    const field = rest.slice(i + 1);
    let name = rest.slice(0, i);
    if (!isField(field)) continue;
    if (name.startsWith('ratelimit-')) name = name.slice('ratelimit-'.length);
    if (name === '' || name === 'ratelimit' || name.startsWith('unified')) continue;
    group(groups, name, field, v);
  }
  return buildLimits(groups, 'anthropic', nowMs);
}

// The unsuffixed x-ratelimit-* family.
//
// GitHub:     https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
// OpenRouter: https://openrouter.ai/docs/api-reference/limits
//
// Discord:    https://docs.discord.com/developers/topics/rate-limits
// Reddit:     https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki
//
// GitHub sends reset as Unix seconds, OpenRouter as Unix milliseconds; the size
// heuristic in parseReset tells them apart. x-ratelimit-reset-after, if sent,
// is seconds from now and takes precedence.
//
// The name is x-ratelimit-resource (GitHub), else x-ratelimit-bucket
// (Discord's id for routes that count against the same limit,
// minus the channel, guild or webhook id), else "default". When no limit
// is sent but used and remaining are (Reddit), max is their sum.
function parseXRateLimit(vals: Map<string, string>, nowMs: number): Limit[] {
  const lim = vals.get('x-ratelimit-limit');
  const rem = vals.get('x-ratelimit-remaining');
  const rst = vals.get('x-ratelimit-reset');
  const after = vals.get('x-ratelimit-reset-after');
  const used = vals.get('x-ratelimit-used');
  if (lim === undefined && rem === undefined && rst === undefined && after === undefined && used === undefined) return [];
  const bucket = vals.get('x-ratelimit-bucket');
  const name = vals.get('x-ratelimit-resource') || (bucket !== undefined && isLimitName(bucket) ? bucket : 'default');
  const l = newLimit(name, 'requests', 'x-ratelimit');
  if (lim !== undefined) l.max = parseCount(lim);
  if (rem !== undefined) l.remaining = parseCount(rem);
  if (used !== undefined) l.used = parseCount(used);
  if (l.max === undefined && l.used !== undefined && l.remaining !== undefined) {
    const total = l.used + l.remaining;
    if (Number.isSafeInteger(total)) l.max = total;
  }
  if (after !== undefined) {
    const s = parsePlainFloat(after);
    if (s !== undefined) l.reset = toDate(nowMs + s * 1000);
  }
  if (!l.reset && rst !== undefined) {
    const t = parseReset(rst, nowMs);
    if (t !== undefined) l.reset = toDate(t);
  }
  if (l.max === undefined && l.remaining === undefined && l.used === undefined && !l.reset) return [];
  return [l];
}

// x-ratelimit-{name}-{limit,remaining,reset}, with the bucket name before the
// field. Linear sends requests, complexity and endpoint-requests buckets this
// way, with resets in Unix milliseconds. Keys whose first part is limit,
// remaining, reset or used belong to the OpenAI form or the unsuffixed family
// and are left to those parsers (this also keeps Mistral's
// x-ratelimit-limit-ocr-pages-minute out). Other APIs that put the bucket name
// first are read the same way; resets go through the usual size heuristic.
//
// https://linear.app/developers/rate-limiting
function parseNamed(vals: Map<string, string>, nowMs: number): Limit[] {
  const groups = new Map<string, Triple>();
  for (const [k, v] of vals) {
    if (!k.startsWith('x-ratelimit-')) continue;
    const rest = k.slice('x-ratelimit-'.length);
    const i = rest.lastIndexOf('-');
    if (i <= 0) continue;
    const name = rest.slice(0, i);
    const field = rest.slice(i + 1);
    if (!isField(field)) continue;
    const first = name.split('-', 1)[0];
    if (first === 'limit' || first === 'remaining' || first === 'reset' || first === 'used') continue;
    if (name === 'over') continue; // x-ratelimit-over-limit: yes (Fireworks), a flag, not a bucket
    group(groups, name, field, v);
  }
  const limits = buildLimits(groups, 'x-ratelimit-named', nowMs);
  const name = vals.get('x-ratelimit-endpoint-name');
  if (name !== undefined && isLimitName(name) && !groups.has(name.toLowerCase())) {
    // Derive the kind and window from the bucket before applying Linear's endpoint name.
    const endpoint = limits.find((l) => l.name === 'endpoint-requests');
    if (endpoint) endpoint.name = name;
  }
  return limits;
}

// x-rate-limit-{limit,remaining,reset} and the X API's 24-hour families
// x-app-limit-24hour-* and x-user-limit-24hour-*. X sends Unix seconds.
//
// Two neighbors share the default family. Zendesk sends the account limit as
// a bare x-rate-limit next to x-rate-limit-remaining; it is used as max when
// x-rate-limit-limit is absent. Mapbox adds x-rate-limit-interval, the window
// in seconds.
//
// https://docs.x.com/x-api/fundamentals/rate-limits
// https://developer.zendesk.com/documentation/api-basics/best-practices/best-practices-for-avoiding-rate-limiting
// https://docs.mapbox.com/api/
const DASHED: ReadonlyArray<readonly [prefix: string, name: string, windowMs: number | undefined]> = [
  ['x-rate-limit-', 'default', undefined],
  ['x-app-limit-24hour-', 'app-24hour', 86400000],
  ['x-user-limit-24hour-', 'user-24hour', 86400000],
];

function parseDashed(vals: Map<string, string>, nowMs: number): Limit[] {
  const out: Limit[] = [];
  for (const [prefix, name, windowMs] of DASHED) {
    const lim = vals.get(prefix + 'limit') ?? (name === 'default' ? vals.get('x-rate-limit') : undefined);
    const rem = vals.get(prefix + 'remaining');
    const rst = vals.get(prefix + 'reset');
    if (lim === undefined && rem === undefined && rst === undefined) continue;
    const l = newLimit(name, 'requests', 'x-rate-limit');
    l.windowMs = windowMs;
    if (name === 'default') {
      const iv = vals.get('x-rate-limit-interval');
      const s = iv === undefined ? undefined : parseCount(iv);
      if (s !== undefined && s > 0) l.windowMs = secondsToMs(s);
    }
    if (lim !== undefined) l.max = parseCount(lim);
    if (rem !== undefined) l.remaining = parseCount(rem);
    if (rst !== undefined) {
      const t = parseReset(rst, nowMs);
      if (t !== undefined) l.reset = toDate(t);
    }
    if (l.max === undefined && l.remaining === undefined && !l.reset) continue;
    out.push(l);
  }
  return out;
}

// HubSpot. The rolling window (max, remaining, interval-milliseconds) is the
// "interval" limit and the daily pair is "daily". HubSpot sends no reset time,
// so reset stays undefined. The deprecated -secondly pair is skipped.
//
// https://developers.hubspot.com/docs/developer-tooling/platform/usage-guidelines
function parseHubSpot(vals: Map<string, string>): Limit[] {
  const p = 'x-hubspot-ratelimit-';
  const out: Limit[] = [];
  const max = vals.get(p + 'max');
  const rem = vals.get(p + 'remaining');
  if (max !== undefined || rem !== undefined) {
    const l = newLimit('interval', 'requests', 'hubspot');
    if (max !== undefined) l.max = parseCount(max);
    if (rem !== undefined) l.remaining = parseCount(rem);
    const iv = vals.get(p + 'interval-milliseconds');
    const ms = iv === undefined ? undefined : parseCount(iv);
    if (ms !== undefined && ms > 0 && ms <= MAX_WAIT_MS) l.windowMs = ms;
    if (l.max !== undefined || l.remaining !== undefined) out.push(l);
  }
  const day = vals.get(p + 'daily');
  const dayRem = vals.get(p + 'daily-remaining');
  if (day !== undefined || dayRem !== undefined) {
    const l = newLimit('daily', 'requests', 'hubspot');
    l.windowMs = 86400000;
    if (day !== undefined) l.max = parseCount(day);
    if (dayRem !== undefined) l.remaining = parseCount(dayRem);
    if (l.max !== undefined || l.remaining !== undefined) out.push(l);
  }
  return out;
}

// Shopify REST Admin API: X-Shopify-Shop-Api-Call-Limit is "used/size" for a
// leaky bucket, such as "32/40". No reset time is sent.
//
// https://shopify.dev/docs/api/admin-rest/usage/rate-limits
function parseShopify(vals: Map<string, string>): Limit[] {
  const v = vals.get('x-shopify-shop-api-call-limit');
  if (v === undefined) return [];
  const i = v.indexOf('/');
  if (i < 0) return [];
  const used = parseCount(v.slice(0, i));
  const size = parseCount(v.slice(i + 1));
  if (used === undefined || size === undefined || size === 0) return [];
  const l = newLimit('default', 'requests', 'shopify');
  l.used = used;
  l.max = size;
  l.remaining = Math.max(0, size - used);
  return [l];
}

// Zendesk's per-endpoint headers, zendesk-ratelimit-{name}: total=100;
// remaining=99; resets=41. total is the allocation, remaining what is left and
// resets the seconds until it refills. The name is the endpoint
// ("tickets-index", "tickets-update", "search-index").
// Zendesk's account-wide limit arrives in x-rate-limit and the RateLimit-*
// trio, read by the other parsers.
//
// https://developer.zendesk.com/documentation/api-basics/best-practices/best-practices-for-avoiding-rate-limiting
// https://developer.zendesk.com/api-reference/ticketing/tickets/tickets/
function parseZendesk(vals: Map<string, string>, nowMs: number): Limit[] {
  const p = 'zendesk-ratelimit-';
  const out: Limit[] = [];
  for (const [k, raw] of vals) {
    if (!k.startsWith(p)) continue;
    const name = k.slice(p.length);
    if (!isLimitName(name)) continue;
    const l = newLimit(name, 'requests', 'zendesk');
    // A value joined from repeated lines was already split.
    for (const part of raw.split(';')) {
      const eq = part.indexOf('=');
      if (eq < 0) continue;
      const val = part.slice(eq + 1).trim();
      switch (part.slice(0, eq).trim().toLowerCase()) {
        case 'total':
          l.max = parseCount(val);
          break;
        case 'remaining':
          l.remaining = parseCount(val);
          break;
        case 'resets': {
          const s = parsePlainFloat(val);
          if (s !== undefined) l.reset = toDate(nowMs + s * 1000);
          break;
        }
      }
    }
    if (l.max === undefined && l.remaining === undefined && !l.reset) continue;
    out.push(l);
  }
  return out;
}

function firstToken(v: string): string {
  const i = v.search(/[,;]/);
  return (i >= 0 ? v.slice(0, i) : v).trim();
}

const secondsToMs = (s: number) => (s * 1000 <= Number.MAX_SAFE_INTEGER ? s * 1000 : undefined);

// RateLimit-Limit, RateLimit-Remaining and RateLimit-Reset from drafts 00 to
// 06. Reset is delta-seconds by spec, but the size heuristic is applied
// because some servers send a timestamp. RateLimit-Limit may carry quota
// policies ("100, 100;w=60"); the first value is the limit and a matching w
// parameter gives the window.
//
// GitLab adds RateLimit-Name (the throttle), RateLimit-Observed (requests
// counted in the window) and, on a 429, RateLimit-ResetTime (an HTTP-date).
// It also rounds RateLimit-Limit to a per-minute figure while Remaining is
// counted against the real limit, so with a one-hour window the trio can say
// 120 max and 7150 remaining. When Observed is sent and something remains,
// max is taken from remaining + observed, which is the real limit.
//
// https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-ratelimit-headers-06
// https://docs.gitlab.com/administration/settings/user_and_ip_rate_limits/
function parseIETFLegacy(vals: Map<string, string>, nowMs: number): Limit[] {
  const lim = vals.get('ratelimit-limit');
  const rem = vals.get('ratelimit-remaining');
  const rst = vals.get('ratelimit-reset');
  if (lim === undefined && rem === undefined && rst === undefined) return [];
  const name = vals.get('ratelimit-name');
  const l = newLimit(name !== undefined && isLimitName(name) ? name : 'default', 'requests', 'ietf-legacy');
  if (lim !== undefined) {
    l.max = parseCount(firstToken(lim));
    if (l.max !== undefined) {
      outer: for (const item of lim.split(',')) {
        const parts = item.split(';');
        if (parseCount(parts[0]!) !== l.max) continue;
        for (const p of parts.slice(1)) {
          const eq = p.indexOf('=');
          if (eq < 0 || p.slice(0, eq).trim() !== 'w') continue;
          const s = parseCount(p.slice(eq + 1));
          if (s !== undefined && s > 0) {
            l.windowMs = secondsToMs(s);
            if (l.windowMs !== undefined) break outer;
          }
        }
      }
    }
  }
  if (rem !== undefined) l.remaining = parseCount(firstToken(rem));
  const obs = vals.get('ratelimit-observed');
  if (obs !== undefined) l.used = parseCount(firstToken(obs));
  if (l.remaining !== undefined && l.remaining > 0 && l.used !== undefined) {
    const total = l.remaining + l.used;
    if (total <= Number.MAX_SAFE_INTEGER && total !== l.max) {
      l.max = total;
      l.windowMs = undefined; // the w parameter, if any, described the rounded figure
    }
  }
  if (rst !== undefined) {
    const t = parseReset(firstToken(rst), nowMs);
    if (t !== undefined) l.reset = toDate(t);
  }
  // RateLimit-ResetTime is only a fallback: GitLab always sends RateLimit-Reset
  // next to it.
  if (!l.reset) {
    const rt = vals.get('ratelimit-resettime');
    if (rt !== undefined) {
      const t = parseHTTPDate(rt, nowMs);
      if (t !== undefined) l.reset = toDate(t);
    }
  }
  if (l.max === undefined && l.remaining === undefined && l.used === undefined && !l.reset) return [];
  return [l];
}

// A short header token (letters, digits, "_", "-", ".") is accepted as a
// limit name, so odd values never end up in logs or metrics labels.
const isLimitName = (v: string) => /^[A-Za-z0-9_.-]{1,64}$/.test(v);

// The structured RateLimit and RateLimit-Policy fields.
//
// Draft 12 uses a (available) and w (effective window) on RateLimit. Drafts 08
// to 11 used r and t for the same things, and Cloudflare's API still sends
// those, so both are read. Policies and limits are joined by case-insensitive
// identifier. Per the draft, a field that fails structured field parsing is
// ignored as a whole.
//
// https://www.ietf.org/archive/id/draft-ietf-httpapi-ratelimit-headers-12.html
// https://developers.cloudflare.com/fundamentals/api/reference/limits/
function parseIETF(rl: string[], rlp: string[], nowMs: number): Limit[] {
  if (rl.length === 0 && rlp.length === 0) return [];
  const byName = new Map<string, Limit>();
  const get = (id: string) => {
    const key = id.toLowerCase();
    let l = byName.get(key);
    if (!l) byName.set(key, (l = newLimit(id, 'requests', 'ietf')));
    return l;
  };

  for (const it of parseSFList(rlp.join(', ')) ?? []) {
    const q = intParam(it, 'q');
    if (q === undefined || it.value === '') continue; // q is required
    const l = get(it.value);
    l.max = q;
    // qu is a String in draft 12, but a Token is accepted too on purpose:
    // some servers send qu=requests unquoted.
    const qu = strParam(it, 'qu');
    if (qu) l.kind = kindOf(qu);
    const w = intParam(it, 'w');
    if (w !== undefined && w > 0) l.windowMs = secondsToMs(w);
  }
  for (const it of parseSFList(rl.join(', ')) ?? []) {
    const a = intParam(it, 'a') ?? intParam(it, 'r');
    if (a === undefined || it.value === '') continue;
    const l = get(it.value);
    l.remaining = a;
    const w = intParam(it, 'w') ?? intParam(it, 't');
    if (w !== undefined) {
      const ms = secondsToMs(w);
      if (ms !== undefined) l.reset = toDate(nowMs + ms);
    }
  }
  return [...byName.values()];
}
