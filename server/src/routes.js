const express = require('express');
const { readStore, updateStore, resetStore } = require('./store');
const { respond, executeTask } = require('./ai');

const router = express.Router();

const EMPLOYEE_STATUS = ['online', 'working', 'idle', 'paused'];
const TASK_STATUS = ['pending', 'in-progress', 'completed'];
const PRIORITY = ['Low', 'Medium', 'High'];
const text = (v, max = 400) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const bad = message => Object.assign(new Error(message), { status: 400 });

// Per-collection sanitizers: only whitelisted fields are ever stored.
const schemas = {
  employees: {
    create(b) {
      if (!text(b.name) || !text(b.role)) throw bad('name and role are required.');
      return { name: text(b.name, 60), role: text(b.role, 80), department: text(b.department, 60) || 'Operations', model: text(b.model, 60) || 'GPT-4.1', status: EMPLOYEE_STATUS.includes(b.status) ? b.status : 'online', instructions: text(b.instructions, 1000), tasks: Number.isInteger(b.tasks) && b.tasks >= 0 ? b.tasks : 0 };
    },
    patch(b) {
      const out = {};
      for (const k of ['name', 'role', 'department', 'model', 'instructions']) if (k in b) out[k] = text(b[k], k === 'instructions' ? 1000 : 80);
      if ('status' in b) { if (!EMPLOYEE_STATUS.includes(b.status)) throw bad('Invalid status.'); out.status = b.status; }
      if ('tasks' in b && Number.isInteger(b.tasks) && b.tasks >= 0) out.tasks = b.tasks;
      return out;
    }
  },
  tasks: {
    create(b) {
      if (!text(b.title)) throw bad('title is required.');
      return { title: text(b.title, 200), project: text(b.project, 80) || 'General', assignee: text(b.assignee, 60) || 'Maya', status: TASK_STATUS.includes(b.status) ? b.status : 'pending', priority: PRIORITY.includes(b.priority) ? b.priority : 'Medium' };
    },
    patch(b) {
      const out = {};
      for (const k of ['title', 'project', 'assignee']) if (k in b) out[k] = text(b[k], 200);
      if ('status' in b) { if (!TASK_STATUS.includes(b.status)) throw bad('Invalid status.'); out.status = b.status; }
      if ('priority' in b) { if (!PRIORITY.includes(b.priority)) throw bad('Invalid priority.'); out.priority = b.priority; }
      return out;
    }
  },
  approvals: {
    create(b) {
      if (!text(b.title)) throw bad('title is required.');
      return { title: text(b.title, 200), detail: text(b.detail, 600), owner: text(b.owner, 60) || 'Maya', type: text(b.type, 60) || 'General' };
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

const nextId = list => list.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
function logActivity(db, icon, title, detail = '') {
  db.activity.unshift({ id: Date.now() + Math.floor(Math.random() * 1000), icon, title, detail, createdAt: new Date().toISOString() });
  db.activity = db.activity.slice(0, 100);
}
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

router.get('/health', (_req, res) => res.json({ status: 'ok', service: 'nexus-api', aiProvider: process.env.OPENAI_API_KEY ? 'openai-compatible' : 'built-in-planner', timestamp: new Date().toISOString() }));

router.get('/overview', wrap(async (_req, res) => {
  const db = await readStore();
  res.json({ employees: db.employees.length, tasks: db.tasks.length, approvals: db.approvals.length, projects: db.projects.length, activeEmployees: db.employees.filter(x => x.status === 'working').length });
}));

// Everything the dashboard needs in one request.
router.get('/bootstrap', wrap(async (_req, res) => {
  const db = await readStore();
  res.json({ employees: db.employees, tasks: db.tasks, approvals: db.approvals, projects: db.projects, activity: db.activity, workflow: db.workflow, settings: db.settings, chat: db.chat.slice(-50), aiProvider: process.env.OPENAI_API_KEY ? 'openai' : 'built-in' });
}));

for (const [collection, schema] of Object.entries(schemas)) {
  router.get(`/${collection}`, wrap(async (_req, res) => res.json((await readStore())[collection])));

  router.post(`/${collection}`, wrap(async (req, res) => {
    const clean = schema.create(req.body || {});
    const created = await updateStore(db => {
      const record = { id: nextId(db[collection]), ...clean };
      if (collection === 'tasks') {
        const employee = db.employees.find(e => e.name === record.assignee);
        const project = db.projects.find(p => p.name === record.project);
        if (record.assignee && !employee) throw bad(`Unknown assignee: ${record.assignee}`);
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

  router.patch(`/${collection}/:id`, wrap(async (req, res) => {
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
          if (!employee) throw bad(`Unknown assignee: ${clean.assignee}`);
          item.assigneeId = employee.id;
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

  router.delete(`/${collection}/:id`, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const removed = await updateStore(db => {
      const index = db[collection].findIndex(item => item.id === id);
      if (index < 0) return false;
      db[collection].splice(index, 1);
      if (collection === 'employees') db.tasks.forEach(task => { if (task.assigneeId === id) { task.assigneeId = null; task.assignee = 'Unassigned'; } });
      if (collection === 'projects') db.tasks.forEach(task => { if (task.projectId === id) { task.projectId = null; task.project = 'General'; } });
      return true;
    });
    if (!removed) return res.status(404).json({ error: 'Record not found.' });
    res.status(204).end();
  }));
}

// Execute assigned work with the configured model and persist the deliverable on the task.
router.post('/tasks/:id/run', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const started = await updateStore(db => {
    const task = db.tasks.find(t => t.id === id);
    if (!task) return { error: 'Task not found.', status: 404 };
    if (task.executionStatus === 'running') return { error: 'This task is already running.', status: 409 };
    const employee = db.employees.find(e => e.id === task.assigneeId);
    if (!employee) return { error: 'Assign this task to an existing AI employee before running it.', status: 400 };
    if (employee.status === 'paused') return { error: 'This employee is paused. Activate them before running the task.', status: 409 };
    task.executionStatus = 'running'; task.executionError = ''; task.startedAt = new Date().toISOString(); task.status = 'in-progress';
    logActivity(db, 'play', `${employee.name} started work`, task.title);
    return { task: { ...task }, employee: { ...employee } };
  });
  if (started.error) return res.status(started.status).json({ error: started.error });
  try {
    const result = await executeTask(started.task, started.employee);
    const saved = await updateStore(db => {
      const task = db.tasks.find(t => t.id === id);
      if (!task) return null;
      task.result = result; task.executionStatus = 'completed'; task.executionError = '';
      task.completedAt = new Date().toISOString(); task.status = 'completed';
      const employee = db.employees.find(e => e.id === task.assigneeId);
      if (employee) employee.tasks = (employee.tasks || 0) + 1;
      logActivity(db, 'check', `${started.employee.name} delivered a task`, task.title);
      return task;
    });
    res.json(saved);
  } catch (error) {
    await updateStore(db => {
      const task = db.tasks.find(t => t.id === id);
      if (task) { task.executionStatus = 'failed'; task.executionError = text(error.message, 500) || 'Execution failed.'; task.status = 'pending'; }
      logActivity(db, 'alert-circle', `${started.employee.name} could not complete a task`, started.task.title);
    });
    const status = error.status || 502;
    res.status(status).json({ error: error.message || 'Task execution failed.' });
  }
}));

// Approving or rejecting records a decision, logs it and removes the request.
router.post('/approvals/:id/decision', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const decision = req.body?.decision;
  if (!['approved', 'rejected'].includes(decision)) throw bad('decision must be "approved" or "rejected".');
  const result = await updateStore(db => {
    const index = db.approvals.findIndex(a => a.id === id);
    if (index < 0) return null;
    const [item] = db.approvals.splice(index, 1);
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
router.put('/workflow', wrap(async (req, res) => {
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
      const task = { id: nextId(db.tasks) + i, title: `${db.workflow.name}: ${n.detail || n.title}`, project: 'Workflow runs', assignee: owner ? owner.name : 'Maya', status: i === 0 ? 'in-progress' : 'pending', priority: 'Medium' };
      return task;
    });
    db.tasks.push(...tasks);
    logActivity(db, 'play', `Workflow started: ${db.workflow.name}`, `${tasks.length} tasks created`);
    return tasks;
  });
  res.status(201).json({ created });
}));

router.get('/settings', wrap(async (_req, res) => res.json((await readStore()).settings)));
router.patch('/settings', wrap(async (req, res) => {
  const allowed = ['autoAssign', 'requireApproval', 'notifications', 'parallel'];
  const settings = await updateStore(db => {
    for (const k of allowed) if (typeof req.body?.[k] === 'boolean') db.settings[k] = req.body[k];
    return db.settings;
  });
  res.json(settings);
}));

router.get('/chat', wrap(async (_req, res) => res.json((await readStore()).chat.slice(-50))));
router.post('/chat', wrap(async (req, res) => {
  const message = text(req.body?.message, 2000);
  if (!message) throw bad('message is required.');
  const db = await readStore();
  const result = await respond(message, db);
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
  res.json({ reply: result.reply, source: result.source, task });
}));

router.post('/reset', wrap(async (_req, res) => { await resetStore(); res.json({ ok: true }); }));

router.use((_req, res) => res.status(404).json({ error: 'Not found.' }));

module.exports = router;
