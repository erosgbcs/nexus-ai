// Single Vercel serverless entry for every /api/* request (see rewrites in vercel.json).
// Express sees the original URL, so nested routes like /api/tasks/5 are matched normally.
module.exports = require('../server/src/app');
