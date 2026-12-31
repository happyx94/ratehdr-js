import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withRetry } from '../dist/esm/index.js';

// A fake fetch that answers from a list and records what it was sent.
function fake(...responses) {
  const calls = [];
  const fn = async (input, init) => {
    let body;
    if (input instanceof Request) body = input.body === null ? null : await input.text();
    else if (typeof init?.body === 'string') body = init.body;
    calls.push({ input, init, body });
    const r = responses[Math.min(calls.length - 1, responses.length - 1)];
    return typeof r === 'function' ? r() : r.clone();
  };
  fn.calls = calls;
  return fn;
}

const res = (status, headers = {}) => new Response(status === 204 ? null : 'x', { status, headers });

test('retries a 429 after retry-after-ms and returns the success', async () => {
  const f = fake(res(429, { 'retry-after-ms': '20' }), res(200));
  const waits = [];
  const fetch = withRetry(f, { onWait: (e) => waits.push(e) });
  const t0 = Date.now();
  const r = await fetch('https://example.test/a');
  assert.equal(r.status, 200);
  assert.equal(f.calls.length, 2);
  assert.ok(Date.now() - t0 >= 19);
  assert.equal(waits.length, 1);
  assert.equal(waits[0].retry, 1);
  assert.equal(waits[0].response.status, 429);
  assert.ok(waits[0].waitMs >= 20 && waits[0].waitMs <= 22, String(waits[0].waitMs));
});

test('gives up after maxRetries and returns the last response', async () => {
  const f = fake(res(503, { 'retry-after-ms': '1' }));
  const r = await withRetry(f, { maxRetries: 3 })('https://example.test/');
  assert.equal(r.status, 503);
  assert.equal(f.calls.length, 4);
});

test('maxRetries 0 disables retries', async () => {
  const f = fake(res(429, { 'retry-after-ms': '1' }));
  const r = await withRetry(f, { maxRetries: 0 })('https://example.test/');
  assert.equal(r.status, 429);
  assert.equal(f.calls.length, 1);
});

test('does not retry other statuses', async () => {
  for (const s of [200, 204, 400, 403, 500]) {
    const f = fake(res(s, { 'retry-after': '0' }));
    assert.equal((await withRetry(f)('https://example.test/')).status, s);
    assert.equal(f.calls.length, 1);
  }
});

test('retryOn can widen the statuses', async () => {
  const f = fake(res(403, { 'x-ratelimit-remaining': '0', 'retry-after-ms': '1' }), res(200));
  const retryOn = (r) => r.status === 429 || (r.status === 403 && r.headers.get('x-ratelimit-remaining') === '0');
  assert.equal((await withRetry(f, { retryOn })('https://example.test/')).status, 200);
  assert.equal(f.calls.length, 2);
});

test('returns the response when the server asks for longer than maxWaitMs', async () => {
  const f = fake(res(429, { 'retry-after': '120' }), res(200));
  const t0 = Date.now();
  const r = await withRetry(f, { maxWaitMs: 1000 })('https://example.test/');
  assert.equal(r.status, 429);
  assert.equal(f.calls.length, 1);
  assert.ok(Date.now() - t0 < 500);
  assert.equal(await r.text(), 'x'); // body left unread for the caller
});

test('an empty bucket longer than maxWaitMs is also returned', async () => {
  const f = fake(res(429, { 'x-ratelimit-remaining-requests': '0', 'x-ratelimit-reset-requests': '10m' }), res(200));
  assert.equal((await withRetry(f, { maxWaitMs: 50 })('https://example.test/')).status, 429);
  assert.equal(f.calls.length, 1);
});

test('a guessed wait (earliest reset) is capped at maxWaitMs instead', async () => {
  const f = fake(res(429, { 'x-ratelimit-remaining-tokens': '100', 'x-ratelimit-reset-tokens': '10m' }), res(200));
  const waits = [];
  const r = await withRetry(f, { maxWaitMs: 30, onWait: (e) => waits.push(e.waitMs) })('https://example.test/');
  assert.equal(r.status, 200);
  assert.deepEqual(waits, [30]);
});

test('no header backs off, capped by maxWaitMs', async () => {
  const f = fake(res(429), res(429, { 'retry-after': '0' }), res(200));
  const waits = [];
  const r = await withRetry(f, { maxWaitMs: 15, onWait: (e) => waits.push(e.waitMs) })('https://example.test/');
  assert.equal(r.status, 200);
  assert.deepEqual(waits, [15, 15]);
});

test('backoff without a cap stays in range', async () => {
  const f = fake(res(429), res(200));
  const waits = [];
  const fetch = withRetry(f, { onWait: (e) => waits.push(e.waitMs) });
  await fetch('https://example.test/');
  assert.ok(waits[0] >= 250 && waits[0] <= 500, String(waits[0]));
});

test('replays string bodies', async () => {
  const f = fake(res(429, { 'retry-after-ms': '1' }), res(200));
  await withRetry(f)('https://example.test/', { method: 'POST', body: '{"a":1}' });
  assert.deepEqual(f.calls.map((c) => c.body), ['{"a":1}', '{"a":1}']);
});

test('replays Request bodies by cloning', async () => {
  const f = fake(res(429, { 'retry-after-ms': '1' }), res(200));
  const req = new Request('https://example.test/', { method: 'POST', body: 'hello' });
  const r = await withRetry(f)(req);
  assert.equal(r.status, 200);
  assert.deepEqual(f.calls.map((c) => c.body), ['hello', 'hello']);
  assert.notEqual(f.calls[0].input, req);
});

test('passes a bodyless Request through unchanged', async () => {
  const f = fake(res(200));
  const req = new Request('https://example.test/');
  await withRetry(f)(req);
  assert.equal(f.calls[0].input, req);
});

test('does not retry a stream body', async () => {
  const f = fake(res(429, { 'retry-after-ms': '1' }), res(200));
  const body = new ReadableStream({ start: (c) => { c.enqueue(new TextEncoder().encode('x')); c.close(); } });
  const r = await withRetry(f)('https://example.test/', { method: 'POST', body, duplex: 'half' });
  assert.equal(r.status, 429);
  assert.equal(f.calls.length, 1);
});

test('does not retry an async iterable body', async () => {
  const f = fake(res(429, { 'retry-after-ms': '1' }), res(200));
  async function* body() {
    yield new TextEncoder().encode('x');
  }
  const r = await withRetry(f)('https://example.test/', { method: 'POST', body: body(), duplex: 'half' });
  assert.equal(r.status, 429);
  assert.equal(f.calls.length, 1);
});

test('a signal aborted before the wait starts rejects without sleeping', async () => {
  const f = fake(res(429, { 'retry-after': '30' }), res(200));
  const ac = new AbortController();
  const t0 = Date.now();
  const p = withRetry(f, { onWait: () => ac.abort(new Error('gone')) })('https://example.test/', { signal: ac.signal });
  await assert.rejects(p, /gone/);
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(f.calls.length, 1);
});

test('abort during the wait rejects with the signal reason', async () => {
  const f = fake(res(429, { 'retry-after': '30' }), res(200));
  const ac = new AbortController();
  const p = withRetry(f)('https://example.test/', { signal: ac.signal });
  setTimeout(() => ac.abort(new Error('stop')), 20);
  await assert.rejects(p, /stop/);
  assert.equal(f.calls.length, 1);
});

test('signal on a Request object is honored', async () => {
  const f = fake(res(429, { 'retry-after': '30' }), res(200));
  const ac = new AbortController();
  const p = withRetry(f)(new Request('https://example.test/', { signal: ac.signal }));
  setTimeout(() => ac.abort(), 20);
  await assert.rejects(p, (e) => e.name === 'AbortError');
});

test('network errors pass through', async () => {
  const boom = new TypeError('fetch failed');
  const f = async () => { throw boom; };
  await assert.rejects(withRetry(f)('https://example.test/'), (e) => e === boom);
});

test('the discarded 429 body is cancelled', async () => {
  let cancelled = false;
  const body = new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(10)), cancel: () => { cancelled = true; } });
  const f = fake(() => new Response(body, { status: 429, headers: { 'retry-after-ms': '1' } }), res(200));
  await withRetry(f)('https://example.test/');
  assert.ok(cancelled);
});

test('uses globalThis.fetch at call time when no fetch is given', async () => {
  const orig = globalThis.fetch;
  const f = fake(res(200));
  const fetch = withRetry();
  globalThis.fetch = f;
  try {
    assert.equal((await fetch('https://example.test/')).status, 200);
    assert.equal(f.calls.length, 1);
  } finally {
    globalThis.fetch = orig;
  }
});

test('maxRetries NaN falls back to the default', async () => {
  const f = fake(res(429, { 'retry-after-ms': '1' }));
  await withRetry(f, { maxRetries: NaN })('https://example.test/');
  assert.equal(f.calls.length, 3);
});

test('a throwing onWait still frees the body and propagates', async () => {
  let cancelled = false;
  const body = new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(1)), cancel: () => { cancelled = true; } });
  const f = fake(() => new Response(body, { status: 429, headers: { 'retry-after-ms': '1' } }));
  const onWait = () => { throw new Error('hook'); };
  await assert.rejects(withRetry(f, { onWait })('https://example.test/'), /hook/);
  assert.ok(cancelled);
});

test('a Request-like object from another implementation is cloned', async () => {
  const real = new Request('https://example.test/', { method: 'POST', body: 'hi' });
  const foreign = { url: real.url, method: real.method, body: real.body, clone: () => real.clone(), signal: real.signal };
  const seen = [];
  const f = async (input) => { seen.push(input); return seen.length === 1 ? res(429, { 'retry-after-ms': '1' }) : res(200); };
  assert.equal((await withRetry(f)(foreign)).status, 200);
  assert.equal(seen.length, 2);
  assert.ok(seen.every((x) => x !== foreign));
});

test('an X daily cap spent for hours is returned, not slept on', async () => {
  const sec = (ms) => String(Math.floor((Date.now() + ms) / 1000));
  const f = fake(
    res(429, {
      'x-rate-limit-limit': '100',
      'x-rate-limit-remaining': '99',
      'x-rate-limit-reset': sec(15 * 60 * 1000),
      'x-user-limit-24hour-limit': '100',
      'x-user-limit-24hour-remaining': '0',
      'x-user-limit-24hour-reset': sec(5 * 3600 * 1000),
    }),
    res(200),
  );
  const waits = [];
  const r = await withRetry(f, { maxWaitMs: 30_000, onWait: (e) => waits.push(e) })('https://example.test/');
  assert.equal(r.status, 429);
  assert.equal(f.calls.length, 1);
  assert.equal(waits.length, 0);
});
