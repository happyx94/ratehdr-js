import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../dist/esm/index.js';

const now = Date.UTC(2026, 11, 22, 2, 15, 0);
const after = (ms) => new Date(now + ms);
const S = 1000;
const MIN = 60 * S;
const H = 60 * MIN;
const DAY = 24 * H;
const unixS = (ms) => String(Math.floor((now + ms) / 1000));
const unixMs = (ms) => String(now + ms);

const hdr = (...kv) => {
  const out = [];
  for (let i = 0; i < kv.length; i += 2) out.push([kv[i], kv[i + 1]]);
  return out;
};

const lim = (name, kind, scheme, max, remaining, reset, windowMs, used) => ({
  name,
  kind,
  scheme,
  max,
  remaining,
  used,
  reset,
  windowMs,
});

test('linear', () => {
  // https://linear.app/developers/rate-limiting (resets are Unix milliseconds)
  const got = parse(
    hdr(
      'X-RateLimit-Requests-Limit', '2500',
      'X-RateLimit-Requests-Remaining', '2499',
      'X-RateLimit-Requests-Reset', unixMs(H),
      'X-Complexity', '66',
      'X-RateLimit-Complexity-Limit', '3000000',
      'X-RateLimit-Complexity-Remaining', '2999934',
      'X-RateLimit-Complexity-Reset', unixMs(H),
    ),
    now,
  );
  assert.deepEqual(got.sources, ['x-ratelimit-named']);
  assert.deepEqual(got.limits, [
    lim('complexity', 'complexity', 'x-ratelimit-named', 3000000, 2999934, after(H)),
    lim('requests', 'requests', 'x-ratelimit-named', 2500, 2499, after(H)),
  ]);
});

test('linear endpoint limit', () => {
  const got = parse(
    hdr(
      'Retry-After', '30',
      'X-RateLimit-Requests-Limit', '2500',
      'X-RateLimit-Requests-Remaining', '2400',
      'X-RateLimit-Requests-Reset', unixMs(H),
      'X-RateLimit-Endpoint-Requests-Limit', '10',
      'X-RateLimit-Endpoint-Requests-Remaining', '0',
      'X-RateLimit-Endpoint-Requests-Reset', unixMs(30 * S),
      'X-RateLimit-Endpoint-Name', 'issueCreate',
    ),
    now,
  );
  assert.deepEqual(got.sources, ['retry-after', 'x-ratelimit-named']);
  assert.deepEqual(got.limits, [
    lim('endpoint-requests', 'requests', 'x-ratelimit-named', 10, 0, after(30 * S)),
    lim('requests', 'requests', 'x-ratelimit-named', 2500, 2400, after(H)),
  ]);
  assert.equal(got.waitFor(), 30 * S);
});

test('name-first parser leaves the other x-ratelimit forms alone', () => {
  const base = [
    'x-ratelimit-limit-requests', '60',
    'x-ratelimit-remaining-requests', '59',
    'x-ratelimit-reset-requests', '1s',
    'x-ratelimit-reset-requests-day', '1h',
    'x-ratelimit-limit-ocr-pages-minute', '100',
    'x-ratelimit-remaining-ocr-pages-minute', '90',
    'x-ratelimit-limit', '5000',
    'x-ratelimit-remaining', '4999',
    'x-ratelimit-used', '1',
    'x-ratelimit-reset-after', '12',
    'x-ratelimit-resource', 'core',
  ];
  const extra = [
    'x-ratelimit-bucket', 'abc',
    'x-ratelimit-global', 'true',
    'x-ratelimit-scope', 'user',
    'x-ratelimit-over-limit', '1',
    'x-ratelimit-', '1',
    'x-ratelimit--limit', '1',
  ];
  const want = parse(hdr(...base), now);
  const got = parse(hdr(...base, ...extra), now);
  assert.deepEqual(got.sources, ['openai', 'x-ratelimit']);
  assert.deepEqual(got.limits, want.limits);
  assert.deepEqual(
    got.limits.map((l) => `${l.scheme}:${l.name}`),
    ['openai:ocr-pages-minute', 'openai:requests', 'openai:requests-day', 'x-ratelimit:core'],
  );
  for (const v of ['yes', '1']) assert.deepEqual(parse(hdr('X-Ratelimit-Over-Limit', v), now).limits, [], v);
});

test('x api', () => {
  const got = parse(
    hdr(
      'x-rate-limit-limit', '100',
      'x-rate-limit-remaining', '99',
      'x-rate-limit-reset', unixS(15 * MIN),
      'x-app-limit-24hour-limit', '10000',
      'x-app-limit-24hour-remaining', '9998',
      'x-app-limit-24hour-reset', unixS(20 * H),
      'x-user-limit-24hour-limit', '100',
      'x-user-limit-24hour-remaining', '0',
      'x-user-limit-24hour-reset', unixS(5 * H),
    ),
    now,
  );
  assert.deepEqual(got.sources, ['x-rate-limit']);
  assert.deepEqual(got.limits, [
    lim('app-24hour', 'requests', 'x-rate-limit', 10000, 9998, after(20 * H), DAY),
    lim('default', 'requests', 'x-rate-limit', 100, 99, after(15 * MIN)),
    lim('user-24hour', 'requests', 'x-rate-limit', 100, 0, after(5 * H), DAY),
  ]);
  // The endpoint window has room, but the daily user cap is spent.
  assert.equal(got.waitFor(), 5 * H);
});

test('x api with only a reset, or garbage', () => {
  assert.deepEqual(parse(hdr('X-Rate-Limit-Reset', unixS(MIN)), now).limits, [
    lim('default', 'requests', 'x-rate-limit', undefined, undefined, after(MIN)),
  ]);
  assert.deepEqual(parse(hdr('X-Rate-Limit-Limit', 'lots', 'x-app-limit-24hour-reset', 'soon'), now).limits, []);
});

test('hubspot', () => {
  // Header names from
  // https://developers.hubspot.com/docs/developer-tooling/platform/usage-guidelines
  const got = parse(
    hdr(
      'X-HubSpot-RateLimit-Daily', '1000000',
      'X-HubSpot-RateLimit-Daily-Remaining', '999999',
      'X-HubSpot-RateLimit-Interval-Milliseconds', '10000',
      'X-HubSpot-RateLimit-Max', '190',
      'X-HubSpot-RateLimit-Remaining', '189',
      'X-HubSpot-RateLimit-Secondly', '19',
      'X-HubSpot-RateLimit-Secondly-Remaining', '18',
    ),
    now,
  );
  assert.deepEqual(got.sources, ['hubspot']);
  assert.deepEqual(got.limits, [
    lim('daily', 'requests', 'hubspot', 1000000, 999999, undefined, DAY),
    lim('interval', 'requests', 'hubspot', 190, 189, undefined, 10 * S),
  ]);
  assert.equal(got.waitFor(), undefined);
});

test('hubspot oauth and bad interval', () => {
  assert.deepEqual(
    parse(
      hdr('X-HubSpot-RateLimit-Max', '110', 'X-HubSpot-RateLimit-Remaining', '0', 'X-HubSpot-RateLimit-Interval-Milliseconds', '-5'),
      now,
    ).limits,
    [lim('interval', 'requests', 'hubspot', 110, 0, undefined, undefined)],
  );
  assert.deepEqual(parse(hdr('X-HubSpot-RateLimit-Max', 'x', 'X-HubSpot-RateLimit-Daily', ''), now).limits, []);
});

test('shopify', () => {
  // https://shopify.dev/docs/api/admin-rest/usage/rate-limits
  assert.deepEqual(parse(hdr('X-Shopify-Shop-Api-Call-Limit', '32/40'), now).limits, [
    lim('default', 'requests', 'shopify', 40, 8, undefined, undefined, 32),
  ]);
  const full = parse(hdr('X-Shopify-Shop-Api-Call-Limit', ' 40 / 40 ', 'Retry-After', '2.0'), now);
  assert.deepEqual(full.sources, ['retry-after', 'shopify']);
  assert.deepEqual(full.limits, [lim('default', 'requests', 'shopify', 40, 0, undefined, undefined, 40)]);
  assert.equal(full.waitFor(), 2 * S);
  assert.deepEqual(parse(hdr('X-Shopify-Shop-Api-Call-Limit', '41/40'), now).limits, [
    lim('default', 'requests', 'shopify', 40, 0, undefined, undefined, 41),
  ]);
  for (const v of ['40', 'a/40', '32/', '/40', '-1/40', '32/40/2', '40/0']) {
    assert.deepEqual(parse(hdr('X-Shopify-Shop-Api-Call-Limit', v), now).limits, [], v);
  }
});

test('mixed families sort by scheme', () => {
  const got = parse(
    hdr(
      'X-Shopify-Shop-Api-Call-Limit', '1/40',
      'x-rate-limit-remaining', '5',
      'X-RateLimit-Requests-Remaining', '7',
      'x-ratelimit-remaining', '9',
      'X-HubSpot-RateLimit-Remaining', '3',
    ),
    now,
  );
  assert.deepEqual(
    got.limits.map((l) => l.scheme),
    ['x-ratelimit', 'x-ratelimit-named', 'x-rate-limit', 'hubspot', 'shopify'],
  );
  assert.deepEqual(got.sources, ['x-ratelimit', 'x-ratelimit-named', 'x-rate-limit', 'hubspot', 'shopify']);
});

const httpDate = (ms) => new Date(Math.floor((now + ms) / 1000) * 1000).toUTCString();
const whole = (ms) => new Date(Math.floor((now + ms) / 1000) * 1000);

test('gitlab', () => {
  // docs.gitlab.com/administration/settings/user_and_ip_rate_limits/ and
  // lib/gitlab/rack_attack/request_throttle_data.rb
  const got = parse(
    hdr(
      'RateLimit-Name', 'throttle_authenticated_api',
      'RateLimit-Limit', '2000',
      'RateLimit-Observed', '67',
      'RateLimit-Remaining', '1933',
      'RateLimit-Reset', unixS(30 * S),
    ),
    now,
  );
  assert.deepEqual(got.sources, ['ietf-legacy']);
  assert.deepEqual(got.limits, [lim('throttle_authenticated_api', 'requests', 'ietf-legacy', 2000, 1933, after(30 * S), undefined, 67)]);
});

test('gitlab rounded limit', () => {
  // Self-managed defaults: 7200 per 3600s, sent as RateLimit-Limit 120.
  let got = parse(
    hdr(
      'RateLimit-Name', 'throttle_authenticated_api',
      'RateLimit-Limit', '120',
      'RateLimit-Observed', '50',
      'RateLimit-Remaining', '7150',
      'RateLimit-Reset', unixS(20 * MIN),
    ),
    now,
  );
  assert.deepEqual(got.limits, [lim('throttle_authenticated_api', 'requests', 'ietf-legacy', 7200, 7150, after(20 * MIN), undefined, 50)]);
  // A period under a minute rounds the other way: 10 per 30s is sent as 20.
  got = parse(hdr('RateLimit-Limit', '20', 'RateLimit-Observed', '4', 'RateLimit-Remaining', '6'), now);
  assert.deepEqual(got.limits, [lim('default', 'requests', 'ietf-legacy', 10, 6, undefined, undefined, 4)]);
});

test('gitlab throttled keeps the sent limit', () => {
  const got = parse(
    hdr(
      'Retry-After', '30',
      'RateLimit-Name', 'throttle_unauthenticated_api',
      'RateLimit-Limit', '60',
      'RateLimit-Observed', '67',
      'RateLimit-Remaining', '0',
      'RateLimit-Reset', unixS(30 * S),
      'RateLimit-ResetTime', httpDate(30 * S),
    ),
    now,
  );
  assert.deepEqual(got.sources, ['retry-after', 'ietf-legacy']);
  assert.deepEqual(got.limits, [lim('throttle_unauthenticated_api', 'requests', 'ietf-legacy', 60, 0, whole(30 * S), undefined, 67)]);
  assert.equal(got.waitFor(), 30 * S);
});

test('gitlab reset time fallback', () => {
  const got = parse(hdr('RateLimit-Limit', '60', 'RateLimit-Remaining', '0', 'RateLimit-ResetTime', httpDate(MIN)), now);
  assert.deepEqual(got.limits, [lim('default', 'requests', 'ietf-legacy', 60, 0, whole(MIN))]);
});

test('legacy name is validated', () => {
  for (const n of ['has space', 'semi;colon', 'a'.repeat(65), 'caf\u00e9']) {
    const got = parse(hdr('RateLimit-Name', n, 'RateLimit-Limit', '10', 'RateLimit-Remaining', '5'), now);
    assert.deepEqual(got.limits, [lim('default', 'requests', 'ietf-legacy', 10, 5)]);
  }
  assert.deepEqual(parse(hdr('RateLimit-Name', 'x'), now).limits, []);
});

test('legacy without observed is unchanged', () => {
  const got = parse(hdr('RateLimit-Limit', '100, 100;w=60', 'RateLimit-Remaining', '150'), now);
  assert.deepEqual(got.limits, [lim('default', 'requests', 'ietf-legacy', 100, 150, undefined, MIN)]);
});

test('gitlab edge cases', () => {
  const one = (...kv) => parse(hdr(...kv), now).limits;
  // The w parameter described the rounded figure, so it goes when max changes.
  assert.deepEqual(one('RateLimit-Limit', '120, 120;w=60', 'RateLimit-Observed', '50', 'RateLimit-Remaining', '7150'), [
    lim('default', 'requests', 'ietf-legacy', 7200, 7150, undefined, undefined, 50),
  ]);
  // When the sum matches the sent limit, the window stays.
  assert.deepEqual(one('RateLimit-Limit', '100, 100;w=60', 'RateLimit-Observed', '40', 'RateLimit-Remaining', '60'), [
    lim('default', 'requests', 'ietf-legacy', 100, 60, undefined, MIN, 40),
  ]);
  // A sum past the safe integer range keeps the sent limit.
  const big = String(Number.MAX_SAFE_INTEGER);
  assert.deepEqual(one('RateLimit-Limit', '120', 'RateLimit-Observed', '1', 'RateLimit-Remaining', big), [
    lim('default', 'requests', 'ietf-legacy', 120, Number.MAX_SAFE_INTEGER, undefined, undefined, 1),
  ]);
  // A bad Observed is ignored.
  assert.deepEqual(one('RateLimit-Limit', '120', 'RateLimit-Observed', 'lots', 'RateLimit-Remaining', '7150'), [
    lim('default', 'requests', 'ietf-legacy', 120, 7150),
  ]);
  // Observed without Remaining is reported but can't fix max.
  assert.deepEqual(one('RateLimit-Limit', '120', 'RateLimit-Observed', '50'), [
    lim('default', 'requests', 'ietf-legacy', 120, undefined, undefined, undefined, 50),
  ]);
});

test('gitlab repeated name', () => {
  // fetch Headers joins repeated fields with ", ".
  const h = new Headers();
  h.append('RateLimit-Name', 'throttle_authenticated_api');
  h.append('RateLimit-Name', 'throttle_authenticated_api');
  h.append('RateLimit-Limit', '10');
  h.append('RateLimit-Remaining', '5');
  assert.deepEqual(parse(h, now).limits, [lim('throttle_authenticated_api', 'requests', 'ietf-legacy', 10, 5)]);
});
