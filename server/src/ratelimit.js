'use strict';

// Small in-memory fixed-window rate limiter with no extra dependencies.
// On Vercel each warm serverless instance keeps its own counters, so this blunts brute force
// and runaway AI spend but is not a global quota. For hard guarantees put a shared store
// (for example Upstash Redis) or Vercel's firewall rate limiting in front of /api.
const buckets = new Map();
let lastSweep = Date.now();

function sweep(now) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) if (bucket.reset <= now) buckets.delete(key);
}

function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

// options: { name, windowMs, max, key(req) -> string, message }
function rateLimit({ name, windowMs, max, key = clientIp, message = 'Too many requests. Please slow down and try again shortly.' }) {
  return function limiter(req, res, next) {
    const now = Date.now();
    sweep(now);
    const id = `${name}:${key(req)}`;
    let bucket = buckets.get(id);
    if (!bucket || bucket.reset <= now) { bucket = { count: 0, reset: now + windowMs }; buckets.set(id, bucket); }
    bucket.count += 1;
    const remaining = Math.max(0, max - bucket.count);
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(Math.ceil((bucket.reset - now) / 1000)));
    if (bucket.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((bucket.reset - now) / 1000)));
      return res.status(429).json({ error: message });
    }
    return next();
  };
}

function resetRateLimits() { buckets.clear(); }

module.exports = { rateLimit, clientIp, resetRateLimits };
