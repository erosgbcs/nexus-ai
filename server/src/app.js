require('dotenv').config();
const crypto = require('node:crypto');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const apiRoutes = require('./routes');
const { rateLimit } = require('./ratelimit');

const app = express();
// Vercel (and most hosts) sit behind one proxy hop; this makes req.ip the real client address.
app.set('trust proxy', 1);
app.disable('x-powered-by');

const allowedOrigins = (process.env.CORS_ORIGINS || '')
  .split(',').map(value => value.trim().replace(/\/$/, '')).filter(Boolean);

// Content security policy for responses served by this process (local dev server and API).
// The same policy is applied to the static pages on Vercel through vercel.json "headers".
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://unpkg.com'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"]
    }
  }
}));

// CORS: with no CORS_ORIGINS configured only same-origin browser requests are accepted.
// Requests without an Origin header (same-origin GETs, curl, server-to-server) are not browser cross-origin calls.
app.use(cors((req, callback) => {
  const origin = req.headers.origin;
  if (!origin) return callback(null, { origin: false });
  const sameOrigin = origin === `${req.protocol}://${req.get('host')}`;
  if (sameOrigin || allowedOrigins.includes(origin)) return callback(null, { origin: true });
  return callback(Object.assign(new Error('Origin is not allowed by CORS.'), { status: 403 }));
}));

// Structured request log (one JSON line per request) so Vercel/host logs are searchable.
app.use((req, res, next) => {
  const started = process.hrtime.bigint();
  req.id = req.headers['x-vercel-id'] || crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);
  res.on('finish', () => {
    if (!req.originalUrl.startsWith('/api')) return;
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    console.log(JSON.stringify({ t: new Date().toISOString(), level: 'info', msg: 'request', id: req.id, method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode, ms: Math.round(ms), ip: req.ip, user: req.user?.id }));
  });
  next();
});

app.use(express.json({ limit: '1mb' }));
// Global ceiling for the whole API. Stricter limits for login and AI calls live in routes.js.
app.use('/api', rateLimit({ name: 'api', windowMs: 60_000, max: 240 }));
app.use('/api', apiRoutes);

app.use((error, req, res, _next) => {
  const status = error.status || (error.message?.startsWith('DATABASE_URL is required') ? 503 : (error.type === 'entity.too.large' ? 413 : 500));
  if (status >= 500) console.error(JSON.stringify({ t: new Date().toISOString(), level: 'error', msg: error.message, id: req.id, path: req.originalUrl?.split('?')[0], stack: process.env.NODE_ENV === 'production' ? undefined : error.stack }));
  res.status(status).json({ error: status === 500 ? 'Internal server error.' : error.message });
});

module.exports = app;
