// Maya, the Chief AI Officer. Uses an OpenAI-compatible provider when OPENAI_API_KEY is set,
// otherwise falls back to a built-in planner so the Command Center always works.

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

async function openAiReply(message, db, history) {
  const base = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
  const roster = db.employees.map(e => `${e.name} (${e.role}, ${e.department}, ${e.status})`).join('; ');
  const system = `You are Maya, Chief AI Officer of NEXUS AI, a company of AI employees. Team: ${roster}. Open tasks: ${db.tasks.filter(t => t.status !== 'completed').length}. Pending approvals: ${db.approvals.length}. Reply concisely in plain text. Plan work and name which employee should own each step. You cannot execute external actions.`;
  const messages = [{ role: 'system', content: system }, ...history.slice(-8), { role: 'user', content: message }];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: JSON.stringify({ model: process.env.OPENAI_MODEL || 'gpt-4.1-mini', messages, temperature: 0.4, max_tokens: 500 })
    });
    if (!response.ok) throw new Error(`Provider returned ${response.status}`);
    const json = await response.json();
    const text = json.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error('Provider returned an empty reply');
    return text;
  } finally {
    clearTimeout(timer);
  }
}

async function respond(message, db) {
  const plan = localPlan(message, db);
  if (!process.env.OPENAI_API_KEY) return plan;
  try {
    const history = db.chat.slice(-8).map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text }));
    const reply = await openAiReply(message, db, history);
    return { ...plan, reply, source: 'openai' };
  } catch (error) {
    console.error('AI provider error:', error.message);
    return { ...plan, reply: `${plan.reply}\n\n(The AI provider was unreachable, so I used the built-in planner.)`, source: 'built-in-planner' };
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

module.exports = { respond, pickAssignee, executeTask };
