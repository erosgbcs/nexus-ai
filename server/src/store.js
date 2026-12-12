const fs = require('node:fs/promises');
const path = require('node:path');

const DB_PATH = path.join(__dirname, '..', 'data', 'db.json');
const COLLECTIONS = ['employees', 'tasks', 'approvals', 'projects', 'activity', 'chat', 'users', 'artifacts', 'agentRuns'];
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
      const seed = JSON.stringify(getSeed());
      await neonClient`INSERT INTO nexus_store (id, data) VALUES ('main', ${seed}::jsonb) ON CONFLICT (id) DO NOTHING`;
    })().catch(error => { neonInit = undefined; throw error; });
  }
  await neonInit;
  return neonClient;
}

async function readStore() {
  const sql = await getNeon();
  if (sql) {
    const rows = await sql`SELECT data FROM nexus_store WHERE id = 'main' LIMIT 1`;
    return normalize(rows[0]?.data);
  }
  try {
    return normalize(JSON.parse(await fs.readFile(DB_PATH, 'utf8')));
  } catch (error) {
    if (error.code === 'ENOENT') return normalize(null);
    throw error;
  }
}

async function writeStore(data) {
  const sql = await getNeon();
  if (sql) {
    const serialized = JSON.stringify(data);
    await sql`INSERT INTO nexus_store (id, data, updated_at) VALUES ('main', ${serialized}::jsonb, NOW()) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`;
    return;
  }
  writeQueue = writeQueue.then(async () => {
    const tempPath = `${DB_PATH}.tmp`;
    await fs.writeFile(tempPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    await fs.rename(tempPath, DB_PATH);
  });
  return writeQueue;
}

// Serialize read-modify-write cycles inside one process so concurrent requests don't overwrite each other.
let updateQueue = Promise.resolve();
function updateStore(mutator) {
  const run = async () => {
    const data = await readStore();
    const result = await mutator(data);
    await writeStore(data);
    return result;
  };
  const next = updateQueue.then(run, run);
  updateQueue = next.catch(() => {});
  return next;
}

async function resetStore() {
  const seed = getSeed();
  await writeStore(seed);
  return seed;
}

module.exports = { readStore, writeStore, updateStore, resetStore, getSeed };
