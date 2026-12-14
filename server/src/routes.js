const express = require('express');
const crypto = require('node:crypto');
const { readStore, updateStore, writeStore, pingStore, getSeed, findUser, addArtifact, listArtifacts, getArtifact } = require('./store');
const { rateLimit } = require('./ratelimit');
const { respond, executeTask, PROVIDERS, sanitizeModel, providerBase, providerCatalog, hasProviderKey, resolveSelection } = require('./ai');
const { ADMIN_EMAIL, burnPasswordCheck, makePasswordHash, verifyPassword, signToken, verifyToken, encryptSecret, decryptSecret } = require('./security');
const { completion, buildProject, makeZip, searchWeb, runSandbox } = require('./tools');
const { classifyTask, advanceBuild, newBuild, progressOf, deliverySummary, slugify } = require('./builder');

const router = express.Router();

const EMPLOYEE_STATUS = ['online', 'working', 'idle', 'paused'];
const TASK_STATUS = ['pending', 'in-progress', 'completed'];
const PRIORITY = ['Low', 'Medium', 'High'];
// 'auto' decides from the task wording; 'code' always delivers a source-code ZIP; 'text' always delivers a written result.
const DELIVERABLE = ['auto', 'code', 'text'];
const text = (v, max = 400) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const bad = message => Object.assign(new Error(message), { status: 400 });
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Append-only audit trail of security-relevant actions (kept to the newest 500 entries).
function auditEntry(db, req, action, detail = '', actor) {
  db.audit.unshift({ id: crypto.randomUUID(), at: new Date().toISOString(), action, detail: String(detail).slice(0, 300), actor: actor || req.user?.email || 'anonymous', ip: req.ip || '' });
  db.audit = db.audit.slice(0, 500);
}
const audit = (req, action, detail, actor) => updateStore(db => { auditEntry(db, req, action, detail, actor); }).catch(error => console.error(JSON.stringify({ level: 'error', msg: 'audit write failed', error: error.message })));

const loginLimiter = rateLimit({ name: 'login', windowMs: 15 * 60_000, max: 10, key: req => `${req.ip}:${String(req.body?.email || '').toLowerCase().slice(0, 254)}`, message: 'Too many sign-in attempts. Wait 15 minutes and try again.' });
const loginIpLimiter = rateLimit({ name: 'login-ip', windowMs: 15 * 60_000, max: 40, message: 'Too many sign-in attempts from this network. Wait 15 minutes and try again.' });
// Anything that spends AI credits or calls an outside service is limited per signed-in user.
const aiLimiter = rateLimit({ name: 'ai', windowMs: 60_000, max: 20, key: req => req.user?.id || req.ip, message: 'AI requests are limited to 20 per minute. Please wait a moment.' });

const authRequired = wrap(async (req, res, next) => {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const session = verifyToken(token);
  if (!session) return res.status(401).json({ error: 'Please sign in again.' });
  const user = await findUser(session.sub);
  if (!user || user.email !== session.email) return res.status(401).json({ error: 'Account no longer exists.' });
  // Compare in milliseconds against the exact issue time, so signing in again right after signing out works.
  if (user.sessionsValidAfter && session.issuedAtMs < user.sessionsValidAfter) return res.status(401).json({ error: 'Please sign in again.' });
  req.user = { id: user.id, email: user.email, name: user.name, role: user.role };
  next();
});
const adminOnly = (req, res, next) => req.user?.role === 'admin' && req.user.email === ADMIN_EMAIL ? next() : res.status(403).json({ error: 'Only the designated administrator can perform this action.' });
// Regular accounts can read the workspace and manage tasks. Everything that changes the team, settings
// or deletes data is administrator-only, and so is anything that spends AI credits or calls outside
// services (set ALLOW_USER_AI=true to let regular accounts use the AI features as well).
// An employee with their own provider/model uses it; otherwise the model chosen in Settings applies.
const employeeSelection = (employee, body = {}) => (employee?.provider && employee?.model ? { provider: employee.provider, model: employee.model } : { provider: body?.provider, model: body?.model });
const aiAccess = (req, res, next) => (req.user?.role === 'admin' || process.env.ALLOW_USER_AI === 'true') ? next() : res.status(403).json({ error: 'Only the administrator can use AI features on this workspace.' });
const adminWrite = (req, res, next) => req.user?.role === 'admin' ? next() : res.status(403).json({ error: 'Only the administrator can do this.' });

// A function that is killed mid-run (timeout, crash) can never write its own failure, so anything
// still "running" after this long is marked failed and can be started again.
const STALE_RUN_MS = 3 * 60_000;
const STALE_BUILD_MS = 15 * 60_000;
function failStaleRuns(db) {
  const cutoff = Date.now() - STALE_RUN_MS;
  let changed = false;
  const buildCutoff = Date.now() - STALE_BUILD_MS;
  for (const task of db.tasks) {
    const stalledRun = task.executionStatus === 'running' && (Date.parse(task.startedAt) || 0) < cutoff;
    // A build between steps is only waiting for the browser's next request. If the tab was closed, mark it resumable.
    const stalledBuild = task.executionStatus === 'building' && (Date.parse(task.startedAt) || 0) < buildCutoff;
    if (!stalledRun && !stalledBuild) continue;
    task.executionStatus = 'failed'; task.executionError = stalledBuild ? 'The build was paused. Press Resume to continue where it stopped.' : 'The run was interrupted. Try again.'; if (task.status === 'in-progress') task.status = 'pending'; changed = true;
    const busy = db.tasks.some(other => other !== task && other.assigneeId === task.assigneeId && ['running', 'building'].includes(other.executionStatus));
    const employee = db.employees.find(e => e.id === task.assigneeId);
    if (employee && employee.status === 'working' && !busy) employee.status = 'online';
  }
  for (const run of db.agentRuns) if (run.status === 'running' && (Date.parse(run.updatedAt) || 0) < cutoff) { run.status = 'failed'; run.error = 'The run was interrupted before it finished.'; changed = true; }
  return changed;
}
async function ensureAdmin() {
  const password = process.env.ADMIN_PASSWORD;
  if (!password || password.length < 12) throw Object.assign(new Error('Set ADMIN_PASSWORD to a strong password of at least 12 characters before signing in as admin.'), { status: 503 });
  // ADMIN_PASSWORD is the source of truth: create the admin if missing, or re-sync the stored hash if the env var changed.
  const existing = (await readStore()).users.find(u => u.email === ADMIN_EMAIL);
  if (existing && await verifyPassword(password, existing.passwordHash)) return;
  const passwordHash = await makePasswordHash(password);
  await updateStore(db => {
    const admin = db.users.find(u => u.email === ADMIN_EMAIL);
    if (!admin) db.users.push({ id: 'admin', email: ADMIN_EMAIL, name: 'Administrator', role: 'admin', passwordHash, createdAt: new Date().toISOString() });
    else { admin.passwordHash = passwordHash; admin.sessionsValidAfter = Date.now(); }
  });
}

// Public health probe: confirms the function is up and the database really answers. No auth, no secrets.
router.get('/health', wrap(async (_req, res) => {
  try {
    const storage = await pingStore();
    res.json({ status: 'ok', service: 'nexus-api', storage, timestamp: new Date().toISOString() });
  } catch (error) {
    console.error(JSON.stringify({ level: 'error', msg: 'health check failed', error: error.message }));
    res.status(503).json({ status: 'degraded', service: 'nexus-api', timestamp: new Date().toISOString() });
  }
}));

router.post('/auth/login', loginIpLimiter, loginLimiter, wrap(async (req, res) => {
  await ensureAdmin();
  const email = text(req.body?.email, 254).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password.slice(0, 1024) : '';
  const db = await readStore();
  const user = db.users.find(u => u.email === email);
  if (!user) await burnPasswordCheck(password);
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    await audit(req, 'auth.login_failed', email || '(blank)', email || 'anonymous');
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  const safe = { id: user.id, email: user.email, name: user.name, role: user.role };
  await audit(req, 'auth.login', '', user.email);
  res.json({ token: signToken(safe), user: safe });
}));
router.get('/auth/me', authRequired, (req, res) => res.json({ user: req.user }));
// Logging out revokes every token issued before now for this account.
router.post('/auth/logout', authRequired, wrap(async (req, res) => {
  await updateStore(db => { const user = db.users.find(u => u.id === req.user.id); if (user) user.sessionsValidAfter = Date.now(); auditEntry(db, req, 'auth.logout'); });
  res.json({ ok: true });
}));
router.use(authRequired);
router.get('/admin/users', adminOnly, wrap(async (_req, res) => {
  const db = await readStore();
  res.json(db.users.map(({ id, email, name, role, createdAt }) => ({ id, email, name, role, createdAt })));
}));
router.post('/admin/users', adminOnly, wrap(async (req, res) => {
  const name = text(req.body?.name, 80), email = text(req.body?.email, 254).toLowerCase(), password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!name || !/^\S+@\S+\.\S+$/.test(email)) throw bad('Enter a valid name and email address.');
  if (password.length < 12) throw bad('Password must contain at least 12 characters.');
  if (email === ADMIN_EMAIL) throw bad('The administrator account is reserved.');
  const user = await updateStore(async db => {
    if (db.users.some(u => u.email === email)) throw Object.assign(bad('An account with this email already exists.'), { status: 409 });
    const created = { id: crypto.randomUUID(), email, name, role: 'user', passwordHash: await makePasswordHash(password), createdAt: new Date().toISOString() };
    db.users.push(created);
    auditEntry(db, req, 'admin.user_create', email);
    return { id: created.id, email, name, role: created.role, createdAt: created.createdAt };
  });
  res.status(201).json(user);
}));
router.delete('/admin/users/:id', adminOnly, wrap(async (req, res) => {
  if (req.params.id === 'admin') throw bad('The administrator account cannot be deleted.');
  const removed = await updateStore(db => { const i = db.users.findIndex(u => u.id === req.params.id && u.role !== 'admin'); if (i < 0) return false; auditEntry(db, req, 'admin.user_delete', db.users[i].email); db.users.splice(i, 1); return true; });
  if (!removed) return res.status(404).json({ error: 'Account not found.' });
  res.status(204).end();
}));
router.put('/admin/ai-keys/:provider', adminOnly, wrap(async (req, res) => {
  const provider = req.params.provider;
  if (!PROVIDERS[provider]) throw bad('Unsupported AI provider.');
  const key = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
  if (key.length < 12 || key.length > 500) throw bad('Enter a valid API key.');
  await updateStore(db => { db.aiKeys[provider] = encryptSecret(key); auditEntry(db, req, 'admin.ai_key_set', provider); });
  res.json({ provider, configured: true });
}));
router.delete('/admin/ai-keys/:provider', adminOnly, wrap(async (req, res) => {
  if (!PROVIDERS[req.params.provider]) throw bad('Unsupported AI provider.');
  await updateStore(db => { delete db.aiKeys[req.params.provider]; auditEntry(db, req, 'admin.ai_key_remove', req.params.provider); });
  res.json({ provider: req.params.provider, configured: false });
}));
router.get('/admin/audit', adminOnly, wrap(async (_req, res) => res.json((await readStore()).audit.slice(0, 100))));
// Live model catalogue per provider, using the key saved by the administrator (or the environment fallback).
// Non-chat models (embeddings, speech, image, moderation) are removed. Results are cached for 5 minutes.
const NON_CHAT_MODEL = /(embed|whisper|tts|dall-e|moderation|audio|realtime|image|transcribe|davinci|babbage|guard|playai|orpheus|imagen|veo|aqa|learnlm|search-preview)/i;
const modelCache = new Map();
async function providerApiKey(db, name) {
  let key = '';
  try { key = db.aiKeys?.[name] ? decryptSecret(db.aiKeys[name]) : ''; } catch (_) {}
  return key || process.env[PROVIDERS[name].key] || '';
}
async function fetchModels(db, name, force = false) {
  const key = await providerApiKey(db, name);
  if (!key) return { configured: false, models: [], error: '' };
  const cacheId = `${name}:${crypto.createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
  const hit = modelCache.get(cacheId);
  if (!force && hit && hit.at > Date.now() - 5 * 60_000) return hit.value;
  const provider = PROVIDERS[name];
  const base = providerBase(name);
  let url = `${base}/models`, headers = { Authorization: `Bearer ${key}` };
  if (name === 'gemini') { url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200'; headers = { 'x-goog-api-key': key }; }
  let value;
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? 'The provider rejected this API key.' : `The provider returned ${response.status}.`);
    const payload = await response.json();
    const ids = name === 'gemini'
      ? (payload.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => String(m.name).replace(/^models\//, ''))
      : (payload.data || []).filter(m => !m.architecture?.output_modalities || m.architecture.output_modalities.includes('text')).map(m => m.id);
    // Sorted A-Z, with the provider's recommended general and coding models listed first.
    const unique = [...new Set(ids.filter(id => id && !NON_CHAT_MODEL.test(id)))].sort();
    const featured = [provider.codeModel, provider.model].filter(id => id && unique.includes(id));
    const models = [...new Set([...featured, ...unique])];
    value = { configured: true, models, error: models.length ? '' : 'The provider returned no chat models.' };
  } catch (error) {
    value = { configured: true, models: [], error: error.name === 'TimeoutError' ? 'The provider did not answer in time.' : error.message };
  }
  if (!value.error) modelCache.set(cacheId, { at: Date.now(), value });
  return value;
}
router.get('/ai/models', aiLimiter, wrap(async (req, res) => {
  const db = await readStore();
  const names = Object.keys(PROVIDERS);
  const results = await Promise.all(names.map(name => fetchModels(db, name, req.query.refresh === '1')));
  res.json({ providers: Object.fromEntries(names.map((name, i) => [name, results[i]])) });
}));
router.get('/ai/models/:provider', aiLimiter, wrap(async (req, res) => {
  if (!PROVIDERS[req.params.provider]) throw bad('Unsupported AI provider.');
  const result = await fetchModels(await readStore(), req.params.provider, req.query.refresh === '1');
  if (!result.configured) return res.status(400).json({ error: `Configure the ${req.params.provider} API key first.` });
  if (result.error) return res.status(502).json({ error: result.error });
  res.json({ provider: req.params.provider, models: result.models });
}));


// Per-collection sanitizers: only whitelisted fields are ever stored.
const schemas = {
  employees: {
    create(b) {
      if (!text(b.name) || !text(b.role)) throw bad('name and role are required.');
      return { name: text(b.name, 60), role: text(b.role, 80), department: text(b.department, 60) || 'Operations', provider: modelProvider(b.provider), model: modelId(b.model), status: EMPLOYEE_STATUS.includes(b.status) ? b.status : 'online', instructions: text(b.instructions, 1000), tasks: Number.isInteger(b.tasks) && b.tasks >= 0 ? b.tasks : 0 };
    },
    patch(b) {
      const out = {};
      for (const k of ['name', 'role', 'department', 'instructions']) if (k in b) out[k] = text(b[k], k === 'instructions' ? 1000 : 80);
      if ('provider' in b) out.provider = modelProvider(b.provider);
      if ('model' in b) out.model = modelId(b.model);
      if ('status' in b) { if (!EMPLOYEE_STATUS.includes(b.status)) throw bad('Invalid status.'); out.status = b.status; }
      if ('tasks' in b && Number.isInteger(b.tasks) && b.tasks >= 0) out.tasks = b.tasks;
      return out;
    }
  },
  tasks: {
    create(b) {
      if (!text(b.title)) throw bad('title is required.');
      return { title: text(b.title, 200), details: text(b.details, 2000), deliverable: DELIVERABLE.includes(b.deliverable) ? b.deliverable : 'auto', project: text(b.project, 80) || 'General', assignee: text(b.assignee, 60) || 'Unassigned', status: TASK_STATUS.includes(b.status) ? b.status : 'pending', priority: PRIORITY.includes(b.priority) ? b.priority : 'Medium' };
    },
    patch(b) {
      const out = {};
      for (const k of ['title', 'project', 'assignee']) if (k in b) out[k] = text(b[k], 200);
      if ('details' in b) out.details = text(b.details, 2000);
      if ('deliverable' in b) { if (!DELIVERABLE.includes(b.deliverable)) throw bad('Invalid deliverable.'); out.deliverable = b.deliverable; }
      if ('status' in b) { if (!TASK_STATUS.includes(b.status)) throw bad('Invalid status.'); out.status = b.status; }
      if ('priority' in b) { if (!PRIORITY.includes(b.priority)) throw bad('Invalid priority.'); out.priority = b.priority; }
      return out;
    }
  },
  approvals: {
    create(b) {
      if (!text(b.title)) throw bad('title is required.');
      return { title: text(b.title, 200), detail: text(b.detail, 600), owner: text(b.owner, 60) || 'Team', type: text(b.type, 60) || 'General' };
    },
    patch(b) { const out = {}; for (const k of ['title', 'detail', 'owner', 'type']) if (k in b) out[k] = text(b[k], 600); return out; }
  },
  projects: {
    create(b) {
      if (!text(b.name)) throw bad('name is required.');
      return { name: text(b.name, 80), description: text(b.description, 300) || 'New company project.', progress: Math.min(100, Math.max(0, Number(b.progress) || 0)), color: ['purple', 'blue', 'green'].includes(b.color) ? b.color : 'purple' };
    },
    patch(b) {
      const out = {};
      for (const k of ['name', 'description']) if (k in b) out[k] = text(b[k], 300);
      if ('progress' in b) out.progress = Math.min(100, Math.max(0, Number(b.progress) || 0));
      return out;
    }
  }
};

const modelProvider = v => (typeof v === 'string' && Object.hasOwn(PROVIDERS, v) ? v : '');
const modelId = v => sanitizeModel(v, '');
const nextId = list => list.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
function logActivity(db, icon, title, detail = '') {
  db.activity.unshift({ id: Date.now() + Math.floor(Math.random() * 1000), icon, title, detail, createdAt: new Date().toISOString() });
  db.activity = db.activity.slice(0, 100);
}

router.get('/overview', wrap(async (_req, res) => {
  const db = await readStore();
  res.json({ employees: db.employees.length, tasks: db.tasks.length, approvals: db.approvals.length, projects: db.projects.length, activeEmployees: db.employees.filter(x => x.status === 'working').length });
}));

// Everything the dashboard needs in one request.
router.get('/bootstrap', wrap(async (_req, res) => {
  let db = await readStore();
  if (failStaleRuns(db)) { await updateStore(failStaleRuns); db = await readStore(); }
  const artifacts = (await listArtifacts()).filter(a => _req.user.role === 'admin' || a.createdBy === _req.user.email);
  res.json({ user: _req.user, employees: db.employees, tasks: db.tasks, approvals: db.approvals, projects: db.projects, activity: db.activity, workflow: db.workflow, settings: db.settings, chat: db.chat.slice(-50), agentRuns: (db.agentRuns || []).slice(0, 20).map(r => ({ id:r.id, title:r.title, status:r.status, createdAt:r.createdAt, updatedAt:r.updatedAt, steps:r.steps, approvalId:r.approvalId, artifactId:r.artifactId, error:r.error })), artifacts: artifacts.map(a => ({ id:a.id, name:a.name, size:a.size, createdAt:a.createdAt })), aiProvider: Object.keys(PROVIDERS).find(p => hasProviderKey(db, p)) || 'built-in', aiProviders: providerCatalog(db) });
}));

for (const [collection, schema] of Object.entries(schemas)) {
  router.get(`/${collection}`, wrap(async (_req, res) => res.json((await readStore())[collection])));

  router.post(`/${collection}`, ...(collection === 'tasks' || collection === 'approvals' ? [] : [adminWrite]), wrap(async (req, res) => {
    const clean = schema.create(req.body || {});
    const created = await updateStore(db => {
      const record = { id: nextId(db[collection]), ...clean };
      if (collection === 'tasks') {
        const employee = db.employees.find(e => e.name === record.assignee);
        const project = db.projects.find(p => p.name === record.project);
        if (record.assignee && record.assignee !== 'Unassigned' && !employee) throw bad(`Unknown assignee: ${record.assignee}`);
        if (record.project && record.project !== 'General' && !project) throw bad(`Unknown project: ${record.project}`);
        record.assigneeId = employee?.id ?? null;
        record.projectId = project?.id ?? null;
        record.result = ''; record.executionStatus = 'idle';
      }
      db[collection].push(record);
      const labels = { employees: ['users', `${record.name} joined as ${record.role}`], tasks: ['plus', `New task: ${record.title}`], approvals: ['clock', `Approval requested: ${record.title}`], projects: ['folder-kanban', `Project created: ${record.name}`] };
      logActivity(db, labels[collection][0], labels[collection][1]);
      return record;
    });
    res.status(201).json(created);
  }));

  router.patch(`/${collection}/:id`, ...(collection === 'tasks' ? [] : [adminWrite]), wrap(async (req, res) => {
    const id = Number(req.params.id);
    const clean = schema.patch(req.body || {});
    const updated = await updateStore(db => {
      const index = db[collection].findIndex(item => item.id === id);
      if (index < 0) return null;
      db[collection][index] = { ...db[collection][index], ...clean, id };
      const item = db[collection][index];
      if (collection === 'tasks') {
        if ('assignee' in clean) {
          const employee = db.employees.find(e => e.name === clean.assignee);
          if (!employee && clean.assignee !== 'Unassigned') throw bad(`Unknown assignee: ${clean.assignee}`);
          item.assigneeId = employee ? employee.id : null;
        }
        if ('project' in clean) {
          const project = db.projects.find(p => p.name === clean.project);
          if (!project && clean.project !== 'General') throw bad(`Unknown project: ${clean.project}`);
          item.projectId = project?.id ?? null;
        }
      }
      if (collection === 'employees' && 'name' in clean) db.tasks.forEach(task => { if (task.assigneeId === id) task.assignee = clean.name; });
      if (collection === 'projects' && 'name' in clean) db.tasks.forEach(task => { if (task.projectId === id) task.project = clean.name; });
      if (collection === 'tasks' && 'status' in clean) logActivity(db, clean.status === 'completed' ? 'check' : 'play', `${item.assignee} ${clean.status === 'completed' ? 'completed' : 'updated'} a task`, item.title);
      if (collection === 'employees' && 'status' in clean) logActivity(db, clean.status === 'paused' ? 'pause' : 'play', `${item.name} is now ${clean.status}`, item.role);
      return item;
    });
    if (!updated) return res.status(404).json({ error: 'Record not found.' });
    res.json(updated);
  }));

  router.delete(`/${collection}/:id`, adminWrite, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const removed = await updateStore(db => {
      const index = db[collection].findIndex(item => item.id === id);
      if (index < 0) return false;
      db[collection].splice(index, 1);
      if (collection === 'tasks') delete db.builds[id];
      if (collection === 'employees') db.tasks.forEach(task => { if (task.assigneeId === id) { task.assigneeId = null; task.assignee = 'Unassigned'; } });
      if (collection === 'projects') db.tasks.forEach(task => { if (task.projectId === id) { task.projectId = null; task.project = 'General'; } });
      return true;
    });
    if (!removed) return res.status(404).json({ error: 'Record not found.' });
    res.status(204).end();
  }));
}

// Execute assigned work with the configured model and persist the deliverable on the task.
// Written work is saved as text on the task. Build work (a portfolio, a website, an app) is delivered as a
// downloadable source-code ZIP; it is produced file by file over one or more requests (see builder.js), and the
// browser keeps calling this endpoint while the task reports executionStatus "building".
router.post('/tasks/:id/run', aiAccess, aiLimiter, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const started = await updateStore(db => {
    failStaleRuns(db);
    const task = db.tasks.find(t => t.id === id);
    if (!task) return { error: 'Task not found.', status: 404 };
    if (task.executionStatus === 'running') return { error: 'This task is already running.', status: 409 };
    const employee = db.employees.find(e => e.id === task.assigneeId);
    if (!employee) return { error: 'Assign this task to an existing AI employee before running it.', status: 400 };
    if (employee.status === 'paused') return { error: 'This employee is paused. Activate them before running the task.', status: 409 };
    const plan = classifyTask(task, employee);
    const previous = task.executionStatus;
    const build = plan.kind === 'build' ? (db.builds[id] || null) : null;
    task.executionStatus = 'running'; task.executionError = ''; task.startedAt = new Date().toISOString(); task.status = 'in-progress';
    if (employee.status === 'online' || employee.status === 'idle') employee.status = 'working';
    if (!build || previous !== 'building') logActivity(db, 'play', `${employee.name} started work`, task.title);
    return { task: { ...task }, employee: { ...employee }, plan, previous, build };
  });
  if (started.error) return res.status(started.status).json({ error: started.error });
  if (started.plan.kind === 'build') return runBuildStep(req, res, started);
  try {
    const result = await executeTask(started.task, started.employee, await readStore(), employeeSelection(started.employee, req.body));
    const saved = await updateStore(db => {
      const task = db.tasks.find(t => t.id === id);
      if (!task) return null;
      task.result = result; task.executionStatus = 'completed'; task.executionError = '';
      task.completedAt = new Date().toISOString(); task.status = 'completed';
      const employee = db.employees.find(e => e.id === task.assigneeId);
      if (employee) { employee.tasks = (employee.tasks || 0) + 1; if (employee.status === 'working') employee.status = 'online'; }
      logActivity(db, 'check', `${started.employee.name} delivered a task`, task.title);
      return task;
    });
    res.json(saved);
  } catch (error) {
    await updateStore(db => {
      const task = db.tasks.find(t => t.id === id);
      if (task) { task.executionStatus = 'failed'; task.executionError = text(error.message, 500) || 'Execution failed.'; task.status = 'pending'; const emp = db.employees.find(e => e.id === task.assigneeId); if (emp && emp.status === 'working') emp.status = 'online'; }
      logActivity(db, 'alert-circle', `${started.employee.name} could not complete a task`, started.task.title);
    });
    const status = error.status || 502;
    res.status(status).json({ error: error.message || 'Task execution failed.' });
  }
}));

async function runBuildStep(req, res, started) {
  const id = started.task.id;
  const releaseEmployee = db => { const emp = db.employees.find(e => e.id === started.employee.id); if (emp && emp.status === 'working') emp.status = 'online'; };
  let build = started.build;
  try {
    const db = await readStore();
    // Coding work is routed away from "light" providers such as Groq unless this employee is pinned to a model on purpose.
    const selection = resolveSelection('code', employeeSelection(started.employee, req.body), db, { pinned: Boolean(started.employee.provider && started.employee.model) });
    // A build that is simply continuing keeps its model so every file comes from the same one; after a failure the
    // current Settings are used, so switching to a stronger model and pressing Resume really takes effect.
    if (!build) build = newBuild(started.plan, selection);
    else if (started.previous !== 'building') Object.assign(build, { provider: selection.provider, model: selection.model, warning: selection.warning });
    await advanceBuild({ db, selection: { provider: build.provider, model: build.model }, task: started.task, employee: started.employee, build });
  } catch (error) {
    await updateStore(db => {
      if (build?.files?.length) db.builds[id] = build;
      const task = db.tasks.find(t => t.id === id);
      if (task) { task.executionStatus = 'failed'; task.executionError = text(error.message, 500) || 'Build failed.'; task.status = 'pending'; task.buildProgress = build ? progressOf(build) : null; task.buildNote = build?.warning || ''; }
      releaseEmployee(db);
      logActivity(db, 'alert-circle', `${started.employee.name} could not finish a build`, started.task.title);
    });
    return res.status(error.status || 502).json({ error: error.message || 'Build failed.' });
  }
  if (!build.complete) {
    const progress = await updateStore(db => {
      const task = db.tasks.find(t => t.id === id);
      if (!task) return null;
      db.builds[id] = build;
      task.executionStatus = 'building'; task.status = 'in-progress'; task.startedAt = new Date().toISOString(); task.buildProgress = progressOf(build); task.buildNote = build.warning || '';
      return task;
    });
    return progress ? res.json(progress) : res.status(404).json({ error: 'Task not found.' });
  }
  const slug = slugify(started.task.title);
  const zip = makeZip(build.files.map(f => ({ path: `${slug}/${f.path}`, content: f.content })));
  const artifact = { id: crypto.randomUUID(), name: `${slug}.zip`, mimeType: 'application/zip', size: zip.length, contentBase64: zip.toString('base64'), createdAt: new Date().toISOString(), description: `Source code for: ${started.task.title}`, createdBy: req.user.email };
  await addArtifact(artifact);
  const saved = await updateStore(db => {
    delete db.builds[id];
    const task = db.tasks.find(t => t.id === id);
    if (!task) return null;
    task.result = deliverySummary({ task, build, zipName: artifact.name, zipSize: zip.length });
    task.artifactId = artifact.id; task.artifactName = artifact.name; task.buildProgress = progressOf(build); task.buildNote = build.warning || '';
    task.executionStatus = 'completed'; task.executionError = ''; task.completedAt = new Date().toISOString(); task.status = 'completed';
    const employee = db.employees.find(e => e.id === task.assigneeId);
    if (employee) employee.tasks = (employee.tasks || 0) + 1;
    releaseEmployee(db);
    logActivity(db, 'code', `${started.employee.name} delivered source code`, `${artifact.name} · ${build.files.length} files`);
    auditEntry(db, req, 'task.build', artifact.name);
    return task;
  });
  res.json(saved || { error: 'Task not found.' });
}

// Approving or rejecting records a decision, logs it and removes the request.
router.post('/approvals/:id/decision', adminWrite, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const decision = req.body?.decision;
  if (!['approved', 'rejected'].includes(decision)) throw bad('decision must be "approved" or "rejected".');
  const result = await updateStore(db => {
    const index = db.approvals.findIndex(a => a.id === id);
    if (index < 0) return null;
    const [item] = db.approvals.splice(index, 1);
    if (item.runId) { const run = db.agentRuns.find(r => r.id === item.runId); if (run) { run.status = decision === 'approved' ? 'approved' : 'rejected'; run.updatedAt = new Date().toISOString(); } }
    logActivity(db, decision === 'approved' ? 'check' : 'x', `${item.title} was ${decision}`, `Requested by ${item.owner}`);
    return { ...item, decision };
  });
  if (!result) return res.status(404).json({ error: 'Record not found.' });
  res.json(result);
}));

router.get('/activity', wrap(async (_req, res) => res.json((await readStore()).activity)));
router.post('/activity', wrap(async (req, res) => {
  const title = text(req.body?.title);
  if (!title) throw bad('title is required.');
  let event;
  await updateStore(db => { logActivity(db, text(req.body.icon, 30) || 'activity', title, text(req.body.detail, 300)); event = db.activity[0]; });
  res.status(201).json(event);
}));

router.get('/workflow', wrap(async (_req, res) => res.json((await readStore()).workflow)));
router.put('/workflow', adminWrite, wrap(async (req, res) => {
  const nodes = req.body?.nodes;
  if (!Array.isArray(nodes) || nodes.length < 2 || nodes.length > 30) throw bad('A workflow needs between 2 and 30 nodes.');
  const clean = nodes.map((n, i) => ({ id: i + 1, type: i === 0 ? 'start' : i === nodes.length - 1 ? 'end' : 'step', title: text(n.title, 80) || `Step ${i + 1}`, detail: text(n.detail, 160) }));
  const workflow = await updateStore(db => { db.workflow = { name: text(req.body.name, 80) || db.workflow.name, nodes: clean }; logActivity(db, 'workflow', 'Workflow saved', db.workflow.name); return db.workflow; });
  res.json(workflow);
}));

// Running a workflow creates one pending task per step so work is visible on the Tasks board.
router.post('/workflow/run', wrap(async (_req, res) => {
  const created = await updateStore(db => {
    const steps = db.workflow.nodes.filter(n => n.type === 'step');
    const tasks = steps.map((n, i) => {
      const owner = db.employees.find(e => n.title.toLowerCase().includes(e.name.toLowerCase()));
      const task = { id: nextId(db.tasks) + i, title: `${db.workflow.name}: ${n.detail || n.title}`, project: 'Workflow runs', assignee: owner ? owner.name : 'Unassigned', status: i === 0 ? 'in-progress' : 'pending', priority: 'Medium' };
      return task;
    });
    db.tasks.push(...tasks);
    logActivity(db, 'play', `Workflow started: ${db.workflow.name}`, `${tasks.length} tasks created`);
    return tasks;
  });
  res.status(201).json({ created });
}));

router.get('/settings', wrap(async (_req, res) => res.json((await readStore()).settings)));
router.patch('/settings', adminWrite, wrap(async (req, res) => {
  const allowed = ['autoAssign', 'requireApproval', 'notifications', 'parallel'];
  const settings = await updateStore(db => {
    for (const k of allowed) if (typeof req.body?.[k] === 'boolean') db.settings[k] = req.body[k];
    if (typeof req.body?.workspaceName === 'string') db.settings.workspaceName = text(req.body.workspaceName, 40) || 'Nexus Workspace';
    if (typeof req.body?.workspaceTagline === 'string') db.settings.workspaceTagline = text(req.body.workspaceTagline, 40);
    return db.settings;
  });
  res.json(settings);
}));

router.get('/chat', wrap(async (_req, res) => res.json((await readStore()).chat.slice(-50))));
router.post('/chat', aiAccess, aiLimiter, wrap(async (req, res) => {
  const message = text(req.body?.message, 2000);
  if (!message) throw bad('message is required.');
  const db = await readStore();
  const result = await respond(message, db, { provider: req.body?.provider, model: req.body?.model });
  let task = null;
  await updateStore(store => {
    const now = new Date().toISOString();
    store.chat.push({ id: Date.now(), role: 'user', text: message, createdAt: now });
    store.chat.push({ id: Date.now() + 1, role: 'assistant', text: result.reply, createdAt: now });
    store.chat = store.chat.slice(-100);
    if (result.task && store.settings.autoAssign) {
      task = { id: nextId(store.tasks), ...result.task };
      const employee = store.employees.find(e => e.name === task.assignee);
      const project = store.projects.find(p => p.name === task.project);
      task.assigneeId = employee?.id ?? null; task.projectId = project?.id ?? null;
      task.result = ''; task.executionStatus = 'idle';
      store.tasks.push(task);
      logActivity(store, 'users', `Maya assigned a task to ${task.assignee}`, task.title);
    }
  });
  res.json({ reply: result.reply, source: result.source, provider: result.provider || 'built-in', model: result.model || null, providerError: result.providerError || null, task });
}));


// Autonomous developer: the model produces a bounded project file set, which is packaged for download.
router.post('/developer/build', aiAccess, aiLimiter, wrap(async (req, res) => {
  const prompt = text(req.body?.prompt, 5000);
  if (!prompt) throw bad('Describe the project you want built.');
  const db = await readStore();
  const selection = resolveSelection('code', { provider: req.body?.provider, model: req.body?.model }, db);
  const project = await buildProject(db, selection, prompt);
  const zip = makeZip(project.files);
  const artifact = { id: crypto.randomUUID(), name: `${project.projectName}.zip`, mimeType: 'application/zip', size: zip.length, contentBase64: zip.toString('base64'), createdAt: new Date().toISOString(), description: project.notes, createdBy: req.user.email };
  await addArtifact(artifact);
  await updateStore(store => { logActivity(store, 'code', 'AI developer generated a project', artifact.name); auditEntry(store, req, 'developer.build', artifact.name); });
  res.status(201).json({ artifact: { id: artifact.id, name: artifact.name, size: artifact.size, createdAt: artifact.createdAt }, files: project.files.map(f => f.path), notes: project.notes, provider: project.provider, model: project.model, warning: selection.warning });
}));

// All code execution is delegated to the remote Piston sandbox; source is never eval'd in this server.
router.post('/developer/execute', aiAccess, aiLimiter, wrap(async (req, res) => {
  const result = await runSandbox(text(req.body?.language, 20), req.body?.code, req.body?.stdin || '');
  await updateStore(db => { logActivity(db, 'terminal', `Sandbox executed ${result.language} code`, `Exit code: ${result.code}`); auditEntry(db, req, 'developer.execute', result.language); });
  res.json(result);
}));

router.post('/research/search', aiAccess, aiLimiter, wrap(async (req, res) => {
  const query = text(req.body?.query, 500);
  if (!query) throw bad('Enter a research question.');
  const result = await searchWeb(query);
  await updateStore(db => logActivity(db, 'search', 'Research completed', query));
  res.json(result);
}));

// Sequential multi-agent delegation with durable progress records and a final human-review gate.
router.post('/agents/run', aiAccess, aiLimiter, wrap(async (req, res) => {
  const title = text(req.body?.title, 180) || 'AI team assignment';
  const brief = text(req.body?.brief, 4000);
  const ids = Array.isArray(req.body?.employeeIds) ? req.body.employeeIds.slice(0, 3).map(Number) : [];
  if (!brief) throw bad('Describe the work for the AI team.');
  const initial = await updateStore(db => {
    failStaleRuns(db);
    const selected = ids.length ? db.employees.filter(e => ids.includes(e.id) && e.status !== 'paused') : db.employees.filter(e => e.name !== 'Maya' && e.status !== 'paused').slice(0, 3);
    if (!selected.length) throw bad('Select at least one active AI employee.');
    const run = { id: crypto.randomUUID(), title, brief, status: 'running', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), steps: selected.map(e => ({ employeeId: e.id, employee: e.name, role: e.role, status: 'queued', result: '' })) };
    db.agentRuns.unshift(run); db.agentRuns = db.agentRuns.slice(0, 30); logActivity(db, 'users', 'Multi-agent run started', title);
    return { run, employees: selected };
  });
  let previous = '';
  let pendingArtifact = null;
  try {
    for (let i = 0; i < initial.employees.length; i++) {
      const employee = initial.employees[i];
      await updateStore(db => { const r = db.agentRuns.find(x => x.id === initial.run.id); r.steps[i].status = 'running'; r.updatedAt = new Date().toISOString(); });
      const db = await readStore();
      const result = await completion(db, employeeSelection(employee, req.body), [
        { role: 'system', content: `You are ${employee.name}, ${employee.role} in ${employee.department}. ${employee.instructions || ''} Complete your assigned part and return a useful deliverable. Use the previous employee handoff as context. Be explicit about assumptions and unresolved work.` },
        { role: 'user', content: `Overall assignment: ${brief}\nYour responsibility: ${employee.role}\nPrevious handoff:\n${previous || 'You are the first employee; define your contribution.'}\nProduce your actual work now.` }
      ], 2500, 14000);
      previous = `${employee.name} (${employee.role}) deliverable:\n${result.content}`;
      await updateStore(store => { const r = store.agentRuns.find(x => x.id === initial.run.id); r.steps[i].status = 'completed'; r.steps[i].result = result.content; r.updatedAt = new Date().toISOString(); });
    }
    const final = await updateStore(db => {
      const r = db.agentRuns.find(x => x.id === initial.run.id); r.status = db.settings.requireApproval ? 'awaiting_approval' : 'completed'; r.updatedAt = new Date().toISOString();
      const report = `# ${r.title}\n\n${r.steps.map(s => `## ${s.employee} — ${s.role}\n\n${s.result}`).join('\n\n')}`;
      const artifact = { id: crypto.randomUUID(), name: `${r.title.replace(/[^a-z0-9-_]/gi, '-').slice(0, 45) || 'team-report'}.md`, mimeType: 'text/markdown', size: Buffer.byteLength(report), contentBase64: Buffer.from(report).toString('base64'), createdAt: new Date().toISOString(), createdBy: req.user.email };
      pendingArtifact = artifact; r.artifactId = artifact.id;
      if (db.settings.requireApproval) { const approval = { id: nextId(db.approvals), title: `Review AI team deliverable: ${r.title}`, detail: `All ${r.steps.length} agent steps completed. Review the generated report before accepting it.`, owner: 'Maya', type: 'AI deliverable', runId: r.id, artifactId: artifact.id }; db.approvals.unshift(approval); r.approvalId = approval.id; }
      logActivity(db, 'check', 'Multi-agent run finished', r.title); return { ...r, artifact: { id: artifact.id, name: artifact.name, size: artifact.size } };
    });
    if (pendingArtifact) await addArtifact(pendingArtifact);
    res.status(201).json(final);
  } catch (error) {
    await updateStore(db => { const r = db.agentRuns.find(x => x.id === initial.run.id); if (r) { r.status = 'failed'; r.error = text(error.message, 500); r.updatedAt = new Date().toISOString(); } logActivity(db, 'alert-circle', 'Multi-agent run failed', title); });
    throw error;
  }
}));
router.get('/agents/runs', wrap(async (_req, res) => res.json((await readStore()).agentRuns || [])));
const canSeeArtifact = (req, a) => req.user.role === 'admin' || a.createdBy === req.user.email;
router.get('/artifacts', wrap(async (req, res) => res.json((await listArtifacts()).filter(a => canSeeArtifact(req, a)).map(a => ({ id:a.id, name:a.name, size:a.size, mimeType:a.mimeType, createdAt:a.createdAt })))));
router.get('/artifacts/:id/download', wrap(async (req, res) => {
  const artifact = await getArtifact(req.params.id);
  if (!artifact || !canSeeArtifact(req, artifact)) return res.status(404).json({ error: 'Artifact not found.' });
  const data = Buffer.from(artifact.contentBase64, 'base64');
  res.setHeader('Content-Type', artifact.mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${artifact.name.replace(/["\\\r\n]/g, '_')}"`);
  res.setHeader('Content-Length', data.length); res.send(data);
}));

// Destructive: restores the starter workspace. Administrator only, always audited, and switched off
// in production unless ALLOW_RESET=true is set explicitly. Accounts, AI keys, artifacts, runs and the audit log are kept.
router.post('/reset', adminOnly, wrap(async (req, res) => {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_RESET !== 'true') return res.status(403).json({ error: 'Resetting is disabled in production. Set ALLOW_RESET=true to enable it.' });
  const before = await readStore();
  const seed = getSeed();
  seed.users = before.users || []; seed.aiKeys = before.aiKeys || {}; seed.artifacts = before.artifacts || []; seed.agentRuns = before.agentRuns || []; seed.audit = before.audit || []; seed.builds = {};
  auditEntry(seed, req, 'admin.reset', 'Starter workspace restored');
  await writeStore(seed);
  res.json({ ok: true });
}));

router.use((_req, res) => res.status(404).json({ error: 'Not found.' }));

module.exports = router;
