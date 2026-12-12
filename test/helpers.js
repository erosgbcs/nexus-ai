'use strict';
// Shared test helpers: a temporary JSON database and an in-memory stand-in for Neon/Postgres.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

function tempDbFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-test-'));
  const file = path.join(dir, 'db.json');
  fs.copyFileSync(path.join(__dirname, '..', 'server', 'data', 'db.json'), file);
  return file;
}

// Fake `neon()` client that understands only the statements store.js issues.
function makeFakeNeon() {
  const table = { row: null, version: 0, updates: 0, conflicts: 0, artifacts: [] };
  const neon = () => async (strings, ...values) => {
    const sql = strings.join('?').replace(/\s+/g, ' ').trim();
    if (/^CREATE TABLE|^ALTER TABLE/.test(sql)) return [];
    if (/^INSERT INTO nexus_store \(id, data\) VALUES/.test(sql)) { if (!table.row) table.row = JSON.parse(values[0]); return []; }
    if (/^INSERT INTO nexus_store \(id, data, version/.test(sql)) { table.row = JSON.parse(values[0]); table.version += 1; return []; }
    if (/^SELECT data->'users'/.test(sql)) return table.row ? [{ users: table.row.users || [] }] : [];
    if (/^INSERT INTO nexus_artifacts/.test(sql)) { const [id, name, mime_type, size, description, created_by, content, created_at] = values; table.artifacts.unshift({ id, name, mime_type, size, description, created_by, content, created_at }); return []; }
    if (/^DELETE FROM nexus_artifacts/.test(sql)) { table.artifacts = table.artifacts.slice(0, values[0]); return []; }
    if (/^SELECT id, name, mime_type, size, description, created_by, created_at FROM nexus_artifacts/.test(sql)) return table.artifacts.slice(0, values[0]).map(({ content, ...meta }) => meta);
    if (/^SELECT id, name, mime_type, size, description, created_by, created_at, content FROM nexus_artifacts/.test(sql)) return table.artifacts.filter(a => a.id === values[0]);
    if (/^SELECT 1/.test(sql)) return [{ '?column?': 1 }];
    if (/^SELECT data, version/.test(sql)) return table.row ? [{ data: JSON.parse(JSON.stringify(table.row)), version: table.version }] : [];
    if (/^UPDATE nexus_store SET data/.test(sql)) {
      const [json, expected] = values;
      if (table.version !== expected) { table.conflicts += 1; return []; }
      table.row = JSON.parse(json); table.version += 1; table.updates += 1;
      return [{ version: table.version }];
    }
    throw new Error(`Unexpected SQL in test: ${sql}`);
  };
  return { table, neon };
}

// store.js requires the Postgres client lazily (at first query), so the stand-in stays installed
// for the whole test run and always answers with the most recently loaded fake database.
let activeFake = null;
const originalLoad = Module._load;
Module._load = function patched(request, ...rest) {
  if (request === '@neondatabase/serverless') return { neon: (...args) => activeFake.neon(...args) };
  return originalLoad.call(this, request, ...rest);
};

// Load a fresh copy of store.js (a new "serverless instance"). Pass `fake` to use the in-memory
// Postgres stand-in, or `dbFile` to use the JSON file store.
function loadStore({ fake, dbFile } = {}) {
  const storePath = require.resolve('../server/src/store');
  delete require.cache[storePath];
  if (dbFile) process.env.NEXUS_DB_PATH = dbFile;
  if (fake) { activeFake = fake; process.env.DATABASE_URL = 'postgres://fake'; } else delete process.env.DATABASE_URL;
  return require(storePath);
}

module.exports = { tempDbFile, makeFakeNeon, loadStore };
