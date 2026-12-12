const crypto = require('node:crypto');
const { PROVIDERS } = require('./ai');
const { decryptSecret } = require('./security');

async function providerKey(db, providerName) {
  const provider = PROVIDERS[providerName];
  if (!provider) throw new Error('Unsupported AI provider.');
  let key = '';
  try { key = db.aiKeys?.[providerName] ? decryptSecret(db.aiKeys[providerName]) : ''; } catch (_) {}
  key = key || process.env[provider.key] || '';
  if (!key) { const e = new Error(`Configure the ${providerName} API key in Settings first.`); e.status = 503; throw e; }
  return key;
}
// Vercel kills the function at maxDuration (60s in vercel.json); keep every model call safely below that.
const MAX_MODEL_TIMEOUT_MS = 45000;
async function completion(db, selection, messages, maxTokens = 5000, requestedTimeoutMs = 40000) {
  const timeoutMs = Math.min(requestedTimeoutMs, MAX_MODEL_TIMEOUT_MS);
  const providerName = PROVIDERS[selection?.provider] ? selection.provider : 'openai';
  const provider = PROVIDERS[providerName];
  const key = await providerKey(db, providerName);
  const base = (process.env[`${providerName.toUpperCase()}_BASE_URL`] || provider.base).replace(/\/$/, '');
  const requestedModel = String(selection?.model || provider.model).slice(0, 120);
  const model = /^[a-zA-Z0-9._:/-]{1,120}$/.test(requestedModel) ? requestedModel : provider.model;
  const response = await fetch(`${base}/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify({ model, messages, temperature: 0.25, max_tokens: maxTokens }), signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`AI provider returned ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const data = await response.json();
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('AI returned an empty response.');
  return { content: content.trim(), provider: providerName, model };
}
function parseJson(text) {
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const start = cleaned.indexOf('{'), end = cleaned.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('AI did not return valid project JSON. Try a more specific request.');
  return JSON.parse(cleaned.slice(start, end + 1));
}
async function buildProject(db, selection, prompt) {
  const result = await completion(db, selection, [
    { role: 'system', content: 'You are an autonomous software developer. Return ONLY valid JSON: {"projectName":"...","files":[{"path":"relative/path.ext","content":"complete file contents"}],"notes":"..."}. Create a complete small working project. No markdown fences. Maximum 12 files and 120000 total characters. Never include secrets, credentials, hidden files, absolute paths, parent traversal (..), or executable install scripts. Include a README.' },
    { role: 'user', content: `Build this project. Make files complete and runnable.\n${prompt}` }
  ], 12000);
  const project = parseJson(result.content);
  if (!Array.isArray(project.files) || !project.files.length || project.files.length > 12) throw new Error('Generated project must contain between 1 and 12 files.');
  let total = 0;
  const seenPaths = new Set();
  const files = project.files.map(f => {
    const filePath = String(f.path || '').replace(/\\/g, '/');
    if (!filePath || filePath.startsWith('/') || filePath.includes(':') || /[\u0000-\u001f]/.test(filePath) || filePath.split('/').some(p => !p || p === '.' || p === '..' || p.startsWith('.'))) throw new Error('AI generated an unsafe file path; project rejected.');
    if (seenPaths.has(filePath)) throw new Error('Generated project contains duplicate file paths.');
    seenPaths.add(filePath);
    const content = String(f.content ?? ''); total += Buffer.byteLength(content);
    if (total > 120000) throw new Error('Generated project exceeds the 120 KB limit.');
    return { path: filePath, content };
  });
  return { projectName: String(project.projectName || 'nexus-project').replace(/[^a-z0-9-_]/gi, '-').slice(0, 50), notes: String(project.notes || ''), files, provider: result.provider, model: result.model };
}

const crcTable = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function makeZip(files) {
  const locals = [], centrals = []; let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.path), data = Buffer.from(file.content), crc = crc32(data);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(0, 6); local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt32LE(0, 8); central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    centrals.push(central, name); offset += local.length + name.length + data.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}
async function searchWeb(query) {
  const key = process.env.TAVILY_API_KEY;
  if (!key) { const e = new Error('Internet research requires TAVILY_API_KEY in Vercel environment variables.'); e.status = 503; throw e; }
  const response = await fetch('https://api.tavily.com/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ api_key: key, query, search_depth: 'advanced', max_results: 8, include_answer: true }), signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`Research provider returned ${response.status}.`);
  const data = await response.json();
  return { answer: data.answer || '', results: (data.results || []).map(r => { let url = ''; try { const parsed = new URL(r.url); if (parsed.protocol === 'https:' || parsed.protocol === 'http:') url = parsed.href; } catch (_) {} return { title: String(r.title || '').slice(0, 300), url, content: String(r.content || '').slice(0, 1600), score: r.score }; }).filter(r => r.url) };
}
const RUNTIMES = { python: { language: 'python', version: '3.10.0', file: 'main.py' }, javascript: { language: 'javascript', version: '18.15.0', file: 'main.js' }, typescript: { language: 'typescript', version: '5.0.3', file: 'main.ts' }, c: { language: 'c', version: '10.2.0', file: 'main.c' }, cpp: { language: 'c++', version: '10.2.0', file: 'main.cpp' }, java: { language: 'java', version: '15.0.2', file: 'Main.java' } };
async function runSandbox(language, code, stdin = '') {
  const runtime = RUNTIMES[language];
  if (!runtime) throw Object.assign(new Error('Supported languages: Python, JavaScript, TypeScript, C, C++, Java.'), { status: 400 });
  if (typeof code !== 'string' || !code.trim() || code.length > 30000) throw Object.assign(new Error('Code is required and must be at most 30 KB.'), { status: 400 });
  const response = await fetch('https://emkc.org/api/v2/piston/execute', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ language: runtime.language, version: runtime.version, files: [{ name: runtime.file, content: code }], stdin: String(stdin).slice(0, 5000), compile_timeout: 10000, run_timeout: 8000, run_memory_limit: 128000000 }), signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`Sandbox service returned ${response.status}.`);
  const result = await response.json();
  return { language, stdout: result.run?.stdout || '', stderr: result.run?.stderr || result.compile?.stderr || '', output: result.run?.output || result.compile?.output || '', code: result.run?.code ?? result.compile?.code ?? null, signal: result.run?.signal || null, runtime: result.language || language };
}
module.exports = { completion, buildProject, makeZip, searchWeb, runSandbox };
