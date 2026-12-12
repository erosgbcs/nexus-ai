'use strict';
// Source-code deliverables. When a task asks an employee to build something (a portfolio, a website, an app),
// the result is a downloadable ZIP of real files instead of a block of text.
//
// Generation is resumable and split into one model call per file. A single request on Vercel is limited to 60
// seconds, which is not enough for a slow model to write a whole site in one go, so each request writes as many
// files as fit in its time budget, saves them, and the browser simply asks again until the project is complete.

const { completion } = require('./tools');

const MAX_FILES = 8;
const MAX_TOTAL_BYTES = 120000;
const CONTEXT_CHARS = 40000;

// ---------------------------------------------------------------------------------------------------------------
// Deciding what kind of deliverable a task needs
// ---------------------------------------------------------------------------------------------------------------
const WEB_DELIVERABLE = /\b(portfolio|personal (web)?site|landing ?page|web ?site|web ?page|homepage|home page|one[- ]pager|html|css)\b/i;
const PORTFOLIO = /\b(portfolio|personal (web)?site|resume site|cv site)\b/i;
const CODE_DELIVERABLE = /\b(app|application|web ?app|api|backend|frontend|front-end|script|cli|bot|game|dashboard|component|plugin|extension|library|source code|codebase|program|react|vue|svelte|next\.?js|node(\.js)?|python|javascript|typescript)\b/i;
const BUILD_VERB = /\b(build|create|make|develop|code|implement|generate|scaffold|produce|program|write (a |an |the )?(code|script|program|app|website|site|page))\b/i;
const TEXT_ONLY = /\b(review|audit|proofread|research|summari[sz]e|copywrit\w*|(write|draft) (the |some |a |an )?(copy|content|text|post|article|email|blog|announcement|description|caption|report))\b/i;

// task.deliverable can force the answer ('code' or 'text'); 'auto' (the default) looks at the task wording.
function classifyTask(task = {}, employee = {}) {
  if (task.deliverable === 'code') return { kind: 'build', mode: WEB_DELIVERABLE.test(`${task.title} ${task.details || ''}`) ? 'web' : 'code', spec: PORTFOLIO.test(`${task.title} ${task.details || ''}`) ? 'portfolio' : 'website' };
  if (task.deliverable === 'text') return { kind: 'text' };
  const text = `${task.title || ''} ${task.project && task.project !== 'General' ? task.project : ''}`;
  if (!BUILD_VERB.test(text) || TEXT_ONLY.test(text)) return { kind: 'text' };
  if (WEB_DELIVERABLE.test(text)) return { kind: 'build', mode: 'web', spec: PORTFOLIO.test(text) ? 'portfolio' : 'website' };
  const technical = ['Development', 'Design'].includes(employee.department);
  if (technical && CODE_DELIVERABLE.test(text)) return { kind: 'build', mode: 'code', spec: 'project' };
  return { kind: 'text' };
}

// ---------------------------------------------------------------------------------------------------------------
// What "good" means for a website
// ---------------------------------------------------------------------------------------------------------------
const WEB_PLAN = [
  { path: 'index.html', purpose: 'Complete semantic HTML page containing every section with realistic placeholder content' },
  { path: 'styles.css', purpose: 'All styling: design tokens, layout, responsive breakpoints, light and dark themes, motion' },
  { path: 'script.js', purpose: 'Mobile menu, theme toggle, active section highlighting, scroll reveal, footer year, contact link handling' },
  { path: 'README.md', purpose: 'How to open, customise and deploy the site' }
];
const WEB_RULES = [
  'Deliver a static website that works by double-clicking index.html: no build step, no frameworks, and no external requests of any kind (system font stack only; no remote fonts, images, icons, CDNs or scripts).',
  'index.html must load the stylesheet with <link rel="stylesheet" href="styles.css"> and the script with <script src="script.js" defer></script>. Put no inline <style> blocks and no inline event handlers.',
  'Responsive and mobile-first: <meta name="viewport" content="width=device-width, initial-scale=1">, fluid type with clamp(), CSS Grid and Flexbox, breakpoints near 600px, 900px and 1200px, no horizontal scrolling at 320px wide, media with max-width:100%, tap targets of at least 44px.',
  'Professional polish: a restrained palette defined as CSS custom properties, one spacing scale, clear type hierarchy, subtle hover and focus states, and light and dark themes (follow prefers-color-scheme and add a toggle button).',
  'Accessible: semantic landmarks (header, nav, main, section, footer), exactly one h1 and a logical heading order, a skip link, labelled form controls, aria-expanded on the mobile menu button, visible :focus-visible outlines, good colour contrast, and prefers-reduced-motion respected.',
  'Include a <title>, meta description, Open Graph tags, theme-color and an inline SVG favicon as a data URI.',
  'Never invent real people, employers, credentials or statistics. Use clearly editable placeholder content ("Your Name", "Project title") unless the brief supplies real details, and flag every placeholder with an HTML comment <!-- EDIT --> so it is easy to find.'
];
const PORTFOLIO_RULES = [
  'This is a professional personal portfolio. Sections in this order: sticky header with the name and navigation (a hamburger menu on mobile); hero with headline, one-sentence intro and two call-to-action buttons; About; Skills grouped by area; Projects as 3 to 6 cards in a responsive grid (title, description, tech tags, links); Experience or Education timeline; Contact with email and social links; footer with the current year filled in by script.js.',
  'The first impression matters most: a confident headline, generous whitespace, a tasteful accent colour, and an avatar made from initials in CSS or inline SVG (no photos).',
  'script.js: vanilla JavaScript only. Mobile menu toggle that updates aria-expanded and closes on link click or Escape; theme toggle remembered in localStorage inside try/catch; active-link highlighting with IntersectionObserver; reveal-on-scroll only when reduced motion is not requested; no console errors.'
];
const README_RULES = 'README.md covers: what the project is, how to open it (double-click index.html, or run `npx serve`), a checklist for replacing the placeholders (search for "EDIT"), the file structure, and how to deploy it for free (GitHub Pages, Netlify or Vercel).';

function specFor(build) {
  if (build.mode !== 'web') return 'Write clean, working, well-commented code that runs as described in the brief. Include no secrets. Keep dependencies minimal and list how to install and run in README.md.';
  return [...WEB_RULES, ...(build.spec === 'portfolio' ? PORTFOLIO_RULES : []), README_RULES].map(r => `- ${r}`).join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------
function isSafePath(path) {
  return typeof path === 'string' && path.length > 0 && path.length <= 80 && !path.startsWith('/') && !path.includes(':') && !/[\u0000-\u001f\\]/.test(path)
    && path.split('/').length <= 3 && path.split('/').every(part => part && part !== '.' && part !== '..' && !part.startsWith('.'));
}
// File-safe name from the task title, shortened at a word boundary ("create-a-responsive-professional").
function slugify(value) {
  const full = String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (full.length <= 40) return full || 'nexus-project';
  const cut = full.slice(0, 40), boundary = cut.lastIndexOf('-');
  return (boundary >= 15 ? cut.slice(0, boundary) : cut).replace(/-+$/g, '');
}
const maxTokensFor = path => (/\.html?$/i.test(path) ? 7000 : /\.css$/i.test(path) ? 5000 : /\.md$/i.test(path) ? 1600 : 4500);

function briefFor(task, employee, build) {
  return [
    `Task: ${task.title}`,
    task.details ? `Details from the requester:\n${task.details}` : '',
    task.project && task.project !== 'General' ? `Project: ${task.project}` : '',
    employee?.role ? `Your role: ${employee.name}, ${employee.role}${employee.instructions ? `. ${employee.instructions}` : ''}` : '',
    build.mode === 'web' && !task.details ? 'No personal details were supplied, so use polished placeholder content that is easy to replace.' : ''
  ].filter(Boolean).join('\n');
}

// Models sometimes wrap a file in markdown fences or add a sentence before it. Return just the file.
function cleanOutput(raw, path) {
  let text = String(raw).replace(/^﻿/, '').trim();
  // Only unwrap when the whole reply is wrapped in one fence; a README may legitimately end with a code block.
  if (text.startsWith('```')) {
    const fenced = text.match(/^```[\w.+-]*\r?\n([\s\S]*?)\r?\n```\s*$/);
    text = fenced ? fenced[1] : text.replace(/^```[\w.+-]*\r?\n/, '');
  } else {
    // "Here is the file:" followed by a fenced block and maybe a closing remark.
    const embedded = text.match(/^[^`]{0,200}?\r?\n```[\w.+-]*\r?\n([\s\S]*?)\r?\n```[^`]{0,200}$/);
    if (embedded && !/\.md$/i.test(path)) text = embedded[1];
  }
  if (/\.html?$/i.test(path)) {
    const start = text.search(/<!doctype html|<html[\s>]/i);
    if (start > 0) text = text.slice(start);
    const end = text.toLowerCase().lastIndexOf('</html>');
    if (end >= 0) text = text.slice(0, end + 7);
  }
  return `${text.trim()}\n`;
}

// Make sure the page really loads its own CSS and JS, whatever the model wrote.
function linkAssets(html, files) {
  let out = html;
  const has = name => files.some(f => f.path === name);
  if (has('styles.css') && !/href=["']\.?\/?styles\.css["']/i.test(out)) out = /<\/head>/i.test(out) ? out.replace(/<\/head>/i, '  <link rel="stylesheet" href="styles.css">\n</head>') : `<link rel="stylesheet" href="styles.css">\n${out}`;
  if (has('script.js') && !/src=["']\.?\/?script\.js["']/i.test(out)) out = /<\/body>/i.test(out) ? out.replace(/<\/body>/i, '  <script src="script.js" defer></script>\n</body>') : `${out}\n<script src="script.js" defer></script>\n`;
  return out;
}

async function planFiles(db, selection, brief, signalMs) {
  const result = await completion(db, selection, [
    { role: 'system', content: 'You plan small software projects. Reply with ONLY a file list, one file per line, formatted exactly as: path | one-sentence purpose. Use 3 to 8 files, relative paths only (at most one folder level), no hidden files, and put README.md last. No other text.' },
    { role: 'user', content: brief }
  ], 600, signalMs, 0.2);
  const seen = new Set();
  const plan = [];
  for (const line of result.content.split('\n')) {
    const match = line.replace(/^[-*\d.\s`]+/, '').match(/^([^|]+?)\s*\|\s*(.+)$/);
    const path = match?.[1]?.trim().replace(/`/g, '');
    if (!match || !isSafePath(path) || seen.has(path)) continue;
    seen.add(path); plan.push({ path, purpose: match[2].trim().slice(0, 200) });
  }
  if (plan.length < 2) throw new Error('The model could not plan this project. Try again or choose a stronger model for coding in Settings.');
  const readme = plan.find(f => f.path.toLowerCase() === 'readme.md');
  const ordered = [...plan.filter(f => f !== readme).slice(0, MAX_FILES - 1), readme || { path: 'README.md', purpose: 'How to install, run and use the project' }];
  return ordered;
}

async function generateFile({ db, selection, brief, build, file, timeoutMs }) {
  const earlier = [];
  let used = 0;
  for (const done of build.files) {
    const room = CONTEXT_CHARS - used;
    if (room <= 500) break;
    const body = done.content.length > room ? `${done.content.slice(0, room)}\n[truncated]` : done.content;
    earlier.push(`--- ${done.path} ---\n${body}`); used += body.length;
  }
  const result = await completion(db, selection, [
    { role: 'system', content: 'You are a senior software engineer producing ONE file of a project. Output ONLY the complete raw contents of that file: no markdown code fences, no commentary before or after, no placeholders such as "rest of the code here". The file must be finished and ready to use.' },
    { role: 'user', content: [
      brief,
      `Requirements:\n${specFor(build)}`,
      `All files in this project (delivered together): ${build.plan.map(f => `${f.path} (${f.purpose})`).join('; ')}`,
      earlier.length ? `Files already written (keep names, IDs, classes and behaviour consistent with them):\n${earlier.join('\n\n')}` : '',
      `Now write the complete file: ${file.path}\nPurpose: ${file.purpose}`
    ].filter(Boolean).join('\n\n') }
  ], maxTokensFor(file.path), timeoutMs, 0.3);
  if (['length', 'max_tokens'].includes(result.finishReason)) throw new Error(`The model ran out of output space while writing ${file.path}. Choose a model with a larger output limit (Settings, AI provider and model) and run the task again; the files already written are kept.`);
  const content = cleanOutput(result.content, file.path);
  if (/\.html?$/i.test(file.path) && !/<\/html>/i.test(content)) throw new Error(`${file.path} came back incomplete. Run the task again, or choose a stronger model for coding.`);
  if (content.trim().length < 20) throw new Error(`The model returned an empty ${file.path}. Run the task again.`);
  return content;
}

// Writes as many missing files as fit in the time budget. `build` is mutated in place, so if a call fails the
// files finished so far are still in `build` and the caller can save them before reporting the error.
async function advanceBuild({ db, selection, task, employee, build, budgetMs = 50000 }) {
  const started = Date.now();
  const left = () => budgetMs - (Date.now() - started);
  const brief = briefFor(task, employee, build);
  if (!build.plan?.length) build.plan = build.mode === 'web' ? WEB_PLAN.map(f => ({ ...f })) : await planFiles(db, selection, brief, Math.min(20000, left()));
  build.files = build.files || [];
  const written = new Set(build.files.map(f => f.path));
  for (const file of build.plan) {
    if (written.has(file.path)) continue;
    // Not enough time left for another model call in this request: stop here and let the next request continue.
    if (build.files.length && left() < 15000) break;
    const content = await generateFile({ db, selection, brief, build, file, timeoutMs: Math.min(45000, Math.max(left(), 20000)) });
    build.files.push({ path: file.path, content });
    written.add(file.path);
  }
  build.complete = build.plan.every(f => written.has(f.path));
  if (build.complete) {
    const html = build.files.find(f => f.path === 'index.html');
    if (html) html.content = linkAssets(html.content, build.files);
    const total = build.files.reduce((n, f) => n + Buffer.byteLength(f.content), 0);
    if (total > MAX_TOTAL_BYTES) throw new Error('The generated project is larger than the 120 KB limit. Ask for a smaller scope.');
    build.files.sort((a, b) => build.plan.findIndex(f => f.path === a.path) - build.plan.findIndex(f => f.path === b.path));
  }
  return build;
}

function newBuild(kind, selection) {
  return { mode: kind.mode, spec: kind.spec, plan: [], files: [], provider: selection.provider, model: selection.model, warning: selection.warning || '', createdAt: new Date().toISOString() };
}
const progressOf = build => ({ done: build.files?.length || 0, total: build.plan?.length || 0 });

function deliverySummary({ task, build, zipName, zipSize }) {
  const kb = Math.max(1, Math.round(zipSize / 1024));
  const how = build.mode === 'web' ? 'Unzip the file and open index.html in your browser. Replace everything marked EDIT, then upload the folder to GitHub Pages, Netlify or Vercel to publish it.' : 'Unzip the file and follow README.md to install and run the project.';
  return [
    `Source code delivered: ${zipName} (${build.files.length} files, ${kb} KB)`,
    '', 'Files:', ...build.files.map(f => `- ${f.path}: ${(build.plan.find(p => p.path === f.path) || {}).purpose || ''}`),
    '', how, '', `Written by ${build.provider} / ${build.model}.`,
    build.warning ? `\nNote: ${build.warning}` : ''
  ].join('\n').trim();
}

module.exports = { classifyTask, advanceBuild, newBuild, progressOf, deliverySummary, cleanOutput, linkAssets, slugify, isSafePath, WEB_PLAN, MAX_TOTAL_BYTES };
