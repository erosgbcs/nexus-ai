// Vercel serverless catch-all for /api/* routes.
// The Express app is exported directly; Vercel manages the request lifecycle.
module.exports = require('../server/src/app');
