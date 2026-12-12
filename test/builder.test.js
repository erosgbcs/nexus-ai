'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.SESSION_SECRET = 'x'.repeat(40);
process.env.ENCRYPTION_KEY = 'y'.repeat(40);
const { classifyTask, cleanOutput, linkAssets, slugify, advanceBuild, newBuild } = require('../server/src/builder');
const { resolveSelection, sanitizeModel, providerHeaders, PROVIDERS } = require('../server/src/ai');
const { makeZip } = require('../server/src/tools');

const dev = { department: 'Development' };

test('classifyTask: building a portfolio or website is a source-code deliverable', () => {
  assert.equal(classifyTask({ title: 'Create a responsive professional portfolio' }, dev).kind, 'build');
  assert.equal(classifyTask({ title: 'Build a landing page for our app' }, { department: 'Marketing' }).kind, 'build');
  assert.equal(classifyTask({ title: 'Create a responsive professional portfolio' }, dev).spec, 'portfolio');
  assert.equal(classifyTask({ title: 'Develop a python API for orders' }, dev).mode, 'code');
});

test('classifyTask: writing, reviewing and research stay written deliverables', () => {
  for (const title of ['Write copy for the portfolio website', 'Review the landing page', 'Research competitor websites', 'Draft the launch announcement', 'Create a quarterly report']) {
    assert.equal(classifyTask({ title }, dev).kind, 'text', title);
  }
  assert.equal(classifyTask({ title: 'Build an app' }, { department: 'Marketing' }).kind, 'text', 'a generic app request only builds for development/design staff');
});

test('classifyTask: the deliverable field overrides the wording', () => {
  assert.equal(classifyTask({ title: 'Quarterly newsletter', deliverable: 'code' }, dev).kind, 'build');
  assert.equal(classifyTask({ title: 'Create a portfolio website', deliverable: 'text' }, dev).kind, 'text');
});

test('cleanOutput strips fences and chatter around a file', () => {
  assert.equal(cleanOutput('Here you go:\n```html\n<!DOCTYPE html><html><body>x</body></html>\n```\nEnjoy!', 'index.html'), '<!DOCTYPE html><html><body>x</body></html>\n');
  assert.equal(cleanOutput('```css\nbody{margin:0}\n```', 'styles.css'), 'body{margin:0}\n');
  assert.equal(cleanOutput('# Title\n\n```\nnpx serve\n```\n', 'README.md'), '# Title\n\n```\nnpx serve\n```\n', 'inner fences in a README are kept');
});

test('linkAssets makes sure the page loads its CSS and JS', () => {
  const files = [{ path: 'styles.css' }, { path: 'script.js' }];
  const out = linkAssets('<html><head></head><body></body></html>', files);
  assert.match(out, /href="styles\.css"/); assert.match(out, /src="script\.js"/);
  assert.equal(linkAssets(out, files), out, 'already linked pages are left alone');
});

test('slugify shortens at a word boundary', () => {
  assert.equal(slugify('Create a responsive professional portfolio'), 'create-a-responsive-professional');
  assert.equal(slugify('!!!'), 'nexus-project');
});

test('sanitizeModel accepts OpenRouter ids and rejects junk', () => {
  assert.equal(sanitizeModel('~anthropic/claude-sonnet-latest'), '~anthropic/claude-sonnet-latest');
  assert.equal(sanitizeModel('meta-llama/llama-3.3-70b-instruct:free'), 'meta-llama/llama-3.3-70b-instruct:free');
  assert.equal(sanitizeModel('bad model\nid', 'fallback'), 'fallback');
});

test('OpenRouter is configured as an OpenAI-compatible provider with attribution headers', () => {
  assert.equal(PROVIDERS.openrouter.base, 'https://openrouter.ai/api/v1');
  const headers = providerHeaders('openrouter', 'k');
  assert.equal(headers.Authorization, 'Bearer k'); assert.ok(headers['HTTP-Referer']); assert.equal(headers['X-OpenRouter-Title'], 'NEXUS AI');
  assert.equal(providerHeaders('groq', 'k')['HTTP-Referer'], undefined);
});

test('resolveSelection: coding leaves Groq for a configured stronger provider; chat does not', () => {
  const db = { aiKeys: {} };
  process.env.GROQ_API_KEY = 'g'.repeat(20); process.env.OPENROUTER_API_KEY = 'o'.repeat(20); delete process.env.OPENAI_API_KEY; delete process.env.GEMINI_API_KEY;
  const groq = { provider: 'groq', model: 'llama-3.3-70b-versatile' };
  const code = resolveSelection('code', groq, db);
  assert.equal(code.provider, 'openrouter'); assert.equal(code.model, '~anthropic/claude-sonnet-latest'); assert.match(code.warning, /instead/);
  assert.equal(resolveSelection('chat', groq, db).provider, 'groq', 'Groq stays the choice for chat');
  const pinned = resolveSelection('code', groq, db, { pinned: true });
  assert.equal(pinned.provider, 'groq'); assert.match(pinned.warning, /weak at building/);
  delete process.env.OPENROUTER_API_KEY;
  const only = resolveSelection('code', groq, db);
  assert.equal(only.provider, 'groq'); assert.match(only.warning, /Add an OpenRouter/, 'with nothing better configured it warns instead of failing');
  const missing = resolveSelection('code', { provider: 'openai', model: 'gpt-4.1' }, { aiKeys: { gemini: 'x' } });
  assert.equal(missing.provider, 'gemini', 'an unconfigured provider falls back to a configured one');
});

test('makeZip writes a structurally valid archive', () => {
  const zip = makeZip([{ path: 'a/index.html', content: '<h1>hi</h1>' }, { path: 'a/README.md', content: '# x' }]);
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  const end = zip.length - 22; assert.equal(zip.readUInt32LE(end), 0x06054b50); assert.equal(zip.readUInt16LE(end + 10), 2);
});

test('advanceBuild writes every file of a portfolio with a mocked provider and resumes after a failure', async () => {
  let calls = 0, failOn = 'script.js';
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', c => body += c); req.on('end', () => {
      calls++;
      const file = (JSON.parse(body).messages.at(-1).content.match(/Now write the complete file: (\S+)/) || [])[1];
      res.setHeader('content-type', 'application/json');
      if (file === failOn) { failOn = ''; res.statusCode = 429; return res.end('rate limited'); }
      const content = file === 'index.html' ? '<!DOCTYPE html><html><head></head><body><h1>Your Name</h1></body></html>' : `generated ${file} for the portfolio`;
      res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${server.address().port}`;
  try {
    const task = { title: 'Create a responsive professional portfolio' };
    const selection = { provider: 'openrouter', model: 'x/y' };
    const build = newBuild(classifyTask(task, dev), selection);
    const args = { db: { aiKeys: { openrouter: null }, }, selection, task, employee: { name: 'Alex' }, build };
    process.env.OPENROUTER_API_KEY = 'o'.repeat(20);
    await assert.rejects(() => advanceBuild(args), /429/);
    assert.deepEqual(build.files.map(f => f.path), ['index.html', 'styles.css'], 'files finished before the error are kept');
    await advanceBuild(args);
    assert.equal(build.complete, true);
    assert.deepEqual(build.files.map(f => f.path), ['index.html', 'styles.css', 'script.js', 'README.md']);
    assert.equal(calls, 5, 'the resume only asked for the missing files');
    assert.match(build.files[0].content, /styles\.css/, 'index.html was linked to its stylesheet');
  } finally { server.close(); }
});
