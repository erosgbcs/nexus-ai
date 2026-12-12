require('dotenv').config();
const express = require('express');
const path = require('node:path');
const app = require('./app');
const port = Number(process.env.PORT) || 3000;
const projectRoot = path.join(__dirname, '..', '..');

// Local development serves both the dashboard and the API from one process.
// Only public frontend files are served; .env, server code and data files stay private.
const publicFiles = ['index.html', 'privacy.html', 'terms.html', 'legal.css', 'app.js', 'office.js', 'styles.css', 'sw.js', 'favicon.svg', 'logo.svg', 'logo-mark.svg', 'logo-mark.png', 'og-image.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'manifest.webmanifest', ...['dev', 'bun', 'phones', 'glasses'].map(n => `sprites/office-${n}.png`)];
for (const file of publicFiles) app.get(`/${file}`, (_req, res) => res.sendFile(path.join(projectRoot, file)));
app.get('/', (_req, res) => res.sendFile(path.join(projectRoot, 'index.html')));

if (require.main === module) {
  app.listen(port, () => console.log(`NEXUS server running at http://localhost:${port}`));
}

module.exports = app;
