require('dotenv').config();
const express = require('express');
const path = require('node:path');
const app = require('./app');
const port = Number(process.env.PORT) || 3000;
const projectRoot = path.join(__dirname, '..', '..');

// Local development serves both the dashboard and the API from one process.
// Only public frontend files are served; .env, server code and data files stay private.
const publicFiles = ['index.html', 'app.js', 'styles.css', 'favicon.svg', 'logo.svg', 'logo-mark.svg', 'og-image.svg', 'manifest.webmanifest'];
for (const file of publicFiles) app.get(`/${file}`, (_req, res) => res.sendFile(path.join(projectRoot, file)));
app.get('/', (_req, res) => res.sendFile(path.join(projectRoot, 'index.html')));

if (require.main === module) {
  app.listen(port, () => console.log(`NEXUS server running at http://localhost:${port}`));
}

module.exports = app;
