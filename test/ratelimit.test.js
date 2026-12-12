'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { rateLimit, resetRateLimits } = require('../server/src/ratelimit');

function call(limiter, req = { ip: '1.2.3.4' }) {
  const out = { headers: {}, status: 200, body: null, nexted: false };
  const res = { setHeader: (k, v) => { out.headers[k] = v; }, status(code) { out.status = code; return this; }, json(body) { out.body = body; return this; } };
  limiter(req, res, () => { out.nexted = true; });
  return out;
}

test('allows up to max then answers 429 with Retry-After', () => {
  resetRateLimits();
  const limiter = rateLimit({ name: 't1', windowMs: 60_000, max: 3 });
  for (let i = 0; i < 3; i++) assert.equal(call(limiter).nexted, true);
  const blocked = call(limiter);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.nexted, false);
  assert.ok(Number(blocked.headers['Retry-After']) > 0);
});

test('buckets are per key', () => {
  resetRateLimits();
  const limiter = rateLimit({ name: 't2', windowMs: 60_000, max: 1 });
  assert.equal(call(limiter, { ip: 'a' }).nexted, true);
  assert.equal(call(limiter, { ip: 'b' }).nexted, true);
  assert.equal(call(limiter, { ip: 'a' }).status, 429);
});
