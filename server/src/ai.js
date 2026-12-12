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

const PROVIDERS = {
  openai: { base: 'https://api.openai.com/v1', key: 'OPENAI_API_KEY', model: 'gpt-4.1-mini', models: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o-mini'] },
  groq: { base: 'https://api.groq.com/openai/v1', key: 'GROQ_API_KEY', model: 'llama-3.3-70b-versatile', models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'openai/gpt-oss-120b'] },
  gemini: { base: 'https://generativelanguage.googleapis.com/v1beta/openai', key: 'GEMINI_API_KEY', model: 'gemini-2.5-flash', models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'] }
};

async function providerReply(message, db, history, selection = {}) {
  const providerName = Object.hasOwn(PROVIDERS, selection.provider) ? selection.provider : 'openai';
  const provider = PROVIDERS[providerName];
  let apiKey = '';
  try { if (db.aiKeys?.[providerName]) apiKey = decryptSecret(db.aiKeys[providerName]); } catch (error) { throw new Error(`Could not decrypt the ${providerName} API key. Check ENCRYPTION_KEY has not changed.`); }
  apiKey = apiKey || process.env[provider.key] || '';
  if (!apiKey) throw new Error(`${providerName} is not configured. Ask the administrator to add its API key in Settings.`);
  // Model IDs are loaded live from the provider catalogue; do not reject newly released models
  // against the legacy fallback list. Keep the value bounded and free of control characters.
  const model = typeof selection.model === 'string' && /^[a-zA-Z0-9._:/-]{1,160}$/.test(selection.model) ? selection.model : provider.model;
  const base = (process.env[`${providerName.toUpperCase()}_BASE_URL`] || provider.base).replace(/\/$/, '');
  const roster = db.employees.map(e => `${e.name} (${e.role}, ${e.department}, ${e.status})`).join('; ');
  const system = `You are Maya, Chief AI Officer of NEXUS AI, a company of AI employees. Team: ${roster}. Open tasks: ${db.tasks.filter(t => t.status !== 'completed').length}. Pending approvals: ${db.approvals.length}. Reply concisely in plain text. Plan work and name which employee should own each step. You cannot execute external actions.`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(`${base}/chat/completions`, {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: system }, ...history.slice(-8), { role: 'user', content: message }], temperature: 0.4, max_tokens: 900 })
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`${providerName} returned ${response.status}${detail ? `: ${detail.slice(0, 220)}` : ''}`);
    }
    const json = await response.json();
    const reply = json.choices?.[0]?.message?.content?.trim();
    if (!reply) throw new Error('The AI provider returned an empty reply.');
    return { reply, provider: providerName, model };
  } finally { clearTimeout(timer); }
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

async function executeTask(task, employee) {
  if (!process.env.OPENAI_API_KEY) {
    const error = new Error('Task execution requires an AI provider. Configure OPENAI_API_KEY on the server.');
    error.status = 503;
    throw error;
  }
  const base = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
  const system = [
    `You are ${employee.name}, an AI employee working as ${employee.role} in ${employee.department}.`,
    employee.instructions ? `Your operating instructions: ${employee.instructions}` : '',
    'Complete the assigned work as far as possible. Return a useful, self-contained deliverable, not a plan to do it later.',
    'Be transparent about assumptions, limitations, and anything that requires human access or approval.',
    'Never claim to have changed external systems, run code, browsed the web, or sent messages unless a tool actually enabled it. No external tools are available.',
    'Use clear headings and actionable detail where appropriate.'
  ].filter(Boolean).join('\n');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${base}/chat/completions`, {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: JSON.stringify({ model: process.env.OPENAI_MODEL || employee.model || 'gpt-4.1-mini', temperature: 0.35, max_tokens: 1400,
        messages: [{ role: 'system', content: system }, { role: 'user', content: `Task: ${task.title}\nProject: ${task.project || 'General'}\nPriority: ${task.priority}\n\nProduce the actual requested work now.` }] })
    });
    if (!response.ok) throw new Error(`AI provider returned ${response.status}.`);
    const json = await response.json();
    const result = json.choices?.[0]?.message?.content?.trim();
    if (!result) throw new Error('AI provider returned an empty task result.');
    return result;
  } finally { clearTimeout(timer); }
}

module.exports = { respond, pickAssignee, executeTask, PROVIDERS };
