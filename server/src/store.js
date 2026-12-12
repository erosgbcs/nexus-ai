const fs = require('node:fs/promises');
const path = require('node:path');

// NEXUS_DB_PATH lets tests (or a second environment) use a different JSON file.
const DB_PATH = process.env.NEXUS_DB_PATH || path.join(__dirname, '..', 'data', 'db.json');
const COLLECTIONS = ['employees', 'tasks', 'approvals', 'projects', 'activity', 'chat', 'users', 'artifacts', 'agentRuns', 'audit'];
let writeQueue = Promise.resolve();
let neonClient;
let neonInit;

function getSeed() {
  return JSON.parse(JSON.stringify(require('../data/db.json')));
}

// Make sure older stored data (created before projects/workflow/settings existed) still works.
function normalize(data) {
  const seed = getSeed();
  const db = data && typeof data === 'object' ? data : {};
  for (const key of COLLECTIONS) if (!Array.isArray(db[key])) db[key] = seed[key] || [];
  // Authentication and provider credentials were added after the original JSON seed.
  // Always initialize these collections so first admin login cannot fail on older databases.
  if (!Array.isArray(db.users)) db.users = [];
  if (!db.aiKeys || typeof db.aiKeys !== 'object' || Array.isArray(db.aiKeys)) db.aiKeys = {};
  if (!db.workflow || !Array.isArray(db.workflow.nodes)) db.workflow = seed.workflow;
  if (!db.settings || typeof db.settings !== 'object') db.settings = seed.settings;
  if (!db.aiKeys || typeof db.aiKeys !== 'object') db.aiKeys = {};
  if (!Array.isArray(db.artifacts)) db.artifacts = [];
  if (!Array.isArray(db.agentRuns)) db.agentRuns = [];
  if (!Array.isArray(db.audit)) db.audit = [];
  // In-progress source-code builds, keyed by task id. Kept out of the task records so file contents are never sent to the browser.
  if (!db.builds || typeof db.builds !== 'object' || Array.isArray(db.builds)) db.builds = {};
  // Backfill stable foreign-key-like references for records created by older versions.
  for (const task of db.tasks) {
    const employee = db.employees.find(e => e.id === task.assigneeId || e.name === task.assignee);
    const project = db.projects.find(p => p.id === task.projectId || p.name === task.project);
    task.assigneeId = employee ? employee.id : null;
    task.projectId = project ? project.id : null;
    task.result = typeof task.result === 'string' ? task.result : '';
    task.executionStatus = task.executionStatus || (task.status === 'completed' && task.result ? 'completed' : 'idle');
  }
  return db;
}

async function getNeon() {
  if (!process.env.DATABASE_URL) {
    if (process.env.VERCEL) {
      throw new Error('DATABASE_URL is required on Vercel. Add a Neon PostgreSQL connection string in Project Settings > Environment Variables.');
    }
    return null;
  }
  if (!neonClient) {
    const { neon } = require('@neondatabase/serverless');
    neonClient = neon(process.env.DATABASE_URL);
  }
  if (!neonInit) {
    neonInit = (async () => {
      await neonClient`CREATE TABLE IF NOT EXISTS nexus_store (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
      // Migration: a version counter lets concurrent serverless instances detect conflicting writes.
      await neonClient`ALTER TABLE nexus_store ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 0`;
      // Generated files live in their own table so they are never loaded or rewritten with the workspace document.
      await neonClient`CREATE TABLE IF NOT EXISTS nexus_artifacts (id TEXT PRIMARY KEY, name TEXT NOT NULL, mime_type TEXT NOT NULL, size INTEGER NOT NULL, description TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL DEFAULT '', content TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
      const seed = JSON.stringify(getSeed());
      await neonClient`INSERT INTO nexus_store (id, data) VALUES ('main', ${seed}::jsonb) ON CONFLICT (id) DO NOTHING`;
    })().catch(error => { neonInit = undefined; throw error; });
  }
  await neonInit;
  return neonClient;
}

async function readNeonRow(sql) {
  const rows = await sql`SELECT data, version FROM nexus_store WHERE id = 'main' LIMIT 1`;
  return { data: rows[0]?.data, version: Number(rows[0]?.version) || 0 };
}

async function readStore() {
  const sql = await getNeon();
  if (sql) return normalize((await readNeonRow(sql)).data);
  try {
    return normalize(JSON.parse(await fs.readFile(DB_PATH, 'utf8')));
  } catch (error) {
    if (error.code === 'ENOENT') return normalize(null);
    throw error;
  }
}

// Cheap lookup used on every authenticated request: on Postgres only the users array is fetched,
// not the whole workspace document.
async function findUser(id) {
  const sql = await getNeon();
  if (sql) {
    const rows = await sql`SELECT data->'users' AS users FROM nexus_store WHERE id = 'main' LIMIT 1`;
    const users = Array.isArray(rows[0]?.users) ? rows[0].users : [];
    return users.find(user => user.id === id) || null;
  }
  return (await readStore()).users.find(user => user.id === id) || null;
}

const ARTIFACT_LIMIT = 20;
const artifactMeta = row => ({ id: row.id, name: row.name, mimeType: row.mime_type ?? row.mimeType, size: Number(row.size) || 0, description: row.description || '', createdBy: row.created_by ?? row.createdBy ?? '', createdAt: new Date(row.created_at ?? row.createdAt).toISOString() });

async function addArtifact(artifact) {
  const sql = await getNeon();
  if (sql) {
    await sql`INSERT INTO nexus_artifacts (id, name, mime_type, size, description, created_by, content, created_at) VALUES (${artifact.id}, ${artifact.name}, ${artifact.mimeType}, ${artifact.size}, ${artifact.description || ''}, ${artifact.createdBy || ''}, ${artifact.contentBase64}, ${artifact.createdAt})`;
    await sql`DELETE FROM nexus_artifacts WHERE id NOT IN (SELECT id FROM nexus_artifacts ORDER BY created_at DESC LIMIT ${ARTIFACT_LIMIT})`;
    return;
  }
  await updateStore(db => { db.artifacts.unshift(artifact); db.artifacts = db.artifacts.slice(0, ARTIFACT_LIMIT); });
}

async function listArtifacts() {
  const sql = await getNeon();
  if (sql) return (await sql`SELECT id, name, mime_type, size, description, created_by, created_at FROM nexus_artifacts ORDER BY created_at DESC LIMIT ${ARTIFACT_LIMIT}`).map(artifactMeta);
  return (await readStore()).artifacts.map(artifactMeta);
}

async function getArtifact(id) {
  const sql = await getNeon();
  if (sql) {
    const rows = await sql`SELECT id, name, mime_type, size, description, created_by, created_at, content FROM nexus_artifacts WHERE id = ${id} LIMIT 1`;
    return rows[0] ? { ...artifactMeta(rows[0]), contentBase64: rows[0].content } : null;
  }
  const found = (await readStore()).artifacts.find(a => a.id === id);
  return found ? { ...artifactMeta(found), contentBase64: found.contentBase64 } : null;
}

// Unconditional full overwrite (used by reset). Normal changes go through updateStore.
async function writeStore(data) {
  const sql = await getNeon();
  if (sql) {
    const serialized = JSON.stringify(data);
    await sql`INSERT INTO nexus_store (id, data, version, updated_at) VALUES ('main', ${serialized}::jsonb, 1, NOW()) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, version = nexus_store.version + 1, updated_at = NOW()`;
    return;
  }
  writeQueue = writeQueue.then(async () => {
    const tempPath = `${DB_PATH}.tmp`;
    await fs.writeFile(tempPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    await fs.rename(tempPath, DB_PATH);
  });
  return writeQueue;
}

const MAX_WRITE_ATTEMPTS = 6;

// Serialize read-modify-write cycles inside one process, and on Postgres use optimistic
// concurrency (compare-and-swap on the version column) so two serverless instances can
// never silently overwrite each other. The mutator is re-run on fresh data after a conflict.
let updateQueue = Promise.resolve();
function updateStore(mutator) {
  const run = async () => {
    const sql = await getNeon();
    if (!sql) {
      const data = await readStore();
      const result = await mutator(data);
      await writeStore(data);
      return result;
    }
    for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
      const row = await readNeonRow(sql);
      const data = normalize(row.data);
      const result = await mutator(data);
      const serialized = JSON.stringify(data);
      const updated = await sql`UPDATE nexus_store SET data = ${serialized}::jsonb, version = version + 1, updated_at = NOW() WHERE id = 'main' AND version = ${row.version} RETURNING version`;
      if (updated.length) return result;
      await new Promise(resolve => setTimeout(resolve, 15 + Math.random() * 60 * (attempt + 1)));
    }
    throw Object.assign(new Error('The workspace was changed by another request at the same time. Please try again.'), { status: 409 });
  };
  const next = updateQueue.then(run, run);
  updateQueue = next.catch(() => {});
  return next;
}

// Cheap liveness probe that really touches the database.
async function pingStore() {
  const sql = await getNeon();
  if (sql) { await sql`SELECT 1`; return 'postgres'; }
  await fs.access(DB_PATH);
  return 'file';
}

async function resetStore() {
  const seed = getSeed();
  await writeStore(seed);
  return seed;
}

module.exports = { readStore, writeStore, updateStore, resetStore, pingStore, getSeed, findUser, addArtifact, listArtifacts, getArtifact };
