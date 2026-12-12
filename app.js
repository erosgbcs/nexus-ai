/* NEXUS AI — Workforce Orchestration dashboard
   Talks to the Express API (/api/*). If the API is unreachable (for example the HTML file is
   opened directly), it falls back to browser storage so every feature keeps working in demo mode. */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const icon = (name, size = 16) => `<i data-lucide="${name}" width="${size}" height="${size}"></i>`;

/* ---------- Seed data (used only for offline demo mode) ---------- */
const DEPARTMENTS = ["Development", "Design", "Research", "Quality Assurance", "Marketing", "Operations"];
const DEPT_ICONS = ["code", "palette", "search", "shield-check", "megaphone", "settings"];
const DEPT_INFO = {
  "Development": "Builds, maintains and improves software.",
  "Design": "Creates product experiences and visual systems.",
  "Research": "Gathers insights and evaluates opportunities.",
  "Quality Assurance": "Validates quality, reliability and behavior.",
  "Marketing": "Plans campaigns and communicates value.",
  "Operations": "Coordinates company processes and documentation."
};
const iso = minsAgo => new Date(Date.now() - minsAgo * 60000).toISOString();
const seedState = () => ({
  employees: [
    { id: 1, name: "Maya", role: "Chief AI Officer", department: "Operations", model: "GPT-4.1", status: "online", instructions: "Coordinates the AI workforce and delegates work.", tasks: 24 },
    { id: 2, name: "Alex", role: "Senior Developer", department: "Development", model: "GPT-4.1", status: "working", instructions: "Builds and maintains application code.", tasks: 38 },
    { id: 3, name: "Sofia", role: "UI/UX Designer", department: "Design", model: "GPT-4.1", status: "online", instructions: "Creates accessible, polished interfaces.", tasks: 21 },
    { id: 4, name: "Noah", role: "QA Engineer", department: "Quality Assurance", model: "GPT-4.1 mini", status: "idle", instructions: "Tests features and reports defects.", tasks: 17 },
    { id: 5, name: "Ethan", role: "Research Analyst", department: "Research", model: "GPT-4.1", status: "working", instructions: "Researches topics and synthesizes findings.", tasks: 15 },
    { id: 6, name: "Ava", role: "Marketing Specialist", department: "Marketing", model: "GPT-4.1 mini", status: "online", instructions: "Plans campaigns and creates marketing content.", tasks: 12 },
    { id: 7, name: "Liam", role: "Database Engineer", department: "Development", model: "GPT-4.1", status: "idle", instructions: "Designs data models and database operations.", tasks: 19 },
    { id: 8, name: "Zoe", role: "Documentation Writer", department: "Operations", model: "GPT-4.1 mini", status: "online", instructions: "Writes product and technical documentation.", tasks: 9 }
  ],
  tasks: [
    { id: 1, title: "Implement portfolio homepage", project: "Company website", assignee: "Alex", status: "in-progress", priority: "High" },
    { id: 2, title: "Review responsive layouts", project: "Company website", assignee: "Sofia", status: "pending", priority: "Medium" },
    { id: 3, title: "Run authentication test suite", project: "Internal tools", assignee: "Noah", status: "pending", priority: "High" },
    { id: 4, title: "Research competitor features", project: "Market research", assignee: "Ethan", status: "completed", priority: "Low" },
    { id: 5, title: "Prepare product launch copy", project: "Product launch", assignee: "Ava", status: "in-progress", priority: "Medium" }
  ],
  approvals: [
    { id: 1, title: "Approve homepage design", detail: "Sofia submitted the first design concept.", owner: "Sofia", type: "Design review" },
    { id: 2, title: "Authorize dependency update", detail: "Alex requests approval for project dependencies.", owner: "Alex", type: "Code change" },
    { id: 3, title: "Review research report", detail: "Ethan completed the competitor analysis.", owner: "Ethan", type: "Deliverable" }
  ],
  projects: [
    { id: 1, name: "Company website", description: "Public-facing company portfolio and services.", progress: 72, color: "purple" },
    { id: 2, name: "Internal tools", description: "Improve internal operations and workflows.", progress: 45, color: "blue" },
    { id: 3, name: "Product launch", description: "Prepare launch assets and campaign materials.", progress: 28, color: "green" }
  ],
  activity: [
    { id: 1, icon: "check", title: "Alex completed a development task", detail: "Portfolio homepage implementation", createdAt: iso(4) },
    { id: 2, icon: "clock", title: "QA review is awaiting approval", detail: "Website testing report", createdAt: iso(18) },
    { id: 3, icon: "play", title: "Ethan started a research task", detail: "Competitor feature analysis", createdAt: iso(32) },
    { id: 4, icon: "users", title: "Maya assigned a new task", detail: "Design review workflow", createdAt: iso(60) }
  ],
  workflow: { name: "Website delivery workflow", nodes: [
    { id: 1, type: "start", title: "CEO request", detail: "Project brief received" },
    { id: 2, type: "step", title: "Maya · Project Manager", detail: "Plan and delegate tasks" },
    { id: 3, type: "step", title: "Sofia · Designer", detail: "Create UI concept" },
    { id: 4, type: "step", title: "Alex · Developer", detail: "Build application" },
    { id: 5, type: "step", title: "Noah · QA Engineer", detail: "Validate deliverables" },
    { id: 6, type: "end", title: "CEO approval", detail: "Review final output" }
  ] },
  settings: { autoAssign: true, requireApproval: true, notifications: true, parallel: true },
  chat: []
});

/* ---------- State & persistence ---------- */
const STORE_KEY = "nexusPrefs.v1"; // only non-sensitive UI preferences are kept in the browser
try { localStorage.removeItem("nexusState.v2"); } catch (_) { /* older cached workspace data */ }
let S = seedState();
S.online = false;
S.provider = "built-in";
S.aiProviders = {};
S.aiSelection = { provider: "openai", model: "gpt-4.1-mini" };
S.theme = "dark";
let currentPage = "dashboard";
let currentUser = null;
const AUTH_KEY = "nexusAuthToken";
let authToken = localStorage.getItem(AUTH_KEY) || "";
let empFilter = "all", empQuery = "", taskFilter = "all", taskQuery = "";
let wfDraft = null;
S.agentRuns = []; S.artifacts = [];

function persist() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify({ aiSelection: S.aiSelection })); } catch (_) { /* storage unavailable */ }
}
function loadLocal() {
  S.theme = "dark"; document.documentElement.dataset.theme = "dark";
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    if (raw?.aiSelection?.provider) S.aiSelection = raw.aiSelection;
  } catch (_) { /* ignore corrupt data */ }
}

/* ---------- API layer ---------- */
async function api(path, options = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, { headers: { "Content-Type": "application/json", ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}) }, ...options, body: options.body ? JSON.stringify(options.body) : undefined });
  } catch (_) {
    throw Object.assign(new Error("Can't reach the server. Your change was not saved. Check your connection and try again."), { status: 0 });
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && authToken && !path.startsWith("/auth/login")) endSession("Your session has ended. Please sign in again.");
    const err = new Error(data.error || `Request failed (${res.status})`); err.status = res.status; throw err;
  }
  return data;
}
function endSession(message = "") {
  try { localStorage.removeItem(AUTH_KEY); } catch (_) { /* ignore */ }
  authToken = ""; currentUser = null; S.online = false;
  showLogin(message);
}
// Offline demo mode was removed: edits made while disconnected used to be kept only in the browser and
// silently diverged from the server. Every failure is now reported so nothing looks saved when it is not.
function goOffline(error) {
  throw error && error.message ? error : new Error("Can't reach the server. Your change was not saved.");
}
const nextId = list => list.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0) + 1;
function localActivity(ic, title, detail = "") {
  S.activity.unshift({ id: Date.now() + Math.random(), icon: ic, title, detail, createdAt: new Date().toISOString() });
  S.activity = S.activity.slice(0, 100);
}
async function refreshActivity() {
  if (!S.online) return;
  try { S.activity = await api("/activity"); } catch (e) { goOffline(e); }
}
async function createRecord(col, data, ic, label) {
  if (S.online) {
    try { const rec = await api(`/${col}`, { method: "POST", body: data }); S[col].push(rec); await refreshActivity(); persist(); return rec; }
    catch (e) { goOffline(e); }
  }
  const rec = { id: nextId(S[col]), ...data };
  S[col].push(rec); localActivity(ic, label(rec)); persist();
  return rec;
}
async function updateRecord(col, id, patch, label) {
  const i = S[col].findIndex(x => x.id == id);
  if (i < 0) return null;
  if (S.online) {
    try { S[col][i] = await api(`/${col}/${id}`, { method: "PATCH", body: patch }); await refreshActivity(); persist(); return S[col][i]; }
    catch (e) { goOffline(e); }
  }
  S[col][i] = { ...S[col][i], ...patch };
  if (label) localActivity(label[0], label[1](S[col][i]), label[2] ? label[2](S[col][i]) : "");
  persist();
  return S[col][i];
}
async function deleteRecord(col, id, label) {
  const item = S[col].find(x => x.id == id);
  if (!item) return;
  if (S.online) {
    try { await api(`/${col}/${id}`, { method: "DELETE" }); S[col] = S[col].filter(x => x.id != id); await refreshActivity(); persist(); return; }
    catch (e) {
      if (e.status === 404) { S[col] = S[col].filter(x => x.id != id); persist(); return; } // already gone on the server
      goOffline(e);
    }
  }
  S[col] = S[col].filter(x => x.id != id);
  if (label) localActivity("trash-2", label(item));
  persist();
}
async function decideApproval(id, decision) {
  const item = S.approvals.find(a => a.id == id);
  if (!item) return;
  if (S.online) {
    try { await api(`/approvals/${id}/decision`, { method: "POST", body: { decision } }); S.approvals = S.approvals.filter(a => a.id != id); await refreshActivity(); persist(); return; }
    catch (e) { goOffline(e); }
  }
  S.approvals = S.approvals.filter(a => a.id != id);
  localActivity(decision === "approved" ? "check" : "x", `${item.title} was ${decision}`, `Requested by ${item.owner}`);
  persist();
}

/* ---------- UI helpers ---------- */
let toastTimer;
function toast(msg) {
  const t = $("#toast"); if (!t) return;
  t.querySelector("span").textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}
function refreshIcons() { if (window.lucide) lucide.createIcons(); }
function timeAgo(value) {
  const secs = Math.max(0, (Date.now() - new Date(value).getTime()) / 1000);
  if (secs < 60) return "just now";
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`;
  return `${Math.floor(secs / 86400)}d ago`;
}
function heading(title, sub, action = "") {
  return `<div class="page-heading"><div><div class="eyebrow">NEXUS AI / COMPANY WORKSPACE</div><h1>${title}</h1><p>${sub}</p></div>${action}</div>`;
}
const status = s => `<span class="status ${esc(s)}">${esc(String(s).replace("-", " "))}</span>`;
const avatar = name => `<div class="employee-avatar">${esc(name.slice(0, 2).toUpperCase())}</div>`;
function stat(label, value, foot, ico) {
  return `<div class="stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon">${icon(ico)}</span></div><div class="stat-value">${value}</div><div class="stat-foot">${foot}</div></div>`;
}
function updateStatusPill() {
  const el = $("#systemStatus"); if (!el) return;
  if (S.reconnecting) { el.innerHTML = `<span class="live-dot offline"></span> Reconnecting…`; return; }
  el.innerHTML = S.online
    ? `<span class="live-dot"></span> API connected · ${S.provider === "openai" ? "AI provider live" : "built-in planner"}`
    : `<span class="live-dot offline"></span> Offline demo mode`;
}

/* ---------- Generic dialog (replaces prompt/alert) ---------- */
let lastFocus = null;
const rememberFocus = () => { if (!$("#dialogBackdrop") && !$("#modalBackdrop.show") && document.activeElement && document.activeElement !== document.body) lastFocus = document.activeElement; };
const restoreFocus = () => { const el = lastFocus; lastFocus = null; try { if (el && el.isConnected) el.focus(); } catch (_) { /* element gone */ } };
function dialog({ title, subtitle = "", fields = [], body = "", submit = "Save", onSubmit, danger = false }) {
  rememberFocus(); closeDialog(false);
  const wrap = document.createElement("div");
  wrap.className = "modal-backdrop show"; wrap.id = "dialogBackdrop";
  const inputs = fields.map(f => {
    const v = esc(f.value ?? "");
    if (f.type === "textarea") return `<label>${esc(f.label)}<textarea name="${f.name}" rows="3" placeholder="${esc(f.placeholder || "")}" ${f.required ? "required" : ""}>${v}</textarea></label>`;
    if (f.type === "select") return `<label>${esc(f.label)}<select name="${f.name}">${f.options.map(o => `<option value="${esc(o)}" ${o === f.value ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></label>`;
    return `<label>${esc(f.label)}<input name="${f.name}" value="${v}" placeholder="${esc(f.placeholder || "")}" ${f.required ? "required" : ""} autocomplete="off"></label>`;
  }).join("");
  wrap.innerHTML = `<section class="modal" role="dialog" aria-modal="true" aria-labelledby="dialogTitle"><div class="modal-head"><div><h2 id="dialogTitle">${esc(title)}</h2><p>${esc(subtitle)}</p></div><button class="icon-btn" type="button" data-close-dialog aria-label="Close dialog">${icon("x")}</button></div><form>${body}${inputs}<div class="modal-actions"><button type="button" class="btn secondary" data-close-dialog>${onSubmit ? "Cancel" : "Close"}</button>${onSubmit ? `<button class="btn ${danger ? "danger" : "primary"}" type="submit">${esc(submit)}</button>` : ""}</div></form></section>`;
  document.body.appendChild(wrap);
  wrap.addEventListener("click", e => { if (e.target === wrap || e.target.closest("[data-close-dialog]")) closeDialog(); });
  wrap.querySelector("form").addEventListener("submit", async e => {
    e.preventDefault();
    if (!onSubmit) return closeDialog();
    const values = Object.fromEntries(new FormData(e.target).entries());
    try { await onSubmit(values); closeDialog(); } catch (err) { toast(err.message || "Something went wrong"); }
  });
  refreshIcons();
  wrap.querySelector("input,textarea,select")?.focus();
}
function closeDialog(restore = true) { const el = $("#dialogBackdrop"); if (!el) return; el.remove(); if (restore) restoreFocus(); }
function confirmBox(title, message, action, label = "Confirm") {
  dialog({ title, subtitle: message, submit: label, danger: true, onSubmit: action });
}

/* ---------- Pages ---------- */
function activityItems(limit = 6) {
  if (!S.activity.length) return `<div class="empty-state">${icon("activity")}<b>No activity yet</b><span>Events appear here as your team works.</span></div>`;
  const tone = { clock: "background:#382e1d;color:#f2c36d", play: "background:#1c3555;color:#93c5fd", x: "background:#40262e;color:#f28c95", pause: "background:#40262e;color:#f28c95" };
  return S.activity.slice(0, limit).map(a => `<div class="activity-item"><span class="activity-icon" style="${tone[a.icon] || ""}">${icon(a.icon || "activity")}</span><div><b>${esc(a.title)}</b><small>${esc(a.detail || "")}</small></div><span class="activity-time">${timeAgo(a.createdAt)}</span></div>`).join("");
}
function employeeTable(list) {
  if (!list.length) return `<div class="empty-state">${icon("users")}<b>No employees found</b><span>Create your first AI employee.</span></div>`;
  return `<div class="table-wrap"><table class="data-table"><thead><tr><th>Employee</th><th>Department</th><th>AI model</th><th>Tasks</th><th>Status</th></tr></thead><tbody>${list.map(e => `<tr><td><div class="employee-name">${avatar(e.name)}<span>${esc(e.name)}<small class="muted" style="display:block;font-weight:400;margin-top:3px">${esc(e.role)}</small></span></div></td><td>${esc(e.department)}</td><td class="muted">${esc(e.model)}</td><td>${e.tasks}</td><td>${status(e.status)}</td></tr>`).join("")}</tbody></table></div>`;
}
function renderDashboard() {
  const maxCount = Math.max(1, S.employees.length);
  return `${heading("Company overview", "Monitor your AI workforce, projects and operations.", `<button class="btn primary" data-action="new-task">${icon("plus")} New task</button>`)}
<div class="stats-grid">${stat("AI employees", S.employees.length, `Across ${new Set(S.employees.map(e => e.department)).size} departments`, "users")}${stat("Active tasks", S.tasks.filter(t => t.status === "in-progress").length, "Currently executing", "activity")}${stat("Completed tasks", S.tasks.filter(t => t.status === "completed").length, "Across your workspace", "check-circle")}${stat("Pending approvals", S.approvals.length, "Requires your attention", "clipboard-check")}</div>
<div class="dashboard-grid"><section class="panel"><div class="panel-head"><div><h3>Department activity</h3><p>Workforce distribution and current capacity</p></div><button class="text-btn" data-page="departments">View departments →</button></div>${DEPARTMENTS.map((d, i) => { const count = S.employees.filter(e => e.department === d).length, working = S.employees.filter(e => e.department === d && e.status === "working").length; return `<div class="department-row"><div class="dept-line"><div class="dept-title"><span class="dept-symbol">${icon(DEPT_ICONS[i])}</span>${d}</div><span class="dept-meta">${count} employees · ${working} working</span></div><div class="bar"><span style="width:${Math.max(4, count / maxCount * 100)}%"></span></div></div>`; }).join("")}</section>
<section class="panel"><div class="panel-head"><div><h3>Recent activity</h3><p>Latest workforce updates</p></div><button class="text-btn" data-page="activity">View all →</button></div>${activityItems(5)}</section></div>
<section class="panel" style="margin-top:16px"><div class="panel-head"><div><h3>Employee directory</h3><p>Your AI employees</p></div><button class="text-btn" data-page="employees">Manage employees →</button></div>${employeeTable(S.employees.slice(0, 5))}</section>`;
}
function employeeFilterList() {
  const q = empQuery.toLowerCase();
  return S.employees.filter(e => (empFilter === "all" || (empFilter === "online" ? e.status === "online" : e.status === empFilter)) && (`${e.name} ${e.role} ${e.department}`).toLowerCase().includes(q));
}
function employeeCards(list) {
  return list.map(e => `<article class="employee-card"><div class="employee-card-top">${avatar(e.name)}<div><h3>${esc(e.name)}</h3><p>${esc(e.role)}</p></div><button class="card-more" title="Edit" data-edit="${e.id}" aria-label="Edit ${esc(e.name)}">${icon("ellipsis")}</button></div><p class="card-desc">${esc(e.instructions || "AI employee ready to receive assigned tasks.")}</p><div style="display:flex;justify-content:space-between;align-items:center"><span class="muted" style="font-size:9px">${esc(e.department)}</span>${status(e.status)}</div><div class="card-footer"><small>${esc(e.model)} · ${e.tasks} tasks</small><div class="mini-actions"><button title="Edit" data-edit="${e.id}" aria-label="Edit ${esc(e.name)}">${icon("pencil")}</button><button title="Pause or activate" data-toggle="${e.id}" aria-label="${e.status === "paused" ? "Activate" : "Pause"} ${esc(e.name)}">${icon(e.status === "paused" ? "play" : "pause")}</button></div></div></article>`).join("") || `<div class="empty-state"><b>No employees found</b><span>Try a different filter or search.</span></div>`;
}
function renderEmployees() {
  const chip = (key, label) => `<button class="btn secondary chip ${empFilter === key ? "active" : ""}" data-filter="${key}">${label}</button>`;
  return `${heading("AI employees", "Create, configure and manage your digital workforce.", `<button class="btn primary" data-action="add-employee">${icon("plus")} Add employee</button>`)}<div class="toolbar">${chip("all", "All employees")}${chip("working", "Working")}${chip("online", "Available")}${chip("paused", "Paused")}<div class="search-box">${icon("search")}<input id="employeeSearch" placeholder="Search employees..." value="${esc(empQuery)}"></div></div><div class="employee-grid" id="employeeGrid">${employeeCards(employeeFilterList())}</div>`;
}
function renderDepartments() {
  return `${heading("Departments", "Organize employees into specialized teams.")}<div class="department-grid">${DEPARTMENTS.map((d, i) => { const n = S.employees.filter(e => e.department === d).length; return `<article class="dept-card"><div class="dept-symbol">${icon(DEPT_ICONS[i], 20)}</div><h3>${d}</h3><p>${DEPT_INFO[d]}</p><div class="dept-number">${n}</div><small class="muted">AI employees</small><div class="card-footer" style="margin-top:15px"><small>Department workspace</small><button class="text-btn" data-dept="${d}">View team →</button></div></article>`; }).join("")}</div>`;
}
function projectStats(p) {
  const list = S.tasks.filter(t => t.project === p.name);
  const done = list.filter(t => t.status === "completed").length;
  return { total: list.length, progress: list.length ? Math.round(done / list.length * 100) : p.progress };
}
function renderProjects() {
  return `${heading("Projects", "Track initiatives, milestones and team progress.", `<button class="btn primary" data-action="new-project">${icon("plus")} New project</button>`)}<div class="project-grid">${S.projects.map(p => { const st = projectStats(p); return `<article class="project-card"><div style="display:flex;justify-content:space-between"><div class="dept-symbol">${icon("folder-kanban", 19)}</div><button class="card-more" title="Delete project" data-del-project="${p.id}" aria-label="Delete project ${esc(p.name)}">${icon("trash-2", 15)}</button></div><h3>${esc(p.name)}</h3><p>${esc(p.description)}</p><div class="project-progress"><div class="project-meta"><span>Overall progress</span><b>${st.progress}%</b></div><div class="bar" style="margin-top:8px"><span style="width:${st.progress}%"></span></div></div><div class="card-footer"><small>${st.total} tasks</small><span class="status ${st.progress === 100 ? "completed" : "in-progress"}">${st.progress === 100 ? "Completed" : "In progress"}</span></div></article>`; }).join("") || `<div class="empty-state"><b>No projects yet</b><span>Create one to get started.</span></div>`}</div>`;
}
function taskFilterList() {
  const q = taskQuery.toLowerCase();
  return S.tasks.filter(t => (taskFilter === "all" || t.status === taskFilter) && (`${t.title} ${t.project} ${t.assignee}`).toLowerCase().includes(q));
}
function taskCards(list) {
  return list.map(t => `<article class="task-card"><input type="checkbox" class="task-check" data-complete="${t.id}" ${t.status === "completed" ? "checked" : ""} aria-label="Mark complete"><div class="task-info"><b>${esc(t.title)}</b><small>${esc(t.project)} · Assigned to ${esc(t.assignee)} · ${esc(t.priority)} priority</small>${t.executionStatus === 'completed' && t.result ? `<details class="task-result"><summary>View employee deliverable</summary><div>${esc(t.result).replace(/\n/g, '<br>')}</div></details>` : t.executionStatus === 'failed' ? `<small class="danger-text">Execution failed: ${esc(t.executionError || 'Unknown error')}</small>` : ''}</div>${t.executionStatus === 'running' ? `<span class="status pending">Running…</span>` : `<button class="btn secondary task-run" data-run-task="${t.id}" ${t.executionStatus === 'completed' ? 'disabled' : ''}>${icon('play', 13)} ${t.executionStatus === 'completed' ? 'Done' : 'Run'}</button>`}<button class="status-btn" title="Advance status" data-advance="${t.id}">${status(t.status)}</button><button class="card-more" title="Delete task" data-del-task="${t.id}">${icon("trash-2", 15)}</button></article>`).join("") || `<div class="empty-state"><b>No tasks found</b></div>`;
}
function renderTasks() {
  const chip = (key, label) => `<button class="btn secondary chip ${taskFilter === key ? "active" : ""}" data-task-filter="${key}">${label}</button>`;
  return `${heading("Tasks", "Assign work, track execution and review deliverables.", `<button class="btn primary" data-action="new-task">${icon("plus")} Create task</button>`)}<div class="toolbar">${chip("all", "All")}${chip("pending", "Pending")}${chip("in-progress", "In progress")}${chip("completed", "Completed")}<div class="search-box">${icon("search")}<input id="taskSearch" placeholder="Search tasks..." value="${esc(taskQuery)}"></div></div><div class="task-list" id="taskList">${taskCards(taskFilterList())}</div>`;
}
function renderWorkflow() {
  if (!wfDraft) wfDraft = JSON.parse(JSON.stringify(S.workflow));
  const n = wfDraft.nodes;
  const nodeHtml = n.map((node, i) => `<div class="flow-node ${i === 0 ? "start" : i === n.length - 1 ? "end" : ""}"><b>${esc(node.title)}</b><small>${esc(node.detail)}</small><div class="node-tools"><button title="Move up" data-node-up="${i}" aria-label="Move step up" ${i === 0 ? "disabled" : ""}>${icon("arrow-up", 12)}</button><button title="Move down" data-node-down="${i}" aria-label="Move step down" ${i === n.length - 1 ? "disabled" : ""}>${icon("arrow-down", 12)}</button><button title="Edit" data-node-edit="${i}" aria-label="Edit step">${icon("pencil", 12)}</button><button title="Remove" data-node-del="${i}" aria-label="Remove step" ${n.length <= 2 ? "disabled" : ""}>${icon("x", 12)}</button></div></div>`).join(`<span class="flow-arrow">↓</span>`);
  return `${heading("Workflow builder", "Design how your AI employees collaborate.", `<button class="btn primary" data-action="run-workflow">${icon("play")} Run workflow</button>`)}<div class="panel" style="margin-bottom:14px"><div class="panel-head"><div><h3>${esc(wfDraft.name)}</h3><p>${n.length} nodes · Sequential execution</p></div><span class="status ${JSON.stringify(wfDraft) === JSON.stringify(S.workflow) ? "online" : "pending"}">${JSON.stringify(wfDraft) === JSON.stringify(S.workflow) ? "Saved" : "Unsaved changes"}</span></div><div class="workflow-canvas">${nodeHtml}</div></div><div class="panel"><h3 style="margin-top:0">Workflow controls</h3><p class="muted" style="font-size:11px">Add, reorder or edit steps, then save. Running the workflow creates one task per step on your Tasks board, assigned to the employee named in each step.</p><div class="toolbar" style="margin:15px 0 0"><button class="btn secondary" data-action="add-node">${icon("plus")} Add node</button><button class="btn secondary" data-action="rename-workflow">${icon("pencil")} Rename</button><button class="btn secondary" data-action="save-workflow">${icon("save")} Save workflow</button></div></div>`;
}
function chatBubble(m) {
  return m.role === "user" ? `<div class="chat-bubble user"><small>CEO · You</small>${esc(m.text)}</div>` : `<div class="chat-bubble"><small>Maya · Chief AI Officer</small>${esc(m.text).replace(/\n/g, "<br>")}</div>`;
}
function renderCommand() {
  const welcome = { role: "assistant", text: "Welcome to NEXUS AI. Tell me what you want your company to accomplish and I will route it to the right employee and create the task." };
  return `${heading("Command center", "Give instructions to your AI company and coordinate work.")}<div class="command-layout"><section class="panel chat-panel"><div class="panel-head"><div><h3>Company assistant</h3><p>Maya · Chief AI Officer</p></div><span class="status online">Ready</span></div><div class="chat-messages" id="chatMessages">${[welcome, ...S.chat].map(chatBubble).join("")}</div><form class="chat-input" id="chatForm"><input id="chatInput" placeholder="e.g. Build a landing page for our new product" autocomplete="off"><button aria-label="Send message">${icon("send")}</button></form></section><aside class="panel"><div class="panel-head"><h3>Company context</h3></div><div class="setting-row"><span>AI engine<small>${S.provider && S.provider !== "built-in" ? `${S.provider} · ${S.aiSelection?.model || "model selected"}` : "Built-in task planner"}</small></span><span class="status ${S.provider && S.provider !== "built-in" ? "online" : "pending"}">${S.provider && S.provider !== "built-in" ? "Live" : "Built-in"}</span></div><div class="setting-row"><span>AI employees<small>${S.employees.length} configured</small></span></div><div class="setting-row"><span>Open tasks<small>${S.tasks.filter(t => t.status !== "completed").length} in progress or pending</small></span></div><div class="setting-row"><span>Pending approvals<small>${S.approvals.length} requests</small></span></div><p class="muted" style="font-size:10px;line-height:1.6">Messages are sent to your NEXUS API. Choose a provider and model in Settings. Configure its API key on the server to use a live model.</p></aside></div>`;
}
function renderActivity() {
  return `${heading("Live activity", "A timeline of employee actions and company events.")}<section class="panel"><div class="panel-head"><h3>Recent company events</h3><span class="status online">${S.online ? "Live" : "Offline"}</span></div>${activityItems(40)}</section>`;
}
function renderApprovals() {
  return `${heading("Approval center", "Review actions that require CEO authorization.", `<button class="btn secondary" data-action="new-approval">${icon("plus")} New request</button>`)}<div class="panel"><div class="panel-head"><div><h3>Pending requests</h3><p>${S.approvals.length} items waiting for review</p></div></div>${S.approvals.map(a => `<article class="approval-card"><div style="display:flex;justify-content:space-between;gap:10px"><div><h3>${esc(a.title)}</h3><span class="muted" style="font-size:9px">${esc(a.type)} · Requested by ${esc(a.owner)}</span></div>${status("pending")}</div><p>${esc(a.detail)}</p><div class="approval-actions"><button class="btn secondary" data-reject="${a.id}">Reject</button><button class="btn primary" data-approve="${a.id}">Approve</button></div></article>`).join("") || `<div class="empty-state">${icon("check-circle")}<b>All caught up</b><span>No pending approvals.</span></div>`}</div>`;
}
function renderAnalytics() {
  const total = S.tasks.length, done = S.tasks.filter(t => t.status === "completed").length;
  const perDept = DEPARTMENTS.map(d => S.tasks.filter(t => { const e = S.employees.find(x => x.name === t.assignee); return e && e.department === d; }).length);
  const max = Math.max(1, ...perDept);
  const byStatus = ["pending", "in-progress", "completed"].map(s => [s, S.tasks.filter(t => t.status === s).length]);
  return `${heading("Analytics", "Understand workforce activity and AI operations.")}<div class="stats-grid">${stat("Tasks created", total, "In this workspace", "list-checks")}${stat("Completion rate", total ? Math.round(done / total * 100) + "%" : "—", "Across all projects", "check-circle")}${stat("Active employees", S.employees.filter(e => e.status !== "paused").length, "Available workforce", "users")}${stat("Open approvals", S.approvals.length, "Awaiting decision", "shield-check")}</div><div class="dashboard-grid"><div class="panel"><div class="panel-head"><h3>Task volume by department</h3><p>Based on task assignees</p></div>${DEPARTMENTS.map((d, i) => `<div class="department-row"><div class="dept-line"><span class="dept-title">${d}</span><span class="dept-meta">${perDept[i]} tasks</span></div><div class="bar"><span style="width:${Math.max(3, perDept[i] / max * 100)}%"></span></div></div>`).join("")}</div><div class="panel"><div class="panel-head"><h3>Tasks by status</h3></div>${byStatus.map(([s, n]) => `<div class="department-row"><div class="dept-line"><span class="dept-title">${status(s)}</span><span class="dept-meta">${n} tasks</span></div><div class="bar"><span style="width:${total ? Math.max(3, n / total * 100) : 3}%"></span></div></div>`).join("")}</div></div>`;
}
function renderAdminPanels() {
  if (currentUser?.role !== "admin") return "";
  return `<section class="panel"><div class="panel-head"><h3>AI provider API keys</h3><span class="status online">Admin only</span></div><p class="muted" style="font-size:11px">Keys are encrypted before database storage and are never returned to the browser.</p>${["openai","groq","gemini"].map(p=>`<div class="key-config"><label class="config-label">${p.toUpperCase()} API key<input id="key-${p}" type="password" autocomplete="new-password" placeholder="${S.aiProviders?.[p]?.configured?"Saved · enter a new key to replace":"Paste API key"}"></label><div class="toolbar"><button class="btn secondary" data-action="save-key" data-provider="${p}">Save key</button><button class="btn secondary" data-action="remove-key" data-provider="${p}">Remove</button><span class="status ${S.aiProviders?.[p]?.configured?"online":"pending"}">${S.aiProviders?.[p]?.configured?"Configured":"Not configured"}</span></div></div>`).join("")}</section><section class="panel"><div class="panel-head"><h3>Account management</h3><span class="status online">Administrator</span></div><form id="createUserForm" class="admin-user-form"><label class="config-label">Full name<input name="name" required maxlength="80"></label><label class="config-label">Email<input name="email" type="email" required></label><label class="config-label">Temporary password<input name="password" type="password" required minlength="12" autocomplete="new-password" placeholder="At least 12 characters"></label><button class="btn primary" type="submit">Create account</button></form><div id="adminUsers" class="admin-users">Loading accounts…</div></section>`;
}
function renderSettings() {
  const row = (key, label, sub) => `<div class="setting-row"><span>${label}<small>${sub}</small></span><input type="checkbox" class="toggle" data-setting="${key}" ${S.settings[key] ? "checked" : ""}></div>`;
  const providerOptions = [{id:"openai",name:"OpenAI"},{id:"groq",name:"Groq"},{id:"gemini",name:"Google Gemini"}];
  const provider = S.aiSelection?.provider || "openai", models = S.aiProviders?.[provider]?.models || ({openai:["gpt-4.1-mini","gpt-4.1","gpt-4o-mini"],groq:["llama-3.3-70b-versatile","llama-3.1-8b-instant","openai/gpt-oss-120b"],gemini:["gemini-2.5-flash","gemini-2.5-pro","gemini-2.0-flash"]}[provider]);
  return `${heading("Settings", "Configure your workspace, AI engine and appearance.")}<div class="settings-grid"><section class="panel"><div class="panel-head"><h3>Company preferences</h3></div>${row("autoAssign", "Automatic task assignment", "Maya turns Command Center requests into tasks.")}${row("requireApproval", "Require CEO approval for external actions", "Pause sensitive actions until approved.")}${row("notifications", "Real-time notifications", "Show approvals and activity in the notification bell.")}${row("parallel", "Allow parallel execution", "Run independent tasks simultaneously.")}</section><section class="panel"><div class="panel-head"><h3>AI provider & model</h3></div><label class="config-label">Provider<select id="aiProvider">${providerOptions.map(p=>`<option value="${p.id}" ${provider===p.id?"selected":""}>${p.name}${S.aiProviders?.[p.id]?.configured?" · Connected":" · Key required"}</option>`).join("")}</select></label><label class="config-label">Model<select id="aiModel">${models.map(m=>`<option value="${esc(m)}" ${S.aiSelection?.model===m?"selected":""}>${esc(m)}</option>`).join("")}</select></label><button class="btn secondary" data-action="refresh-models" data-provider="${provider}">↻ Refresh latest models</button><p class="muted" style="font-size:10px;line-height:1.6">Models load from the provider's live catalogue. API keys are configured below by the administrator.</p><div class="setting-row"><span>API status<small>${S.aiProviders?.[provider]?.configured?"Key detected on server":"Provider key not configured"}</small></span><span class="status ${S.aiProviders?.[provider]?.configured?"online":"pending"}">${S.aiProviders?.[provider]?.configured?"Ready":"Setup needed"}</span></div><div class="setting-row"><span>Storage<small>${S.online ? "Server database" : "Browser only"}</small></span><span class="status ${S.online ? "online" : "pending"}">${S.online ? "API connected" : "Offline demo"}</span></div></section><section class="panel"><div class="panel-head"><h3>Workspace tools</h3></div><div class="toolbar"><button class="btn secondary" data-action="provider-info">Provider setup guide</button><button class="btn secondary danger-text" data-action="reset-data">${icon("rotate-ccw")} Reset demo data</button></div></section>${renderAdminPanels()}</div>`;
}

const officeSpots = [{ x: 13, y: 33 }, { x: 31, y: 33 }, { x: 13, y: 74 }, { x: 31, y: 74 }, { x: 56, y: 31 }, { x: 84, y: 31 }, { x: 56, y: 80 }, { x: 84, y: 82 }];
// Office character sprites: 4x4 sheets (rows: down, up, left, right · 4 walk frames per row), see /sprites.
const OFFICE_SPRITES = ["dev", "bun", "phones", "glasses"];
const OFFICE_SPRITE_BY_NAME = { maya: "bun", alex: "dev", ethan: "phones", sofia: "glasses" };
const OFFICE_DIRS = { down: 0, up: 1, left: 2, right: 3 };
const officeSpriteFor = e => OFFICE_SPRITE_BY_NAME[String(e.name || "").toLowerCase()] || OFFICE_SPRITES[Math.abs(Number(e.id) || 0) % OFFICE_SPRITES.length];
const officeMotion = {}; // employee id -> { x, y, dir, walking } so positions survive re-renders
function renderOffice() {
  const people = S.employees.map((e, i) => {
    const spot = officeSpots[i % officeSpots.length], roaming = e.status === "working";
    const m = officeMotion[e.id] || {};
    const x = m.x ?? spot.x + (roaming ? ((i % 2) * 2 - 1) * 3 : 0), y = m.y ?? spot.y + (roaming ? ((i % 3) - 1) * 2 : 0);
    const dir = roaming && m.dir ? m.dir : "down", walking = roaming && m.walking;
    const action = e.status === "working" ? "Working at computer" : e.status === "paused" ? "Away from desk" : e.status === "idle" ? "Taking a break" : "At workstation";
    return `<button class="office-person ${roaming ? "is-working" : ""} ${e.status === "paused" ? "is-away" : ""}" style="--x:${x}%;--y:${y}%;--delay:${(i * .7) % 4}s" data-office-employee="${e.id}" data-home-x="${spot.x}" data-home-y="${spot.y}" title="${esc(e.name)} — ${action}"><span class="person-sprite ${walking ? "is-walking" : ""}" data-dir="${dir}" style="--row:${OFFICE_DIRS[dir]};background-image:url(/sprites/office-${officeSpriteFor(e)}.png)" role="img" aria-label="${esc(e.name)}"></span><span class="person-label">${esc(e.name)}</span><span class="person-state">${roaming ? "● Working" : e.status === "paused" ? "Away" : "● Online"}</span></button>`;
  }).join("");
  const desk = `<div class="desk desk-one"><span class="monitor"></span><span class="keyboard"></span><span class="chair"></span></div>`;
  const desk2 = desk.replace("desk-one", "desk-two");
  return `${heading("Virtual office", "A live-style view of your AI workforce inside their digital workspace.", `<button class="btn secondary" data-action="office-tour">${icon("map")} Office tour</button>`)}
<div class="office-toolbar"><div class="office-live"><span class="live-dot"></span><b>Office is open</b><small>${S.employees.length} employees</small></div><div class="office-legend"><span><i class="legend-dot working-dot"></i> Working</span><span><i class="legend-dot online-dot"></i> Available</span><span><i class="legend-dot away-dot"></i> Away</span></div></div>
<section class="virtual-office"><div class="office-ceiling-label">NEXUS HQ <span>FLOOR 01 · DIGITAL WORKSPACE</span></div><div class="office-floor">
<div class="office-zone dev-zone"><div class="zone-title">${icon("code", 14)} DEVELOPMENT <small>BUILD LAB</small></div>${desk}${desk2}</div>
<div class="office-zone design-zone"><div class="zone-title">${icon("palette", 14)} DESIGN STUDIO <small>CREATIVE</small></div>${desk}${desk2}</div>
<div class="office-zone research-zone"><div class="zone-title">${icon("search", 14)} RESEARCH <small>INSIGHTS</small></div>${desk}</div>
<div class="office-zone qa-zone"><div class="zone-title">${icon("shield-check", 14)} QA LAB <small>TESTING</small></div>${desk}</div>
<div class="office-zone lounge-zone"><div class="zone-title">${icon("coffee", 14)} LOUNGE <small>BREAK AREA</small></div><div class="sofa"></div><div class="coffee-table"></div><div class="plant plant-one">✦</div></div>
<div class="office-zone meeting-zone"><div class="zone-title">${icon("presentation", 14)} MEETING ROOM <small>TEAM SYNC</small></div><div class="meeting-table"></div><div class="meeting-screen"></div></div>
${people}<div class="office-door">ENTRANCE</div></div><div class="office-footer"><span>${icon("monitor", 13)} Employees use virtual workstations</span><span>${icon("move", 13)} Select an employee to inspect them</span></div></section>
<div class="office-bottom-grid"><section class="panel"><div class="panel-head"><div><h3>Who's in the office</h3><p>Select an employee in the office to view their role.</p></div><span class="status online">Open</span></div>${employeeTable(S.employees)}</section><section class="panel"><div class="panel-head"><h3>Office activity</h3></div>${activityItems(5)}</section></div>`;
}


function renderStudio() {
  const employeeOptions = S.employees.filter(e => e.name !== 'Maya' && e.status !== 'paused').map(e => `<label class="setting-row"><span>${esc(e.name)}<small>${esc(e.role)}</small></span><input type="checkbox" name="employeeIds" value="${e.id}" ${['Alex','Sofia','Noah'].includes(e.name) ? 'checked' : ''}></label>`).join('');
  const artifacts = (S.artifacts || []).map(a => `<div class="admin-user"><span><b>${esc(a.name)}</b><small>${Math.max(1, Math.round((a.size || 0)/1024))} KB · ${new Date(a.createdAt).toLocaleString()}</small></span><button class="btn secondary" data-download-artifact="${esc(a.id)}">Download</button></div>`).join('') || '<p class="muted">Generated files will appear here.</p>';
  const runs = (S.agentRuns || []).slice(0,8).map(r => `<div class="admin-user"><span><b>${esc(r.title)}</b><small>${esc(r.status)} · ${(r.steps || []).filter(s=>s.status==='completed').length}/${(r.steps || []).length} agents completed</small></span>${r.artifactId ? `<button class="btn secondary" data-download-artifact="${esc(r.artifactId)}">Report</button>` : ''}</div>`).join('') || '<p class="muted">No agent runs yet.</p>';
  return `${heading('AI Studio', 'Build software, execute code in a remote sandbox, research the web and coordinate your AI workforce.')}<div class="settings-grid">
  <section class="panel"><div class="panel-head"><h3>${icon('code',18)} Autonomous developer</h3><span class="status online">Project builder</span></div><p class="muted">Describe an application. The selected AI provider generates a project with source files and a README, then packages it as a ZIP.</p><form id="developerForm"><label class="config-label">Project brief<textarea name="prompt" rows="5" required placeholder="Build a responsive task tracker with HTML, CSS and JavaScript..."></textarea></label><button class="btn primary" type="submit">${icon('wand-sparkles')} Build project ZIP</button></form><div id="developerResult" class="muted" style="margin-top:12px"></div></section>
  <section class="panel"><div class="panel-head"><h3>${icon('terminal',18)} Code sandbox</h3><span class="status online">Remote isolated runtime</span></div><p class="muted">Code runs on the Piston sandbox service, not inside the NEXUS server. Do not submit secrets.</p><form id="sandboxForm"><label class="config-label">Language<select name="language"><option value="python">Python</option><option value="javascript">JavaScript</option><option value="typescript">TypeScript</option><option value="cpp">C++</option><option value="c">C</option><option value="java">Java</option></select></label><label class="config-label">Source code<textarea name="code" rows="7" required spellcheck="false" placeholder="print('Hello from NEXUS')"></textarea></label><label class="config-label">Standard input (optional)<textarea name="stdin" rows="2"></textarea></label><button class="btn primary" type="submit">${icon('play')} Run in sandbox</button></form><pre id="sandboxResult" class="task-result" style="white-space:pre-wrap;overflow:auto"></pre></section>
  <section class="panel"><div class="panel-head"><h3>${icon('globe',18)} Internet research</h3><span class="status pending">Tavily required</span></div><p class="muted">Search the web and receive source links and excerpts. Configure TAVILY_API_KEY in Vercel.</p><form id="researchForm"><label class="config-label">Research question<input name="query" required placeholder="Compare current web framework options..."></label><button class="btn primary" type="submit">${icon('search')} Research web</button></form><div id="researchResult" style="margin-top:12px"></div></section>
  <section class="panel"><div class="panel-head"><h3>${icon('users',18)} Multi-agent delegation</h3><span class="status online">Sequential team</span></div><p class="muted">Each employee receives the brief and the previous employee's handoff. A final report is created. When approval is enabled, the report waits in Approvals.</p><form id="agentForm"><label class="config-label">Assignment title<input name="title" required placeholder="Launch a new product website"></label><label class="config-label">Team brief<textarea name="brief" rows="4" required placeholder="Describe the outcome, constraints and expected deliverables..."></textarea></label><div class="config-label">Choose employees${employeeOptions}</div><button class="btn primary" type="submit">${icon('workflow')} Run AI team</button></form></section>
  <section class="panel"><div class="panel-head"><h3>${icon('activity',18)} Agent run monitor</h3><button class="btn secondary" data-action="refresh-studio">Refresh</button></div><div id="agentRuns">${runs}</div></section>
  <section class="panel"><div class="panel-head"><h3>${icon('folder-down',18)} Generated deliverables</h3><button class="btn secondary" data-action="refresh-studio">Refresh</button></div><div id="studioArtifacts">${artifacts}</div></section>
  </div>`;
}

const renderers = { studio: renderStudio, dashboard: renderDashboard, office: renderOffice, employees: renderEmployees, departments: renderDepartments, projects: renderProjects, tasks: renderTasks, workflow: renderWorkflow, command: renderCommand, activity: renderActivity, approvals: renderApprovals, analytics: renderAnalytics, settings: renderSettings };
const pageNames = { studio: "AI Studio", dashboard: "Dashboard", employees: "Employees", departments: "Departments", projects: "Projects", tasks: "Tasks", workflow: "Workflow Builder", command: "Command Center", activity: "Live Activity", approvals: "Approvals", analytics: "Analytics", settings: "Settings", office: "Virtual Office" };
function render(page = currentPage) {
  if (page !== "workflow") wfDraft = null;
  currentPage = renderers[page] ? page : "dashboard";
  $("#crumb").textContent = pageNames[currentPage];
  $("#pageContent").innerHTML = renderers[currentPage]();
  $$(".nav-link").forEach(b => b.classList.toggle("active", b.dataset.page === currentPage));
  $("#employeeNavCount").textContent = S.employees.length;
  $("#approvalNavCount").textContent = S.approvals.length;
  const bell = $("#bellDot"); if (bell) bell.style.display = S.settings.notifications && S.approvals.length ? "block" : "none";
  updateStatusPill();
  const total = S.tasks.length, done = S.tasks.filter(t => t.status === "completed").length, pct = total ? Math.round(done / total * 100) : 0;
  $("#sidebarPct").textContent = `${pct}%`; $("#sidebarBar").style.width = `${pct}%`;
  $("#sidebarCount").textContent = `${done} of ${total} tasks completed`;
  if (currentUser) {
    const initials = (currentUser.name || currentUser.email || "?").split(/\s+/).filter(Boolean).map(w => w[0]).join("").slice(0, 2).toUpperCase();
    $("#profileAvatar").textContent = initials; $("#topAvatar").textContent = initials; $("#topAvatar").title = currentUser.name || currentUser.email;
    $("#profileName").textContent = currentUser.name || currentUser.email;
    $("#profileRole").textContent = currentUser.role === "admin" ? "Administrator" : "Team member";
  }
  const box = $("#chatMessages"); if (box) box.scrollTop = box.scrollHeight;
  refreshIcons();
  window.scrollTo({ top: 0 });
}

/* ---------- Employee modal (static markup in index.html) ---------- */
function openEmployeeModal(emp = null) {
  rememberFocus();
  $("#employeeForm").reset();
  $("#employeeId").value = emp?.id || "";
  $("#employeeName").value = emp?.name || "";
  $("#employeeRole").value = emp?.role || "";
  $("#employeeDepartment").value = emp?.department || "Development";
  $("#employeeModel").value = emp?.model || "GPT-4.1";
  $("#employeeInstructions").value = emp?.instructions || "";
  $("#modalTitle").textContent = emp ? "Edit employee" : "Add AI employee";
  $("#modalSubtitle").textContent = emp ? "Update employee profile and configuration." : "Create a new member of your AI workforce.";
  $("#deleteEmployee").style.display = emp ? "" : "none";
  $("#modalBackdrop").classList.add("show");
  $("#employeeName").focus();
}
function closeModal() { const el = $("#modalBackdrop"); if (!el.classList.contains("show")) return; el.classList.remove("show"); restoreFocus(); }

/* ---------- Actions ---------- */
const assigneeNames = () => S.employees.filter(e => e.status !== "paused").map(e => e.name);
function newTaskDialog() {
  dialog({ title: "Create task", subtitle: "Assign work to an AI employee.", submit: "Create task", fields: [
    { name: "title", label: "Task title", required: true, placeholder: "e.g. Draft the launch announcement" },
    { name: "project", label: "Project", type: "select", options: ["General", ...S.projects.map(p => p.name)], value: "General" },
    { name: "assignee", label: "Assignee", type: "select", options: assigneeNames().length ? assigneeNames() : ["Maya"], value: assigneeNames()[0] },
    { name: "priority", label: "Priority", type: "select", options: ["Low", "Medium", "High"], value: "Medium" }
  ], onSubmit: async v => { await createRecord("tasks", { title: v.title.trim(), project: v.project, assignee: v.assignee, priority: v.priority, status: "pending" }, "plus", r => `New task: ${r.title}`); render("tasks"); toast("Task created"); } });
}
function newProjectDialog() {
  dialog({ title: "New project", subtitle: "Create a company initiative.", submit: "Create project", fields: [
    { name: "name", label: "Project name", required: true, placeholder: "e.g. Mobile app" },
    { name: "description", label: "Description", type: "textarea", placeholder: "What is this project about?" }
  ], onSubmit: async v => { const colors = ["purple", "blue", "green"]; await createRecord("projects", { name: v.name.trim(), description: v.description.trim() || "New company project.", progress: 0, color: colors[S.projects.length % 3] }, "folder-kanban", r => `Project created: ${r.name}`); render("projects"); toast("Project created"); } });
}
function newApprovalDialog() {
  dialog({ title: "New approval request", subtitle: "Ask for CEO sign-off on an action.", submit: "Submit request", fields: [
    { name: "title", label: "Title", required: true, placeholder: "e.g. Approve launch budget" },
    { name: "detail", label: "Details", type: "textarea" },
    { name: "owner", label: "Requested by", type: "select", options: S.employees.map(e => e.name), value: S.employees[0]?.name },
    { name: "type", label: "Type", type: "select", options: ["Design review", "Code change", "Deliverable", "General"], value: "General" }
  ], onSubmit: async v => { await createRecord("approvals", { title: v.title.trim(), detail: v.detail.trim(), owner: v.owner, type: v.type }, "clock", r => `Approval requested: ${r.title}`); render("approvals"); toast("Request submitted"); } });
}
function nodeDialog(index = null) {
  const node = index === null ? { title: "", detail: "" } : wfDraft.nodes[index];
  dialog({ title: index === null ? "Add node" : "Edit node", subtitle: "Name the step, e.g. “Sofia · Designer”, so tasks go to the right employee.", submit: "Save node", fields: [
    { name: "title", label: "Step title", required: true, value: node.title, placeholder: "e.g. Ava · Marketing" },
    { name: "detail", label: "What happens in this step", value: node.detail, placeholder: "e.g. Write launch copy" }
  ], onSubmit: v => {
    const entry = { title: v.title.trim(), detail: v.detail.trim() };
    if (index === null) wfDraft.nodes.splice(wfDraft.nodes.length - 1, 0, { id: Date.now(), type: "step", ...entry });
    else wfDraft.nodes[index] = { ...wfDraft.nodes[index], ...entry };
    render("workflow");
  } });
}
async function saveWorkflow() {
  if (S.online) {
    try { S.workflow = await api("/workflow", { method: "PUT", body: wfDraft }); await refreshActivity(); }
    catch (e) { goOffline(e); if (S.online) throw e; }
  }
  if (!S.online) { S.workflow = JSON.parse(JSON.stringify(wfDraft)); S.workflow.nodes.forEach((n, i) => { n.type = i === 0 ? "start" : i === S.workflow.nodes.length - 1 ? "end" : "step"; }); localActivity("workflow", "Workflow saved", S.workflow.name); }
  wfDraft = JSON.parse(JSON.stringify(S.workflow)); persist();
}
async function runWorkflow() {
  if (JSON.stringify(wfDraft) !== JSON.stringify(S.workflow)) await saveWorkflow();
  let created;
  if (S.online) {
    try { created = (await api("/workflow/run", { method: "POST" })).created; S.tasks.push(...created); await refreshActivity(); }
    catch (e) { goOffline(e); }
  }
  if (!created) {
    const steps = S.workflow.nodes.filter(n => n.type === "step");
    created = steps.map((n, i) => { const owner = S.employees.find(e => n.title.toLowerCase().includes(e.name.toLowerCase())); return { id: nextId(S.tasks) + i, title: `${S.workflow.name}: ${n.detail || n.title}`, project: "Workflow runs", assignee: owner ? owner.name : "Maya", status: i === 0 ? "in-progress" : "pending", priority: "Medium" }; });
    S.tasks.push(...created); localActivity("play", `Workflow started: ${S.workflow.name}`, `${created.length} tasks created`);
  }
  persist(); toast(`Workflow started — ${created.length} tasks created`); render("tasks");
}

/* Offline chat planner (mirrors the server fallback) */
function offlineChat(message) {
  const keys = { Development: ["code", "build", "app", "website", "site", "api", "bug", "develop", "database"], Design: ["design", "logo", "brand", "ui", "ux", "layout"], Research: ["research", "analy", "competitor", "market"], "Quality Assurance": ["test", "qa", "quality", "review"], Marketing: ["marketing", "campaign", "launch", "social", "seo", "copy"], Operations: ["document", "docs", "process", "plan", "report"] };
  const lower = message.toLowerCase();
  const dept = Object.entries(keys).map(([d, w]) => [d, w.filter(x => lower.includes(x)).length]).sort((a, b) => b[1] - a[1])[0];
  const pool = S.employees.filter(e => e.status !== "paused");
  const match = dept && dept[1] ? pool.filter(e => e.department === dept[0]) : [];
  const who = (match.length ? match : pool).sort((a, b) => a.tasks - b.tasks)[0];
  if (!who) return { reply: "No employee is available right now. Activate someone and try again.", task: null };
  return { reply: `I routed this to ${who.name} (${who.role}) and created a task for it. Connect the API for full AI planning.`, task: { title: message.slice(0, 80), project: "General", assignee: who.name, status: "pending", priority: "Medium" } };
}
async function sendChat(message) {
  const box = $("#chatMessages");
  box.insertAdjacentHTML("beforeend", chatBubble({ role: "user", text: message }) + `<div class="chat-bubble typing" id="typing"><small>Maya · Chief AI Officer</small>Thinking…</div>`);
  box.scrollTop = box.scrollHeight;
  let result;
  if (S.online) {
    try { result = await api("/chat", { method: "POST", body: { message, provider: S.aiSelection?.provider, model: S.aiSelection?.model } }); if (result.task) S.tasks.push(result.task); await refreshActivity(); }
    catch (e) { goOffline(e); }
  }
  if (!result) {
    result = offlineChat(message);
    if (result.task && S.settings.autoAssign) { result.task = { id: nextId(S.tasks), ...result.task }; S.tasks.push(result.task); localActivity("users", `Maya assigned a task to ${result.task.assignee}`, result.task.title); } else result.task = null;
  }
  S.chat.push({ role: "user", text: message }, { role: "assistant", text: result.reply });
  S.chat = S.chat.slice(-50); persist();
  $("#typing")?.remove();
  box.insertAdjacentHTML("beforeend", chatBubble({ role: "assistant", text: result.reply }) + (result.task ? `<div class="chat-bubble task-note"><small>Task created</small>${esc(result.task.title)} → ${esc(result.task.assignee)}</div>` : ""));
  box.scrollTop = box.scrollHeight;
  const sideSub = $$(".setting-row small"); void sideSub;
}

function openNotifications(anchor) {
  const existing = $("#notifPanel");
  if (existing) return existing.remove();
  const panel = document.createElement("div");
  panel.className = "popover"; panel.id = "notifPanel";
  const approvals = S.settings.notifications ? S.approvals.slice(0, 3).map(a => `<button class="pop-item" data-page="approvals"><span class="activity-icon" style="background:#382e1d;color:#f2c36d">${icon("clock")}</span><div><b>${esc(a.title)}</b><small>Waiting for your approval</small></div></button>`).join("") : "";
  const recent = S.activity.slice(0, 4).map(a => `<div class="pop-item"><span class="activity-icon">${icon(a.icon || "activity")}</span><div><b>${esc(a.title)}</b><small>${timeAgo(a.createdAt)}</small></div></div>`).join("");
  panel.innerHTML = `<div class="pop-head">Notifications</div>${approvals}${recent || `<div class="pop-empty">Nothing new</div>`}`;
  document.body.appendChild(panel);
  const r = anchor.getBoundingClientRect();
  panel.style.top = `${r.bottom + 8}px`; panel.style.right = `${Math.max(12, window.innerWidth - r.right)}px`;
  refreshIcons();
}
function openProfileMenu(anchor) {
  const existing = $("#profilePanel");
  if (existing) return existing.remove();
  const panel = document.createElement("div");
  panel.className = "popover"; panel.id = "profilePanel";
  panel.innerHTML = `<button class="pop-item" data-page="settings"><span class="activity-icon">${icon("settings")}</span><div><b>Settings</b><small>Workspace preferences</small></div></button>${currentUser?.role === "admin" ? `<button class="pop-item" data-action="reset-data"><span class="activity-icon" style="background:#40262e;color:#f28c95">${icon("rotate-ccw")}</span><div><b>Reset demo data</b><small>Restore starter workspace</small></div></button>` : ""}<button class="pop-item" data-action="logout"><span class="activity-icon">${icon("log-out")}</span><div><b>Sign out</b><small>End this session</small></div></button>`;
  document.body.appendChild(panel);
  const r = anchor.getBoundingClientRect();
  panel.style.left = `${r.left}px`; panel.style.bottom = `${window.innerHeight - r.top + 8}px`; panel.style.top = "auto";
  refreshIcons();
}
function closePopovers() { $("#notifPanel")?.remove(); $("#profilePanel")?.remove(); }

async function runAction(action, source = null) {
  if (action === "refresh-studio") { const [runs, artifacts] = await Promise.all([api("/agents/runs"), api("/artifacts")]); S.agentRuns = runs; S.artifacts = artifacts; render("studio"); return; }
  if (action === "add-employee") openEmployeeModal();
  else if (action === "new-task") newTaskDialog();
  else if (action === "new-project") newProjectDialog();
  else if (action === "new-approval") newApprovalDialog();
  else if (action === "run-workflow") await runWorkflow();
  else if (action === "save-workflow") { await saveWorkflow(); toast("Workflow saved"); render("workflow"); }
  else if (action === "add-node") nodeDialog();
  else if (action === "rename-workflow") dialog({ title: "Rename workflow", fields: [{ name: "name", label: "Workflow name", required: true, value: wfDraft.name }], onSubmit: v => { wfDraft.name = v.name.trim(); render("workflow"); } });
  else if (action === "office-tour") toast("Welcome to NEXUS HQ. Select an employee to inspect their workstation.");
  else if (action === "provider-info") dialog({ title: "Connect an AI provider", subtitle: "Server-side setup", body: `<p class="muted" style="font-size:12px;line-height:1.7">1. In Vercel (Project Settings → Environment Variables) or your local <code>.env</code>, set <code>OPENAI_API_KEY</code>.<br>2. Optionally set <code>OPENAI_MODEL</code> and <code>OPENAI_BASE_URL</code> for any OpenAI-compatible provider.<br>3. Redeploy or restart. Command Center will switch from the built-in planner to your model automatically.<br><br>Keys stay on the server and are never exposed to the browser.</p>` });
  else if (action === "save-key") { const provider = source?.dataset.provider; const field = document.getElementById(`key-${provider}`); if (!field?.value.trim()) return toast("Enter an API key first"); await api(`/admin/ai-keys/${provider}`, { method: "PUT", body: { apiKey: field.value.trim() } }); field.value = ""; const data = await api("/bootstrap"); S.aiProviders = data.aiProviders; render("settings"); toast(`${provider} key saved securely`); }
  else if (action === "remove-key") { const provider = source?.dataset.provider; await api(`/admin/ai-keys/${provider}`, { method: "DELETE" }); const data = await api("/bootstrap"); S.aiProviders = data.aiProviders; render("settings"); toast(`${provider} key removed`); }
  else if (action === "refresh-models") { const provider = source?.dataset.provider; const data = await api(`/ai/models/${provider}`); S.aiProviders[provider] = { ...(S.aiProviders[provider] || {}), configured: true, models: data.models }; if (!data.models.includes(S.aiSelection?.model)) S.aiSelection.model = data.models[0] || ""; render("settings"); toast(`${data.models.length} models loaded`); }
  else if (action === "logout") { try { await api("/auth/logout", { method: "POST" }); } catch (_) { /* token is dropped locally either way */ } localStorage.removeItem(AUTH_KEY); authToken = ""; location.reload(); }
  else if (action === "delete-user") { const id = source?.dataset.userId; confirmBox("Remove account?", "This user will no longer be able to sign in.", async () => { await api(`/admin/users/${id}`, { method: "DELETE" }); await loadAdminUsers(); toast("Account removed"); }, "Remove"); }
  else if (action === "reset-data") confirmBox("Reset workspace data?", "This restores the starter employees, tasks, projects and approvals. User accounts, AI keys and the audit log are kept. This cannot be undone.", async () => {
    await api("/reset", { method: "POST" });
    const data = await api("/bootstrap");
    Object.assign(S, data, { online: true, provider: data.aiProvider, aiProviders: data.aiProviders || {}, agentRuns: data.agentRuns || [], artifacts: data.artifacts || [] });
    wfDraft = null; render(); toast("Workspace data restored");
  }, "Reset");
}

/* ---------- Events ---------- */
document.addEventListener("click", async e => {
  const t = e.target;
  if (!t.closest(".popover") && !t.closest("[data-bell]") && !t.closest("[data-profile-more]")) closePopovers();
  try {
    const bell = t.closest("[data-bell]"); if (bell) return openNotifications(bell);
    const more = t.closest("[data-profile-more]"); if (more) return openProfileMenu(more);
    const download = t.closest("[data-download-artifact]"); if (download) { const response = await fetch(`/api/artifacts/${encodeURIComponent(download.dataset.downloadArtifact)}/download`, { headers: authToken ? { Authorization: `Bearer ${authToken}` } : {} }); if (!response.ok) throw new Error("Artifact download failed"); const blob = await response.blob(); const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = S.artifacts.find(x => x.id === download.dataset.downloadArtifact)?.name || "nexus-deliverable"; a.click(); URL.revokeObjectURL(url); return; }
    const nav = t.closest("[data-page]"); if (nav) { closePopovers(); render(nav.dataset.page); if (nav.dataset.page === "settings") loadAdminUsers(); $("#sidebar").classList.remove("open"); return; }
    const edit = t.closest("[data-edit]"); if (edit) return openEmployeeModal(S.employees.find(x => x.id == edit.dataset.edit));
    const tog = t.closest("[data-toggle]");
    if (tog) { const emp = S.employees.find(x => x.id == tog.dataset.toggle); await updateRecord("employees", emp.id, { status: emp.status === "paused" ? "online" : "paused" }, ["pause", x => `${x.name} is now ${x.status}`]); render(); return toast("Employee status updated"); }
    const act = t.closest("[data-action]"); if (act) { closePopovers(); return await runAction(act.dataset.action, act); }
    const person = t.closest("[data-office-employee]");
    if (person) { const emp = S.employees.find(x => x.id == person.dataset.officeEmployee); if (emp) dialog({ title: `${emp.name} · ${emp.role}`, subtitle: `${emp.department} department`, body: `<div class="setting-row"><span>Status</span>${status(emp.status)}</div><div class="setting-row"><span>AI model</span><b>${esc(emp.model)}</b></div><div class="setting-row"><span>Tasks handled</span><b>${emp.tasks}</b></div><p class="muted" style="font-size:12px;line-height:1.6">${esc(emp.instructions || "No custom instructions.")}</p>` }); return; }
    const ap = t.closest("[data-approve]"); if (ap) { await decideApproval(ap.dataset.approve, "approved"); render(); return toast("Approved"); }
    const rj = t.closest("[data-reject]"); if (rj) { await decideApproval(rj.dataset.reject, "rejected"); render(); return toast("Request rejected"); }
    const dept = t.closest("[data-dept]"); if (dept) { empQuery = dept.dataset.dept; empFilter = "all"; return render("employees"); }
    const f = t.closest("[data-filter]"); if (f) { empFilter = f.dataset.filter; return render("employees"); }
    const tf = t.closest("[data-task-filter]"); if (tf) { taskFilter = tf.dataset.taskFilter; return render("tasks"); }
    const runTask = t.closest("[data-run-task]");
    if (runTask) {
      if (!S.online) return toast("Connect the NEXUS API and configure an AI provider to execute tasks.");
      const taskId = runTask.dataset.runTask; runTask.disabled = true; runTask.textContent = "Running…";
      try {
        const updated = await api(`/tasks/${taskId}/run`, { method: "POST" });
        const i = S.tasks.findIndex(x => x.id == taskId); if (i >= 0) S.tasks[i] = updated;
        persist(); render("tasks"); toast("Employee delivered the task result");
      } catch (err) {
        try { const latest = await api("/tasks"); const i = S.tasks.findIndex(x => x.id == taskId); const saved = latest.find(x => x.id == taskId); if (i >= 0 && saved) S.tasks[i] = saved; persist(); render("tasks"); }
        catch (_) { runTask.disabled = false; runTask.innerHTML = `${icon("play", 13)} Run`; refreshIcons(); }
        toast(err.message || "Task execution failed");
      }
      return;
    }
    const adv = t.closest("[data-advance]");
    if (adv) { const task = S.tasks.find(x => x.id == adv.dataset.advance); const order = ["pending", "in-progress", "completed"]; await updateRecord("tasks", task.id, { status: order[(order.indexOf(task.status) + 1) % 3] }, ["play", x => `${x.assignee} updated a task`, x => x.title]); return render("tasks"); }
    const dt = t.closest("[data-del-task]"); if (dt) { const task = S.tasks.find(x => x.id == dt.dataset.delTask); return confirmBox("Delete task?", task.title, async () => { await deleteRecord("tasks", task.id, x => `Task deleted: ${x.title}`); render("tasks"); toast("Task deleted"); }, "Delete"); }
    const dp = t.closest("[data-del-project]"); if (dp) { const p = S.projects.find(x => x.id == dp.dataset.delProject); return confirmBox("Delete project?", `“${p.name}” will be removed. Its tasks stay on the Tasks board.`, async () => { await deleteRecord("projects", p.id, x => `Project deleted: ${x.name}`); render("projects"); toast("Project deleted"); }, "Delete"); }
    const nu = t.closest("[data-node-up]"), nd = t.closest("[data-node-down]"), ne = t.closest("[data-node-edit]"), nx = t.closest("[data-node-del]");
    if (nu) { const i = +nu.dataset.nodeUp; [wfDraft.nodes[i - 1], wfDraft.nodes[i]] = [wfDraft.nodes[i], wfDraft.nodes[i - 1]]; return render("workflow"); }
    if (nd) { const i = +nd.dataset.nodeDown; [wfDraft.nodes[i + 1], wfDraft.nodes[i]] = [wfDraft.nodes[i], wfDraft.nodes[i + 1]]; return render("workflow"); }
    if (ne) return nodeDialog(+ne.dataset.nodeEdit);
    if (nx) { wfDraft.nodes.splice(+nx.dataset.nodeDel, 1); return render("workflow"); }
  } catch (err) { toast(err.message || "Something went wrong"); }
});
document.addEventListener("input", e => {
  if (e.target.id === "employeeSearch") { empQuery = e.target.value; $("#employeeGrid").innerHTML = employeeCards(employeeFilterList()); refreshIcons(); }
  if (e.target.id === "taskSearch") { taskQuery = e.target.value; $("#taskList").innerHTML = taskCards(taskFilterList()); refreshIcons(); }
});
document.addEventListener("change", async e => {
  try {
    const c = e.target.closest("[data-complete]");
    if (c) { await updateRecord("tasks", c.dataset.complete, { status: c.checked ? "completed" : "pending" }, ["check", x => `${x.assignee} ${x.status === "completed" ? "completed" : "updated"} a task`, x => x.title]); render("tasks"); return toast("Task status updated"); }
    const s = e.target.closest("[data-setting]");
    if (s) {
      S.settings[s.dataset.setting] = s.checked; persist();
      if (S.online) { try { S.settings = await api("/settings", { method: "PATCH", body: { [s.dataset.setting]: s.checked } }); persist(); } catch (err) { goOffline(err); } }
      render("settings"); toast("Setting saved");
    }
  } catch (err) { toast(err.message || "Something went wrong"); }
});
document.addEventListener("change", e => {
  if (e.target.id === "aiProvider") {
    const provider = e.target.value;
    S.aiSelection = { provider, model: ({openai:"gpt-4.1-mini",groq:"llama-3.3-70b-versatile",gemini:"gemini-2.5-flash"})[provider] };
    render("settings"); persist(); api(`/ai/models/${provider}`).then(data => { S.aiProviders[provider] = { ...(S.aiProviders[provider] || {}), configured: true, models: data.models }; S.aiSelection.model = data.models[0] || ""; render("settings"); }).catch(err => toast(err.message)); toast("AI provider selected");
  }
  if (e.target.id === "aiModel") { S.aiSelection = { ...(S.aiSelection || {}), model: e.target.value }; persist(); toast("AI model selected"); }
});

document.addEventListener("submit", async e => {
  if (e.target.id === "developerForm") { e.preventDefault(); const form=e.target, button=form.querySelector('button[type="submit"]'), output=$('#developerResult'); button.disabled=true; button.textContent='Building project…'; try { const result=await api('/developer/build',{method:'POST',body:{prompt:form.elements.namedItem('prompt').value,provider:S.aiSelection?.provider,model:S.aiSelection?.model}}); output.innerHTML=`<b>${esc(result.artifact.name)}</b><br>${result.files.map(esc).join('<br>')}<br><button class="btn secondary" data-download-artifact="${esc(result.artifact.id)}">Download project ZIP</button>`; const arts=await api('/artifacts'); S.artifacts=arts; toast('Project generated'); } catch(err) { output.textContent=err.message; } finally { button.disabled=false; button.innerHTML=`${icon('wand-sparkles')} Build project ZIP`; refreshIcons(); } return; }
  if (e.target.id === "sandboxForm") { e.preventDefault(); const form=e.target, button=form.querySelector('button[type="submit"]'), output=$('#sandboxResult'); button.disabled=true; button.textContent='Executing…'; try { const result=await api('/developer/execute',{method:'POST',body:{language:form.elements.namedItem('language').value,code:form.elements.namedItem('code').value,stdin:form.elements.namedItem('stdin').value}}); output.textContent=`Exit code: ${result.code}\n\nSTDOUT:\n${result.stdout || '(empty)'}\n\nSTDERR:\n${result.stderr || '(empty)'}`; } catch(err) { output.textContent=err.message; } finally { button.disabled=false; button.innerHTML=`${icon('play')} Run in sandbox`; refreshIcons(); } return; }
  if (e.target.id === "researchForm") { e.preventDefault(); const form=e.target, button=form.querySelector('button[type="submit"]'), output=$('#researchResult'); button.disabled=true; button.textContent='Searching…'; try { const result=await api('/research/search',{method:'POST',body:{query:form.elements.namedItem('query').value}}); output.innerHTML=`${result.answer?`<p>${esc(result.answer)}</p>`:''}${result.results.map(r=>`<article class="admin-user"><span><b>${esc(r.title)}</b><small>${esc(r.content)}</small><a href="${esc(r.url)}" target="_blank" rel="noopener">Open source</a></span></article>`).join('')}`; } catch(err) { output.textContent=err.message; } finally { button.disabled=false; button.innerHTML=`${icon('search')} Research web`; refreshIcons(); } return; }
  if (e.target.id === "agentForm") { e.preventDefault(); const form=e.target, button=form.querySelector('button[type="submit"]'); const employeeIds=[...form.querySelectorAll('input[name="employeeIds"]:checked')].map(x=>Number(x.value)); button.disabled=true; button.textContent='Agents working…'; try { const result=await api('/agents/run',{method:'POST',body:{title:form.elements.namedItem('title').value,brief:form.elements.namedItem('brief').value,employeeIds,provider:S.aiSelection?.provider,model:S.aiSelection?.model}}); const [runs,artifacts]=await Promise.all([api('/agents/runs'),api('/artifacts')]); S.agentRuns=runs; S.artifacts=artifacts; render('studio'); toast(result.status==='awaiting_approval'?'Team finished — awaiting approval':'AI team completed'); } catch(err) { toast(err.message); } finally { const b=$('#agentForm button[type="submit"]'); if(b){b.disabled=false;b.innerHTML=`${icon('workflow')} Run AI team`;refreshIcons();} } return; }
  if (e.target.id === "loginForm") { e.preventDefault(); const form = e.target; try { const data = await api("/auth/login", { method: "POST", body: { email: form.email.value.trim(), password: form.password.value } }); authToken = data.token; localStorage.setItem(AUTH_KEY, authToken); location.reload(); } catch (err) { showLogin(err.message); } return; }
  if (e.target.id === "createUserForm") { e.preventDefault(); const form = e.target; try { await api("/admin/users", { method: "POST", body: { name: form.name.value.trim(), email: form.email.value.trim(), password: form.password.value } }); form.reset(); await loadAdminUsers(); toast("Account created"); } catch (err) { toast(err.message); } return; }
  if (e.target.id !== "chatForm") return;
  e.preventDefault();
  const input = $("#chatInput"), msg = input.value.trim();
  if (!msg) return;
  input.value = ""; input.disabled = true;
  try { await sendChat(msg); } catch (err) { $("#typing")?.remove(); toast(err.message || "Message failed"); }
  input.disabled = false; input.focus();
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape") { closeDialog(); closeModal(); closePopovers(); return; }
  if (e.key !== "Tab") return;
  // Keep keyboard focus inside whichever dialog is open.
  const layer = $("#dialogBackdrop") || $("#modalBackdrop.show"); if (!layer) return;
  const items = [...layer.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter(x => x.offsetParent !== null);
  if (!items.length) return;
  const first = items[0], last = items[items.length - 1];
  if (!layer.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

$("#employeeForm").addEventListener("submit", async e => {
  e.preventDefault();
  const id = $("#employeeId").value;
  const data = { name: $("#employeeName").value.trim(), role: $("#employeeRole").value.trim(), department: $("#employeeDepartment").value, model: $("#employeeModel").value, instructions: $("#employeeInstructions").value.trim() };
  try {
    if (id) { await updateRecord("employees", id, data, ["users", x => `${x.name}'s profile was updated`]); toast("Employee updated"); }
    else { await createRecord("employees", { ...data, status: "online", tasks: 0 }, "users", r => `${r.name} joined as ${r.role}`); toast("Employee created"); }
    closeModal(); render();
  } catch (err) { toast(err.message || "Could not save employee"); }
});
$("#deleteEmployee").addEventListener("click", () => {
  const emp = S.employees.find(x => x.id == $("#employeeId").value); if (!emp) return;
  closeModal();
  confirmBox("Delete employee?", `${emp.name} will be removed from your workforce.`, async () => { await deleteRecord("employees", emp.id, x => `${x.name} was removed`); render(); toast("Employee deleted"); }, "Delete");
});
$("#closeModal").onclick = closeModal;
$("#cancelModal").onclick = closeModal;
$("#modalBackdrop").addEventListener("click", e => { if (e.target.id === "modalBackdrop") closeModal(); });
$("#menuBtn").addEventListener("click", () => $("#sidebar").classList.toggle("open"));

/* ---------- Authentication ---------- */
function showLogin(message = "") {
  document.body.classList.add("auth-locked");
  let layer = document.getElementById("authLayer");
  if (!layer) { layer = document.createElement("div"); layer.id = "authLayer"; document.body.appendChild(layer); }
  layer.innerHTML = `<div class="auth-card"><div class="auth-brand">NEXUS <span>AI</span></div><p class="auth-eyebrow">SECURE WORKSPACE</p><h1>Welcome back</h1><p class="muted">Sign in with an account created by the administrator.</p>${message ? `<div class="auth-error">${esc(message)}</div>` : ""}<form id="loginForm"><label class="config-label">Email address<input name="email" type="email" required autocomplete="username" placeholder="you@example.com"></label><label class="config-label">Password<input name="password" type="password" required autocomplete="current-password"></label><button class="btn primary auth-submit" type="submit">Sign in</button></form><small>Public registration is disabled. Ask the administrator for an account.</small><p class="auth-legal"><a href="/privacy.html">Privacy</a> · <a href="/terms.html">Terms</a></p></div>`;
}
async function loadAdminUsers() {
  const target = document.getElementById("adminUsers"); if (!target || currentUser?.role !== "admin") return;
  try { const users = await api("/admin/users"); const events = await api("/admin/audit").catch(() => []); const auditHtml = events.length ? `<h4 style="margin-top:18px">Recent security events</h4>${events.slice(0, 12).map(a => `<div class="admin-user"><span><b>${esc(a.action)}</b><small>${esc(a.actor)}${a.detail ? ` · ${esc(a.detail)}` : ""} · ${timeAgo(a.at)}</small></span></div>`).join("")}` : ""; target.innerHTML = `<h4>Accounts (${users.length})</h4>${users.map(u=>`<div class="admin-user"><span><b>${esc(u.name)}</b><small>${esc(u.email)} · ${esc(u.role)}</small></span>${u.role === "admin" ? "<span class=\"status online\">Protected</span>" : `<button class="btn secondary" data-action="delete-user" data-user-id="${esc(u.id)}">Remove</button>`}</div>`).join("")}${auditHtml}`; } catch (e) { target.textContent = e.message; }
}

/* ---------- Boot ---------- */
async function boot() {
  loadLocal();
  if (!authToken) { showLogin(); const splash = $("#splash"); splash?.remove(); return; }
  try {
    const me = await api("/auth/me"); currentUser = me.user;
    const data = await api("/bootstrap");
    S = Object.assign(S, data, { online: true, provider: data.aiProvider, aiProviders: data.aiProviders || {}, agentRuns: data.agentRuns || [], artifacts: data.artifacts || [] });
    currentUser = data.user || currentUser;
    render();
    if (currentUser?.role === "admin") loadAdminUsers();
  } catch (error) {
    localStorage.removeItem(AUTH_KEY); authToken = ""; showLogin(error.message || "Please sign in.");
  }
  const splash = $("#splash"); if (splash) { splash.classList.add("hide"); setTimeout(() => splash.remove(), 400); }
  // Authenticated sessions only: keep workspace data fresh while the tab is visible.
  setInterval(async () => {
    if (!S.online || document.hidden || $("#dialogBackdrop") || $("#modalBackdrop.show")) return;
    try {
      const data = await api("/bootstrap"); const wasDown = S.reconnecting; S.reconnecting = false;
      Object.assign(S, { activity: data.activity, approvals: data.approvals, tasks: data.tasks, employees: data.employees });
      if (wasDown || ["dashboard", "activity", "approvals", "office"].includes(currentPage)) render();
    } catch (_) { if (authToken && !S.reconnecting) { S.reconnecting = true; updateStatusPill(); } /* retry next tick */ }
  }, 20000);
}

// Working employees wander around their station; sprite faces the direction of travel and plays the walk cycle.
setInterval(() => {
  if (currentPage !== "office" || document.hidden) return;
  $$(".office-person.is-working").forEach(el => {
    const id = el.dataset.officeEmployee, sprite = el.querySelector(".person-sprite");
    if (!sprite || Math.random() < .35) return;
    const hx = +el.dataset.homeX, hy = +el.dataset.homeY, cur = officeMotion[id] || { x: parseFloat(el.style.getPropertyValue("--x")), y: parseFloat(el.style.getPropertyValue("--y")) };
    const nx = Math.round((hx + (Math.random() * 2 - 1) * 4) * 10) / 10, ny = Math.round((hy + (Math.random() * 2 - 1) * 4) * 10) / 10;
    const dx = nx - cur.x, dy = (ny - cur.y) * 1.6, dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : (dy < 0 ? "up" : "down");
    officeMotion[id] = { x: nx, y: ny, dir, walking: true };
    el.style.setProperty("--x", nx + "%"); el.style.setProperty("--y", ny + "%");
    sprite.dataset.dir = dir; sprite.style.setProperty("--row", OFFICE_DIRS[dir]); sprite.classList.add("is-walking");
    setTimeout(() => { if (officeMotion[id]) officeMotion[id].walking = false; sprite.classList.remove("is-walking"); }, 2800);
  });
}, 3600);

boot();

if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
