require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const apiRoutes = require('./routes');

const app = express();
const allowedOrigins = (process.env.CORS_ORIGINS || '')
  .split(',').map(value => value.trim()).filter(Boolean);

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin(origin, callback) {
  // Same-origin Vercel requests normally omit Origin. Explicitly configured
  // origins are allowed for local development or a split frontend/backend.
  if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) return callback(null, true);
  return callback(new Error('Origin is not allowed by CORS.'));
} }));
app.use(express.json({ limit: '1mb' }));
app.use('/api', apiRoutes);

app.use((error, _req, res, _next) => {
  if (!error.status) console.error(error);
  const status = error.status || (error.message?.startsWith('DATABASE_URL is required') ? 503 : 500);
  res.status(status).json({ error: status === 500 ? 'Internal server error.' : error.message });
});

module.exports = app;
