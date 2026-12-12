// Maya, the Chief AI Officer. Uses configured provider keys (database first, environment fallback),
// otherwise falls back to a built-in planner so the Command Center always works.

const { decryptSecret } = require('./security');

const DEPARTMENT_KEYWORDS = [
  ['Development', ['code', 'build', 'app', 'website', 'site', 'api', 'backend', 'frontend', 'feature', 'bug', 'deploy', 'develop', 'database', 'landing']],
  ['Design', ['design', 'logo', 'brand', 'ui', 'ux', 'layout', 'mockup', 'wireframe', 'visual', 'color']],
  ['Research', ['research', 'analyze', 'analysis', 'competitor', 'market', 'survey', 'study', 'investigate']],
  ['Quality Assurance', ['test', 'qa', 'quality', 'verify', 'validate', 'review', 'audit']],
  ['Marketing', ['marketing', 'campaign', 'launch', 'social', 'seo', 'copy', 'newsletter', 'ads', 'promote']],
  ['Operations', ['document', 'docs', 'process', 'plan', 'schedule', 'report', 'workflow', 'policy']]
];

function pickAssignee(employees, text) {
  const lower = text.toLowerCase();
  let best = null;
  let bestScore = 0;
  for (const [department, words] of DEPARTMENT_KEYWORDS) {
    const score = words.filter(word => lower.includes(word)).length;
    if (score > bestScore) { bestScore = score; best = department; }
  }
  const pool = employees.filter(e => e.status !== 'paused');
  const inDepartment = best ? pool.filter(e => e.department === best) : [];
  const candidates = inDepartment.length ? inDepartment : pool;
  // Prefer the least loaded available employee.
  return candidates.slice().sort((a, b) => (a.tasks || 0) - (b.tasks || 0))[0] || null;
}

function localPlan(message, db) {
  const assignee = pickAssignee(db.employees, message);
  const title = message.length > 80 ? `${message.slice(0, 77).trim()}...` : message;
  const reply = assignee
    ? `I've analysed your request and routed it to ${assignee.name} (${assignee.role}, ${assignee.department}), who currently has the best capacity for it. I created the task "${title}" and it is waiting in the Tasks board. You can reassign it at any time.`
    : 'I could not find an available employee for this request. Activate at least one employee and try again.';
  return {
    reply,
    source: 'built-in-planner',
    task: assignee ? { title, project: 'General', assignee: assignee.name, status: 'pending', priority: /urgent|asap|critical|high/i.test(message) ? 'High' : 'Medium' } : null
  };
}

// Every provider speaks the OpenAI chat-completions protocol, so one request helper serves all of them.
// codeRating: 'good' providers are suitable for building whole projects; 'light' providers run small, very fast
// models (great for chat, routing and short drafts, but not for large multi-file code generation).
const PROVIDERS = {
  openai: {
    label: 'OpenAI', base: 'https://api.openai.com/v1', key: 'OPENAI_API_KEY',
    model: 'gpt-4.1-mini', codeModel: 'gpt-4.1', models: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o-mini'],
    codeRating: 'good', bestFor: ['General work', 'Planning', 'Coding'],
    note: 'Balanced all-rounder. gpt-4.1 is a solid choice for building websites and apps.'
  },
  groq: {
    label: 'Groq', base: 'https://api.groq.com/openai/v1', key: 'GROQ_API_KEY',
    model: 'llama-3.3-70b-versatile', codeModel: '', models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'openai/gpt-oss-120b'],
    codeRating: 'light', bestFor: ['Command Center chat', 'Task routing', 'Quick drafts and summaries'],
    note: 'Extremely fast open models with small token allowances. Recommended for chat, planning and short tasks, not for building full projects.'
  },
  gemini: {
    label: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', key: 'GEMINI_API_KEY',
    model: 'gemini-2.5-flash', codeModel: 'gemini-2.5-pro', models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
    codeRating: 'good', bestFor: ['Research', 'Long documents', 'Web UI coding'],
    note: 'Large context window. gemini-2.5-pro writes good front-end code.'
  },
  openrouter: {
    label: 'OpenRouter', base: 'https://openrouter.ai/api/v1', key: 'OPENROUTER_API_KEY',
    model: 'openai/gpt-4.1-mini', codeModel: '~anthropic/claude-sonnet-latest', models: ['openai/gpt-4.1-mini', '~anthropic/claude-sonnet-latest', 'google/gemini-2.5-flash', 'deepseek/deepseek-chat'],
    codeRating: 'good', bestFor: ['Coding and site builds', 'Choice of hundreds of models', 'Fallback routing'],
    note: 'One key for many vendors. Pick a strong coding model (for example a Claude Sonnet or Qwen coder model) for portfolio and website builds.'
  }
};

// Order in which a configured provider is chosen for coding work when the selected one is rated 'light'.
const CODE_PREFERENCE = ['openrouter', 'openai', 'gemini'];
const MODEL_ID = /^[a-zA-Z0-9._:/~+-]{1,160}$/;
// Model IDs come from the browser, so keep them bounded and free of control characters (OpenRouter IDs may start with "~").
const sanitizeModel = (value, fallback = '') => (typeof value === 'string' && MODEL_ID.test(value.trim()) ? value.trim() : fallback);
const providerBase = name => (process.env[`${name.toUpperCase()}_BASE_URL`] || PROVIDERS[name].base).replace(/\/$/, '');
const hasProviderKey = (db, name) => Boolean(db?.aiKeys?.[name] || process.env[PROVIDERS[name].key]);
function providerKeyFor(db, name) {
  let key = '';
  try { if (db?.aiKeys?.[name]) key = decryptSecret(db.aiKeys[name]); } catch (error) { throw new Error(`Could not decrypt the ${name} API key. Check ENCRYPTION_KEY has not changed.`); }
  return key || process.env[PROVIDERS[name].key] || '';
}
function providerHeaders(name, key) {
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
  if (name === 'openrouter') {
    // Optional attribution headers shown on openrouter.ai.
    headers['HTTP-Referer'] = process.env.OPENROUTER_SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://localhost:3000');
    headers['X-OpenRouter-Title'] = process.env.OPENROUTER_APP_NAME || 'NEXUS AI';
  }
  return headers;
}
// One chat-completions call against any configured provider.
async function chatRequest({ provider, key, model, messages, temperature = 0.3, maxTokens = 1000, timeoutMs = 30000 }) {
  const response = await fetch(`${providerBase(provider)}/chat/completions`, {
    method: 'POST', headers: providerHeaders(provider, key), signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens })
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`${provider} returned ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ''}`);
  }
  const data = await response.json();
  const choice = data.choices?.[0];
  const content = choice?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error(choice?.error?.message || 'The AI provider returned an empty reply.');
  return { content: content.trim(), finishReason: choice.finish_reason || '' };
}

// Decide which provider/model does a piece of work. Chat and planning use the selection as chosen.
// Coding work moves off a 'light' provider (Groq), or off a provider that has no key yet, onto a configured
// stronger one, unless the employee is pinned to a model on purpose; then the choice is respected and a
// warning is returned.
function resolveSelection(kind, selection = {}, db = {}, { pinned = false } = {}) {
  const chosen = Object.hasOwn(PROVIDERS, selection?.provider) ? selection.provider : 'openai';
  const model = sanitizeModel(selection?.model, PROVIDERS[chosen].model);
  const result = { provider: chosen, model, warning: '' };
  if (kind !== 'code' || pinned) {
    if (kind === 'code' && PROVIDERS[chosen].codeRating === 'light') result.warning = `${PROVIDERS[chosen].label} is fast but weak at building complete projects. Pin a stronger model for this employee or select OpenRouter, OpenAI or Gemini in Settings for better source code.`;
    return result;
  }
  const light = PROVIDERS[chosen].codeRating === 'light', missing = !hasProviderKey(db, chosen);
  if (!light && !missing) return result;
  const better = CODE_PREFERENCE.find(name => name !== chosen && hasProviderKey(db, name));
  if (better) {
    const codeModel = sanitizeModel(process.env[`${better.toUpperCase()}_CODE_MODEL`], PROVIDERS[better].codeModel || PROVIDERS[better].model);
    const why = light ? `${PROVIDERS[chosen].label} is best for quick tasks` : `${PROVIDERS[chosen].label} has no API key`;
    return { provider: better, model: codeModel, warning: `${why}, so this build used ${PROVIDERS[better].label} (${codeModel}) instead.`, switchedFrom: chosen };
  }
  if (light) result.warning = `${PROVIDERS[chosen].label} is fast but weak at building complete projects. Add an OpenRouter, OpenAI or Gemini key in Settings for better source code.`;
  return result;
}
// What the Settings screen and employee model picker show for each provider.
function providerCatalog(db) {
  return Object.fromEntries(Object.entries(PROVIDERS).map(([name, p]) => [name, { configured: hasProviderKey(db, name), models: p.models, label: p.label, bestFor: p.bestFor, codeRating: p.codeRating, note: p.note, defaultModel: p.model, codeModel: p.codeModel }]));
}

async function providerReply(message, db, history, selection = {}) {
  const providerName = Object.hasOwn(PROVIDERS, selection.provider) ? selection.provider : 'openai';
  const provider = PROVIDERS[providerName];
  const apiKey = providerKeyFor(db, providerName);
  if (!apiKey) throw new Error(`${providerName} is not configured. Ask the administrator to add its API key in Settings.`);
  // Model IDs are loaded live from the provider catalogue; do not reject newly released models
  // against the legacy fallback list.
  const model = sanitizeModel(selection.model, provider.model);
  const roster = db.employees.map(e => `${e.name} (${e.role}, ${e.department}, ${e.status})`).join('; ');
  const system = `You are Maya, Chief AI Officer of NEXUS AI, a company of AI employees. Team: ${roster}. Open tasks: ${db.tasks.filter(t => t.status !== 'completed').length}. Pending approvals: ${db.approvals.length}. Reply concisely in plain text. Plan work and name which employee should own each step. You cannot execute external actions.`;
  const { content } = await chatRequest({ provider: providerName, key: apiKey, model, messages: [{ role: 'system', content: system }, ...history.slice(-8), { role: 'user', content: message }], temperature: 0.4, maxTokens: 900 });
  return { reply: content, provider: providerName, model };
}

async function respond(message, db, selection = {}) {
  const plan = localPlan(message, db);
  try {
    const history = db.chat.slice(-8).map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text }));
    const result = await providerReply(message, db, history, selection);
    return { ...plan, ...result, source: result.provider };
  } catch (error) {
    console.error('AI provider error:', error.message);
    return { ...plan, reply: `${plan.reply}\n\nAI provider error: ${error.message}`, source: 'built-in-planner', providerError: error.message };
  }
}

async function executeTask(task, employee, db = {}, selection = {}) {
  const { completion } = require('./tools');
  const result = await completion(db, selection, [
    { role: 'system', content: [`You are ${employee.name}, an AI employee working as ${employee.role} in ${employee.department}.`, employee.instructions ? `Your operating instructions: ${employee.instructions}` : '', 'Complete the assigned work and return a useful, self-contained deliverable. Be transparent about assumptions and limitations. Do not claim to have changed external systems or executed code unless a tool actually did so.'].filter(Boolean).join('\n') },
    { role: 'user', content: `Task: ${task.title}\n${task.details ? `Details: ${task.details}\n` : ''}Project: ${task.project || 'General'}\nPriority: ${task.priority}\n\nProduce the actual requested work now.` }
  ], 3500);
  return result.content;
}

module.exports = { respond, pickAssignee, executeTask, PROVIDERS, CODE_PREFERENCE, sanitizeModel, providerBase, providerKeyFor, providerHeaders, chatRequest, resolveSelection, providerCatalog, hasProviderKey };
