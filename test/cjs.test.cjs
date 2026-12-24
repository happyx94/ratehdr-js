const { test } = require('node:test');
const assert = require('node:assert/strict');
const ratehdr = require('ratehdr');
const esm = import('ratehdr');

test('require and import resolve to working builds', async () => {
  const info = ratehdr.parse({ 'Retry-After': '3' }, 0);
  assert.equal(info.retryAfterMs, 3000);
  assert.equal(typeof ratehdr.withRetry, 'function');
  const m = await esm;
  assert.equal(m.parse({ 'retry-after': '3' }, 0).retryAfterMs, 3000);
  assert.deepEqual(Object.keys(m).sort(), Object.keys(ratehdr).filter((k) => k !== 'default').sort());
});
