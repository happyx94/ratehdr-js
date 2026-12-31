import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, SCHEMES } from '../dist/esm/index.js';
import { parseReset, parseCount, kindOf, parseDuration, parseHTTPDate, splitJoined } from '../dist/esm/parse.js';
import { parseSFList } from '../dist/esm/sf.js';

const now = Date.UTC(2026, 11, 22, 2, 15, 0);
const after = (ms) => new Date(now + ms);
const S = 1000;
const MIN = 60 * S;

// Pairs keep repeated names, like http.Header.Add.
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

const providers = [
  {
    // Sample values from https://developers.openai.com/api/docs/guides/rate-limits
    name: 'openai',
    h: hdr(
      'Retry-After', '56',
      'x-ratelimit-limit-requests', '60',
      'x-ratelimit-limit-tokens', '150000',
      'x-ratelimit-remaining-requests', '59',
      'x-ratelimit-remaining-tokens', '149984',
      'x-ratelimit-reset-requests', '1s',
      'x-ratelimit-reset-tokens', '6m0s',
      'x-ratelimit-limit-project-tokens', '60000',
      'x-ratelimit-remaining-project-tokens', '57000',
      'x-ratelimit-reset-project-tokens', '3s',
      'x-request-id', 'req_123',
    ),
    sources: ['retry-after', 'openai'],
    limits: [
      lim('project-tokens', 'tokens', 'openai', 60000, 57000, after(3 * S)),
      lim('requests', 'requests', 'openai', 60, 59, after(S)),
      lim('tokens', 'tokens', 'openai', 150000, 149984, after(6 * MIN)),
    ],
    ra: 56 * S,
  },
  {
    // https://learn.microsoft.com/en-us/azure/ai-foundry/openai/how-to/quota
    name: 'azure openai',
    h: hdr(
      'x-ratelimit-limit-requests', '60',
      'x-ratelimit-limit-tokens', '150000',
      'x-ratelimit-remaining-requests', '59',
      'x-ratelimit-remaining-tokens', '149984',
      'x-ratelimit-reset-requests', '10',
      'x-ratelimit-reset-tokens', '300',
      'retry-after-ms', '2000',
    ),
    sources: ['retry-after', 'openai'],
    limits: [
      lim('requests', 'requests', 'openai', 60, 59, after(10 * S)),
      lim('tokens', 'tokens', 'openai', 150000, 149984, after(300 * S)),
    ],
    ra: 2 * S,
  },
  {
    // https://console.groq.com/docs/rate-limits
    name: 'groq',
    h: hdr(
      'retry-after', '2',
      'x-ratelimit-limit-requests', '14400',
      'x-ratelimit-limit-tokens', '18000',
      'x-ratelimit-remaining-requests', '14370',
      'x-ratelimit-remaining-tokens', '17997',
      'x-ratelimit-reset-requests', '2m59.56s',
      'x-ratelimit-reset-tokens', '7.66s',
    ),
    sources: ['retry-after', 'openai'],
    limits: [
      lim('requests', 'requests', 'openai', 14400, 14370, after(2 * MIN + 59560)),
      lim('tokens', 'tokens', 'openai', 18000, 17997, after(7660)),
    ],
    ra: 2 * S,
  },
  {
    // Mistral names carry the window and send no reset.
    // https://docs.mistral.ai/resources/known-limitations
    name: 'mistral',
    h: hdr(
      'x-ratelimit-limit-tokens-minute', '625000',
      'x-ratelimit-remaining-tokens-minute', '624988',
      'x-ratelimit-tokens-query-cost', '12',
      'x-ratelimit-limit-req-minute', '125',
      'x-ratelimit-limit-ocr-pages-minute', '1000',
      'x-ratelimit-remaining-ocr-pages-minute', '998',
    ),
    sources: ['openai'],
    limits: [
      lim('ocr-pages-minute', 'ocr_pages', 'openai', 1000, 998, undefined, MIN),
      lim('req-minute', 'requests', 'openai', 125, undefined, undefined, MIN),
      lim('tokens-minute', 'tokens', 'openai', 625000, 624988, undefined, MIN),
    ],
  },
  {
    // https://platform.claude.com/docs/en/api/rate-limits
    name: 'anthropic',
    h: hdr(
      'retry-after', '30',
      'anthropic-ratelimit-requests-limit', '50',
      'anthropic-ratelimit-requests-remaining', '0',
      'anthropic-ratelimit-requests-reset', '2026-12-22T02:15:30Z',
      'anthropic-ratelimit-tokens-limit', '120000',
      'anthropic-ratelimit-tokens-remaining', '90000',
      'anthropic-ratelimit-tokens-reset', '2026-12-22T02:15:12Z',
      'anthropic-ratelimit-input-tokens-limit', '100000',
      'anthropic-ratelimit-input-tokens-remaining', '80000',
      'anthropic-ratelimit-input-tokens-reset', '2026-12-22T02:15:12Z',
      'anthropic-ratelimit-output-tokens-limit', '20000',
      'anthropic-ratelimit-output-tokens-remaining', '10000',
      'anthropic-ratelimit-output-tokens-reset', '2026-12-22T02:15:06.5Z',
      'anthropic-priority-input-tokens-limit', '5000',
      'anthropic-priority-input-tokens-remaining', '5000',
      'anthropic-priority-input-tokens-reset', '2026-12-22T02:16:00Z',
      'anthropic-ratelimit-unified-reset', '1790000000',
      'anthropic-organization-id', 'org-1',
      'request-id', 'req_1',
    ),
    sources: ['retry-after', 'anthropic'],
    limits: [
      lim('input-tokens', 'input_tokens', 'anthropic', 100000, 80000, after(12 * S)),
      lim('output-tokens', 'output_tokens', 'anthropic', 20000, 10000, after(6500)),
      lim('priority-input-tokens', 'input_tokens', 'anthropic', 5000, 5000, after(MIN)),
      lim('requests', 'requests', 'anthropic', 50, 0, after(30 * S)),
      lim('tokens', 'tokens', 'anthropic', 120000, 90000, after(12 * S)),
    ],
    ra: 30 * S,
  },
  {
    // https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
    name: 'github',
    h: hdr(
      'X-RateLimit-Limit', '5000',
      'X-RateLimit-Remaining', '0',
      'X-RateLimit-Used', '5000',
      'X-RateLimit-Reset', '1797906600', // 2026-12-22T02:30:00Z
      'X-RateLimit-Resource', 'core',
    ),
    sources: ['x-ratelimit'],
    limits: [lim('core', 'requests', 'x-ratelimit', 5000, 0, after(15 * MIN), undefined, 5000)],
  },
  {
    // Reset in Unix milliseconds. https://openrouter.ai/docs/api-reference/limits
    name: 'openrouter',
    h: hdr('X-RateLimit-Limit', '20', 'X-RateLimit-Remaining', '0', 'X-RateLimit-Reset', '1797905760000'),
    sources: ['x-ratelimit'],
    limits: [lim('default', 'requests', 'x-ratelimit', 20, 0, after(MIN))],
  },
  {
    // Drafts 08-11 parameters, as sent by Cloudflare.
    name: 'cloudflare',
    h: hdr('Ratelimit', '"default";r=50;t=30', 'Ratelimit-Policy', '"default";q=100;w=60'),
    sources: ['ietf'],
    limits: [lim('default', 'requests', 'ietf', 100, 50, after(30 * S), MIN)],
  },
  {
    // draft-ietf-httpapi-ratelimit-headers-12 examples.
    name: 'ietf draft 12',
    h: hdr(
      'RateLimit-Policy', 'burst;q=100;w=60,"daily";q=1000;w=86400',
      'RateLimit', 'default;a=50;w=30, DAILY;a=0;w=3600;c=1',
    ),
    sources: ['ietf'],
    limits: [
      lim('burst', 'requests', 'ietf', 100, undefined, undefined, MIN),
      lim('daily', 'requests', 'ietf', 1000, 0, after(3600 * S), 86400 * S),
      lim('default', 'requests', 'ietf', undefined, 50, after(30 * S)),
    ],
  },
  {
    name: 'ietf quota unit and partition key',
    h: hdr(
      'RateLimit-Policy', '"bytes";q=1048576;qu="content-bytes";w=60;pk=:dXNlcjE=:',
      'RateLimit', '"bytes";a=1024;pk=:dXNlcjE=:',
    ),
    sources: ['ietf'],
    limits: [lim('bytes', 'content_bytes', 'ietf', 1048576, 1024, undefined, MIN)],
  },
  {
    name: 'ietf legacy trio',
    h: hdr('RateLimit-Limit', '10', 'RateLimit-Remaining', '1', 'RateLimit-Reset', '7'),
    sources: ['ietf-legacy'],
    limits: [lim('default', 'requests', 'ietf-legacy', 10, 1, after(7 * S))],
  },
  {
    name: 'ietf legacy with policy in limit',
    h: hdr('RateLimit-Limit', '100, 100;w=60, 1000;w=3600', 'RateLimit-Remaining', '0', 'RateLimit-Reset', '42'),
    sources: ['ietf-legacy'],
    limits: [lim('default', 'requests', 'ietf-legacy', 100, 0, after(42 * S), MIN)],
  },
  { name: 'nothing', h: hdr('Content-Type', 'application/json'), sources: [], limits: [] },
];

for (const tt of providers) {
  test(`parse: ${tt.name}`, () => {
    const got = parse(tt.h, now);
    assert.deepEqual(got.sources, tt.sources);
    assert.equal(got.retryAfterMs, tt.ra);
    assert.deepEqual(got.limits, tt.limits);
    assert.equal(got.at.getTime(), now);
  });
}

test('parse accepts fetch Headers, plain objects, Maps and Node-style arrays', () => {
  const want = parse(hdr('Retry-After', '5', 'x-ratelimit-remaining-tokens', '7'), now);
  const inputs = [
    new Headers({ 'Retry-After': '5', 'x-ratelimit-remaining-tokens': '7' }),
    { 'retry-after': '5', 'x-ratelimit-remaining-tokens': 7 },
    { 'retry-after': ['', '5'], 'x-ratelimit-remaining-tokens': ['7'], 'set-cookie': ['a=b'], 'x-empty': undefined },
    new Map([['retry-after', '5'], ['x-ratelimit-remaining-tokens', '7']]),
  ];
  for (const h of inputs) {
    const got = parse(h, now);
    assert.equal(got.retryAfterMs, want.retryAfterMs);
    assert.deepEqual(got.limits, want.limits);
  }
});

test('parse takes a Date and defaults to now', () => {
  assert.equal(parse({}, new Date(now)).at.getTime(), now);
  const t0 = Date.now();
  const at = parse({}).at.getTime();
  assert.ok(at >= t0 && at <= Date.now());
});

test('parse ignores junk input', () => {
  assert.deepEqual(parse(null).limits, []);
  assert.deepEqual(parse([['x-ratelimit-limit']]).limits, []);
  assert.deepEqual(parse([null, 'x', ['x-ratelimit-limit', '5']]).limits.length, 1);
});

test('reset heuristic', () => {
  const cases = [
    ['0', now],
    ['30', now + 30 * S],
    ['59.70', now + 59700],
    ['999999999', now + 999999999 * S], // just under the epoch threshold
    ['1797906600', 1797906600 * S],
    ['1797906600.5', 1797906600500],
    ['1797906600000', 1797906600000],
    ['20ms', now + 20],
    ['1h2m3.5s', now + 3600 * S + 2 * MIN + 3500],
    ['.5s', now + 500],
    ['1.5h', now + 5400 * S],
    ['300us', now + 0.3],
    ['2026-12-22T02:15:30Z', now + 30 * S],
    ['2026-12-21T18:15:30-08:00', now + 30 * S],
    ['2026-12-22T02:15:30.123456789Z', now + 30 * S + 123.456789],
    ['Tue, 22 Dec 2026 02:16:00 GMT', now + MIN],
    ['Tuesday, 22-Dec-26 02:16:00 GMT', now + MIN],
    ['Tue Dec 22 02:16:00 2026', now + MIN],
    ['-5', undefined],
    ['-5s', undefined],
    ['1e9', undefined],
    ['soon', undefined],
    ['', undefined],
    ['.', undefined],
    ['s', undefined],
    ['5', now + 5 * S],
    ['5x', undefined],
    ['2026-02-30T00:00:00Z', undefined],
    ['2026-12-22 02:15:30Z', undefined],
    ['Tue, 32 Dec 2026 02:16:00 GMT', undefined],
    ['Tue, 22 Dec 2026 24:00:00 GMT', undefined],
    ['99999999999999999999', undefined],
    ['9'.repeat(400), undefined],
    ['100000000000000', 1e14], // upper cap, year 5138
    ['100000000000001', undefined],
    ['1797906600000000', undefined], // microseconds
    ['1797906600000000000', undefined], // nanoseconds
  ];
  for (const [inp, want] of cases) assert.equal(parseReset(inp, now), want, inp);
});

test('go durations', () => {
  assert.equal(parseDuration('0'), 0);
  assert.equal(parseDuration('6m0s'), 6 * MIN);
  assert.equal(parseDuration('1µs'), 0.001);
  assert.equal(parseDuration('+2s'), 2000);
  assert.equal(parseDuration('2'), undefined);
  assert.equal(parseDuration('1m.s'), undefined);
  assert.equal(parseDuration('1d'), undefined);
});

test('http dates', () => {
  assert.equal(parseHTTPDate('Sun, 06 Nov 1994 08:49:37 GMT', now), Date.UTC(1994, 10, 6, 8, 49, 37));
  assert.equal(parseHTTPDate('Sunday, 06-Nov-94 08:49:37 GMT', now), Date.UTC(1994, 10, 6, 8, 49, 37));
  assert.equal(parseHTTPDate('Sun Nov  6 08:49:37 1994', now), Date.UTC(1994, 10, 6, 8, 49, 37));
  assert.equal(parseHTTPDate('Sun, 06 Nov 1994 08:49:37 UTC', now), undefined);
  assert.equal(parseHTTPDate('Sun, 06 Foo 1994 08:49:37 GMT', now), undefined);
});

test('rfc 850 two-digit years follow RFC 9110', () => {
  const at = (iso) => Date.parse(iso);
  const cases = [
    ['Tuesday, 22-Dec-26 02:16:00 GMT', at('2026-12-22T02:16:00Z')],
    ['Sunday, 06-Nov-94 08:49:37 GMT', at('1994-11-06T08:49:37Z')],
    ['Friday, 01-Jan-27 00:00:00 GMT', at('2027-01-01T00:00:00Z')],
    ['Monday, 01-Jan-70 00:00:00 GMT', at('2070-01-01T00:00:00Z')], // the old 1969 pivot said 1970
    ['Tuesday, 22-Dec-76 02:15:00 GMT', at('2076-12-22T02:15:00Z')], // exactly 50 years ahead
    ['Tuesday, 22-Dec-76 02:15:01 GMT', at('1976-12-22T02:15:01Z')], // one second past that
    ['Saturday, 01-Jan-77 00:00:00 GMT', at('1977-01-01T00:00:00Z')],
    ['Monday, 29-Feb-00 00:00:00 GMT', at('2000-02-29T00:00:00Z')],
    ['Monday, 30-Feb-00 00:00:00 GMT', undefined],
  ];
  for (const [input, want] of cases) assert.equal(parseHTTPDate(input, now), want, input);

  // Across a century: in 2099, "01" is 2101 and "50" is 2050.
  const late = at('2099-06-01T00:00:00Z');
  assert.equal(parseHTTPDate('Saturday, 01-Jan-01 00:00:00 GMT', late), at('2101-01-01T00:00:00Z'));
  assert.equal(parseHTTPDate('Saturday, 01-Jan-50 00:00:00 GMT', late), at('2050-01-01T00:00:00Z'));
  // 2048 is more than 50 years back, so "48" is 2148.
  assert.equal(parseHTTPDate('Saturday, 29-Feb-48 00:00:00 GMT', late), at('2148-02-29T00:00:00Z'));
  // The other two forms keep their four-digit year whatever now is.
  assert.equal(parseHTTPDate('Sun, 06 Nov 1994 08:49:37 GMT', late), at('1994-11-06T08:49:37Z'));
  assert.equal(parseHTTPDate('Sun Nov  6 08:49:37 1994', late), at('1994-11-06T08:49:37Z'));
});

test('rfc 850 around leap days and out-of-range now', () => {
  const leap = Date.parse('2028-02-29T12:00:00Z');
  assert.equal(parseHTTPDate('Tuesday, 29-Feb-78 12:00:00 GMT', leap), undefined); // 2078 has no 29 Feb
  assert.equal(parseHTTPDate('Monday, 28-Feb-78 12:00:00 GMT', leap), Date.parse('2078-02-28T12:00:00Z'));
  // Year 0 is a leap year; Date.UTC alone would read it as 1900.
  const year10 = Date.UTC(2000, 0, 1) + (10 - 2000) * 365.2425 * 86400e3;
  assert.equal(parseHTTPDate('Tuesday, 29-Feb-00 00:00:00 GMT', year10), new Date(Date.UTC(2000, 1, 29)).setUTCFullYear(0));
  // A now outside the Date range skips the date instead of throwing.
  for (const bad of [8.64e15, -8.64e15, NaN, Infinity]) {
    assert.equal(parseHTTPDate('Sunday, 06-Nov-94 08:49:37 GMT', bad), undefined, String(bad));
  }
});

test('rfc 850 dates use now in retry-after and reset headers', () => {
  const info = parse(hdr('Retry-After', 'Tuesday, 22-Dec-26 02:15:30 GMT'), now);
  assert.equal(info.retryAfterMs, 30 * S);
  assert.equal(parseReset('Wednesday, 01-Jan-70 00:00:00 GMT', now), Date.parse('2070-01-01T00:00:00Z'));
});

test('retry-after', () => {
  const cases = [
    ['seconds', hdr('Retry-After', '120'), 120 * S],
    ['zero', hdr('Retry-After', '0'), 0],
    ['fraction', hdr('Retry-After', '1.5'), 1500],
    ['http date', hdr('Retry-After', 'Tue, 22 Dec 2026 02:15:15 GMT'), 15 * S],
    ['date in past', hdr('Retry-After', 'Wed, 21 Oct 2015 07:28:00 GMT'), 0],
    ['ms wins', hdr('Retry-After', '1', 'retry-after-ms', '750'), 750],
    ['bad ms falls back', hdr('Retry-After', '3', 'retry-after-ms', 'x'), 3 * S],
    ['lowercase', { 'retry-after': '4' }, 4 * S],
    ['negative', hdr('Retry-After', '-1'), undefined],
    ['garbage', hdr('Retry-After', 'later'), undefined],
    ['empty', hdr('Retry-After', ''), undefined],
    ['huge', hdr('Retry-After', '9'.repeat(400)), Number.MAX_SAFE_INTEGER],
    ['huge ms', hdr('retry-after-ms', '9007199254740993'), Number.MAX_SAFE_INTEGER],
    ['ms exponent rejected', hdr('retry-after-ms', '1e3'), undefined],
  ];
  for (const [name, h, want] of cases) {
    const info = parse(h, now);
    assert.equal(info.retryAfterMs, want, name);
    assert.equal(info.has('retry-after'), want !== undefined, name);
  }
});

test('waitFor', () => {
  const cases = [
    ['retry-after wins', hdr('Retry-After', '5', 'x-ratelimit-remaining-requests', '0', 'x-ratelimit-reset-requests', '1m'), 5 * S],
    ['latest exhausted reset', hdr(
      'x-ratelimit-remaining-requests', '0', 'x-ratelimit-reset-requests', '10s',
      'x-ratelimit-remaining-tokens', '0', 'x-ratelimit-reset-tokens', '20s',
    ), 20 * S],
    ['only exhausted counts', hdr(
      'x-ratelimit-remaining-requests', '0', 'x-ratelimit-reset-requests', '10s',
      'x-ratelimit-remaining-tokens', '500', 'x-ratelimit-reset-tokens', '5m',
    ), 10 * S],
    ['reset in past', hdr('X-RateLimit-Remaining', '0', 'X-RateLimit-Reset', '1797900000'), 0],
    ['not exhausted', hdr('x-ratelimit-remaining-requests', '3', 'x-ratelimit-reset-requests', '10s'), undefined],
    ['exhausted, no reset', hdr('x-ratelimit-remaining-tokens-minute', '0'), undefined],
    ['reset-after', hdr('X-RateLimit-Remaining', '0', 'X-RateLimit-Reset', '1797906600', 'X-RateLimit-Reset-After', '2.5'), 2500],
    ['ietf', hdr('RateLimit', '"x";a=0;w=9'), 9 * S],
    ['none', hdr(), undefined],
  ];
  for (const [name, h, want] of cases) assert.equal(parse(h, now).waitFor(), want, name);
});

test('waitForRetry', () => {
  const cases = [
    ['retry-after wins', hdr('Retry-After', '7', 'x-ratelimit-reset-tokens', '2s'), 7 * S],
    ['exhausted wins', hdr('x-ratelimit-remaining-tokens', '0', 'x-ratelimit-reset-tokens', '9s', 'x-ratelimit-remaining-requests', '5', 'x-ratelimit-reset-requests', '1s'), 9 * S],
    ['earliest reset', hdr('x-ratelimit-remaining-tokens', '100', 'x-ratelimit-reset-tokens', '6m0s', 'x-ratelimit-remaining-requests', '5', 'x-ratelimit-reset-requests', '1s'), S],
    ['past resets ignored', hdr('anthropic-ratelimit-requests-remaining', '3', 'anthropic-ratelimit-requests-reset', '2026-12-22T02:14:00Z'), undefined],
    ['nothing', hdr('Content-Type', 'text/plain'), undefined],
  ];
  for (const [name, h, want] of cases) assert.equal(parse(h, now).waitForRetry(), want, name);
});

test('malformed IETF fields are ignored', () => {
  for (const v of ['"a";r=1,', '"a";r=1 "b";r=2', '10;w=1', '"unterminated;r=1', '(inner list);r=1', '"a";R=1', '"a";r=1234567890123456']) {
    assert.deepEqual(parse(hdr('RateLimit', v), now).limits, [], v);
  }
  assert.deepEqual(parse(hdr('RateLimit-Policy', '"";q=0', 'RateLimit', '"";a=1'), now).limits, []);
  const info = parse(hdr('RateLimit', '"a";w=1, "b";a=2'), now);
  assert.deepEqual(info.limits.map((l) => l.name), ['b']);
});

test('IETF structured field values', () => {
  const sf = (v) => {
    const it = parseSFList('a;x=' + v);
    return it === undefined ? 'malformed' : it[0].params.get('x');
  };
  // Integers: at most 15 digits.
  assert.deepEqual(sf('123456789012345'), { kind: 'i', i: 123456789012345, s: '' });
  assert.deepEqual(sf('-123456789012345'), { kind: 'i', i: -123456789012345, s: '' });
  assert.equal(sf('1234567890123456'), 'malformed');
  // Decimals: 1 to 12 integer digits, 1 to 3 fraction digits, kept as text.
  assert.deepEqual(sf('123456789012.123'), { kind: 'd', i: 0, s: '123456789012.123' });
  assert.deepEqual(sf('1.50'), { kind: 'd', i: 0, s: '1.50' });
  for (const v of ['1234567890123.1', '1.1234', '-.5', '1.', '-']) assert.equal(sf(v), 'malformed', v);
  // Booleans, explicit and bare.
  assert.deepEqual(sf('?0'), { kind: '?', i: 0, s: '' });
  assert.deepEqual(sf('?1'), { kind: '?', i: 1, s: '' });
  assert.deepEqual(parseSFList('a;x')[0].params.get('x'), { kind: '?', i: 1, s: '' });
  for (const v of ['?', '?2', '?1x']) assert.equal(sf(v), 'malformed', v);
  // Strings: only \" and \\ escapes, printable ASCII only.
  assert.deepEqual(sf('"a\\"b\\\\c"'), { kind: 's', i: 0, s: 'a"b\\c' });
  for (const v of ['"a\\x"', '"caf\u00e9"', '"tab\there"']) assert.equal(sf(v), 'malformed', v);
  // No whitespace between an item and its parameters.
  assert.equal(parseSFList('"a"  ;q=5'), undefined);
  assert.deepEqual(parseSFList('   '), []);
});

test('IETF policy names and parameter types', () => {
  const names = (v) => parse(hdr('RateLimit-Policy', v), now).limits.map((l) => [l.name, l.max, l.windowMs]);
  assert.deepEqual(names('"a\\"b";q=5'), [['a"b', 5, undefined]]);
  assert.deepEqual(names('*tok;q=3'), [['*tok', 3, undefined]]);
  // q and w must be Integers: a decimal drops that limit or that window.
  assert.deepEqual(names('"a";q=10.5, "b";q=2'), [['b', 2, undefined]]);
  assert.deepEqual(names('"a";q=5;w=60.0'), [['a', 5, undefined]]);
  // Unknown parameters of any type are skipped.
  assert.deepEqual(names('"a";q=5;flag;x=?0;y=:cmVx:;w=60'), [['a', 5, 60 * S]]);
  // A malformed member makes the whole field malformed, as RFC 9651 says.
  assert.deepEqual(names('"a";q=5, "b";q=1.2345'), []);
  assert.deepEqual(names('"a";q=5;pk=:not base64!:'), []);
  // A malformed policy does not take the RateLimit field down with it.
  const info = parse(hdr('RateLimit-Policy', '"a";q=1.2345', 'RateLimit', '"a";r=3;t=10'), now);
  assert.deepEqual(info.limits.map((l) => [l.name, l.max, l.remaining, l.reset]), [['a', undefined, 3, after(10 * S)]]);
});

test('IETF multiple field lines', () => {
  assert.equal(parse(hdr('RateLimit', '"a";a=1', 'RateLimit', '"b";a=2'), now).limits.length, 2);
  // fetch Headers joins repeated fields with ", ", which is the same list.
  const h = new Headers();
  h.append('RateLimit', '"a";a=1');
  h.append('RateLimit', '"b";a=2');
  assert.equal(parse(h, now).limits.length, 2);
});

test('IETF concurrent requests', () => {
  const info = parse(hdr('RateLimit-Policy', '"conc";q=10;qu="concurrent-requests"', 'RateLimit', '"conc";a=0'), now);
  assert.equal(info.limits.length, 1);
  assert.equal(info.limits[0].kind, 'concurrent_requests');
  assert.equal(info.limits[0].max, 10);
  assert.equal(info.find('requests'), undefined);
});

test('counts', () => {
  const cases = { '5': 5, ' 7 ': 7, '100.0': 100, '1.5': undefined, '-3': undefined, abc: undefined, '': undefined, '9007199254740993': undefined, '1e2': 100 };
  for (const [inp, want] of Object.entries(cases)) assert.equal(parseCount(inp), want, inp);
});

test('kinds', () => {
  const cases = {
    requests: 'requests',
    'req-minute': 'requests',
    tokens: 'tokens',
    tokens_usage_based: 'tokens',
    'project-tokens': 'tokens',
    'input-tokens': 'input_tokens',
    'priority-output-tokens': 'output_tokens',
    'fast-input-tokens': 'input_tokens',
    'content-bytes': 'content_bytes',
    images: 'images',
    'concurrent-requests': 'concurrent_requests',
  };
  for (const [inp, want] of Object.entries(cases)) assert.equal(kindOf(inp), want, inp);
});

test('find', () => {
  const info = parse(hdr('x-ratelimit-remaining-tokens', '9', 'x-ratelimit-remaining-requests', '1'), now);
  assert.equal(info.find('tokens')?.remaining, 9);
  assert.equal(info.find('input_tokens'), undefined);
});

test('empty values are skipped', () => {
  const info = parse(hdr('x-ratelimit-remaining-requests', '', 'x-ratelimit-remaining-requests', '4'), now);
  assert.equal(info.limits.length, 1);
  assert.equal(info.limits[0].remaining, 4);
  assert.deepEqual(parse(hdr('x-ratelimit-remaining-requests', 'n/a'), now).limits, []);
});

test('duplicate spellings resolve the same way every time', () => {
  for (const keys of [['retry-after', 'Retry-After', 'RETRY-AFTER'], ['RETRY-AFTER', 'retry-after', 'Retry-After']]) {
    const vals = { 'retry-after': '9', 'Retry-After': '1', 'RETRY-AFTER': '5' };
    const obj = Object.fromEntries(keys.map((k) => [k, vals[k]]));
    assert.equal(parse(obj, now).retryAfterMs, 5 * S); // first in sorted order
  }
});

test('SCHEMES is frozen', () => {
  assert.ok(Object.isFrozen(SCHEMES));
  assert.equal(SCHEMES.length, 11);
});

test('resets a Date cannot hold are dropped, never Invalid Date', () => {
  const cases = [
    hdr('RateLimit', '"x";r=0;t=9000000000000'),
    hdr('X-RateLimit-Remaining', '0', 'X-RateLimit-Reset-After', '99999999999999'),
    hdr('x-ratelimit-remaining-tokens', '0', 'x-ratelimit-reset-tokens', '9999999999h'),
    hdr('anthropic-ratelimit-tokens-remaining', '0', 'anthropic-ratelimit-tokens-reset', '999999999999999s'),
    hdr('RateLimit-Remaining', '0', 'RateLimit-Reset', '99999999999999h'),
  ];
  for (const h of cases) {
    const info = parse(h, now);
    assert.equal(info.limits.length, 1, JSON.stringify(h));
    assert.equal(info.limits[0].reset, undefined, JSON.stringify(h));
    assert.equal(info.waitFor(), undefined, JSON.stringify(h));
    assert.equal(info.waitForRetry(), undefined, JSON.stringify(h));
  }
});

test('result arrays are frozen', () => {
  const info = parse(hdr('Retry-After', '1', 'x-ratelimit-remaining-tokens', '1'), now);
  assert.ok(Object.isFrozen(info.limits));
  assert.ok(Object.isFrozen(info.sources));
});

test('joined values', () => {
  // fetch Headers and some proxies join repeated lines with ", ".
  const date = 'Tue, 22 Dec 2026 02:15:30 GMT';
  for (const [h, want] of [
    [hdr('Retry-After', '5, 5'), 5 * S],
    [hdr('retry-after', ' , 7, 9'), 7 * S],
    [hdr('retry-after-ms', '250, 250'), 250],
    [hdr('Retry-After', date), 30 * S],
    [hdr('Retry-After', `${date}, ${date}`), 30 * S],
    [hdr('Retry-After', `${date}, 5`), 30 * S],
    [hdr('Retry-After', 'Tuesday, 22-Dec-26 02:15:40 GMT, Tuesday, 22-Dec-26 02:15:40 GMT'), 40 * S],
    [hdr('Retry-After', 'Tue Dec 22 02:15:50 2026, Tue Dec 22 02:15:50 2026'), 50 * S],
  ]) {
    assert.equal(parse(h, now).retryAfterMs, want, JSON.stringify(h));
  }
  const twice = new Headers();
  twice.append('Retry-After', '5');
  twice.append('Retry-After', '5');
  assert.equal(parse(twice, now).retryAfterMs, 5 * S);

  const gh = new Headers();
  for (const [k, v] of [
    ['X-RateLimit-Limit', '60'],
    ['X-RateLimit-Remaining', '0'],
    ['X-RateLimit-Reset', '1797905760'],
    ['X-RateLimit-Resource', 'core'],
  ]) {
    gh.append(k, v);
    gh.append(k, v);
  }
  assert.deepEqual(parse(gh, now).limits, [lim('core', 'requests', 'x-ratelimit', 60, 0, after(MIN))]);
  const reset = new Headers({ 'X-RateLimit-Remaining': '0' });
  reset.append('X-RateLimit-Reset', 'Tue, 22 Dec 2026 02:16:00 GMT');
  reset.append('X-RateLimit-Reset', 'Tue, 22 Dec 2026 02:16:00 GMT');
  assert.deepEqual(parse(reset, now).limits, [lim('default', 'requests', 'x-ratelimit', undefined, 0, after(MIN))]);
  const oa = parse(hdr('x-ratelimit-remaining-tokens', '10, 10', 'x-ratelimit-reset-tokens', '6m0s, 6m0s'), now);
  assert.deepEqual(oa.limits.map((l) => l.remaining), [10]);
  assert.deepEqual(oa.limits.map((l) => l.reset), [after(6 * MIN)]);
  const an = parse(
    hdr(
      'anthropic-ratelimit-requests-remaining', '3, 3',
      'anthropic-ratelimit-requests-reset', '2026-12-22T02:16:00Z, 2026-12-22T02:16:00Z',
    ),
    now,
  );
  assert.deepEqual(an.limits.map((l) => l.remaining), [3]);
  assert.deepEqual(an.limits.map((l) => l.reset), [after(MIN)]);

  // Lists are read whole.
  const ietf = parse(hdr('RateLimit', '"a";r=1;t=5, "b";r=2', 'RateLimit-Policy', '"a";q=10, "b";q=20'), now);
  assert.deepEqual(ietf.limits.map((l) => l.name), ['a', 'b']);
  assert.deepEqual(ietf.limits.map((l) => l.max), [10, 20]);
  const legacy = parse(hdr('RateLimit-Limit', '100, 100;w=60', 'RateLimit-Remaining', '40, 40'), now);
  assert.deepEqual(legacy.limits.map((l) => l.windowMs), [MIN]);
  assert.deepEqual(legacy.limits.map((l) => l.remaining), [40]);
});

test('splitJoined', () => {
  assert.deepEqual(splitJoined('retry-after', '5'), ['5']);
  assert.deepEqual(splitJoined('retry-after', '5, 6'), ['5', ' 6']);
  assert.deepEqual(splitJoined('retry-after', '5, Wed'), ['5', ' Wed']);
  assert.deepEqual(splitJoined('retry-after', 'Wed'), ['Wed']);
  assert.deepEqual(splitJoined('retry-after', 'Wed,'), ['Wed,']);
  assert.deepEqual(splitJoined('ratelimit-limit', '1, 1;w=1'), ['1, 1;w=1']);
  assert.deepEqual(splitJoined('ratelimit-policy', 'a, b'), ['a, b']);
  assert.deepEqual(splitJoined('link', '<a>, <b>'), ['<a>, <b>']);
});
