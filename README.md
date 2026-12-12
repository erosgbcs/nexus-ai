# NEXUS AI — Workforce OS

A responsive company-style AI orchestration dashboard with a Node.js/Express API. The frontend remains plain HTML, CSS and JavaScript. The API runs as a Vercel Serverless Function and can persist data in Neon PostgreSQL.

## Deploy to Vercel

### 1. Create the database

1. Create a free PostgreSQL project at [Neon](https://neon.tech/).
2. In the Neon dashboard, copy the **pooled connection string** for your database.
3. Keep the connection string private. Do not paste it into `app.js`, `index.html`, or any frontend file.

The backend automatically creates its `nexus_store` table and seeds it with the starter employees, tasks, approvals and activity data on first connection.

### 2. Deploy the project

1. Extract this ZIP and push the project folder to a GitHub repository.
2. Open [Vercel](https://vercel.com/), choose **Add New → Project**, and import that repository.
3. Keep the project root as the Root Directory.
4. Use the default settings. No frontend build command or output directory is required; `index.html`, CSS and JS are served as static assets.
5. Before deploying, add this environment variable in **Project Settings → Environment Variables**:
   - `DATABASE_URL` = your Neon pooled PostgreSQL connection string
6. Deploy. Vercel serves the API from `api/index.js`; `vercel.json` rewrites every `/api/*` path to it.

### 3. Verify deployment

Open these URLs using your deployed domain:

- `/` — NEXUS dashboard
- `/api/health` — API health check
- `/api/overview` — summary counts
- `/api/employees` — employee records

The health endpoint should return JSON with `"status":"ok"`. Database-backed endpoints require `DATABASE_URL` to be configured.

## Run locally

Requires Node.js 20 or newer.

```bash
npm install
cp .env.example .env
# Set DATABASE_URL in .env if you want to test Neon persistence locally.
npm run dev
```

Open `http://localhost:3000`.

For local development without `DATABASE_URL`, the API uses `server/data/db.json`. On Vercel, `DATABASE_URL` is required because serverless filesystems are not durable storage.

## What works

- **Dashboard, Analytics, Activity** are computed from real data; every action is written to the activity feed.
- **Employees**: create, edit, delete, pause/activate, filter and search.
- **Tasks**: create with linked employee/project records, run assigned work through the configured AI model, save deliverables on each task, advance status, complete, delete, filter and search.
- **Projects**: create/delete; progress is calculated from each project's tasks.
- **Approvals**: approve/reject (logged) and submit new requests.
- **Workflow builder**: add, edit, reorder and remove nodes, save, and **run** (creates one task per step for the named employee).
- **Command Center**: Maya routes your instruction to the best-fit available employee and creates the task. Set `OPENAI_API_KEY` to get real model replies; without it a built-in planner is used.
- **Settings**: toggles persist; notification bell and account menu work.
- **Connection loss**: if the API can't be reached, changes are *not* saved locally. The UI shows an error and a "Reconnecting…" badge so nothing looks saved when it isn't. Only UI preferences (selected AI provider/model) are kept in the browser.

## API endpoints

- `GET /api/health` (public; also checks the database), `GET /api/overview`, `GET /api/bootstrap`
- `GET /api/admin/audit` (administrator) returns the latest security events
- `GET`, `POST`, `PATCH /:id`, `DELETE /:id` for `/api/employees`, `/api/tasks`, `/api/approvals`, `/api/projects` (inputs are validated and whitelisted)
- `POST /api/tasks/:id/run` executes a task with the assigned employee profile and persists the generated deliverable, timestamps and execution state
- `POST /api/approvals/:id/decision` with `{ "decision": "approved" | "rejected" }`
- `GET`/`PUT /api/workflow`, `POST /api/workflow/run`
- `GET`/`PATCH /api/settings`
- `GET /api/activity`, `POST /api/activity`
- `GET`/`POST /api/chat`
- `POST /api/reset` restores the starter data. Administrator only, audited, and disabled when `NODE_ENV=production` unless `ALLOW_RESET=true`

## Branding

`logo.svg` (full logo), `logo-mark.png` / `logo-mark.svg` / `favicon.svg` (mark), PNG PWA icons (192, 512, maskable and Apple touch), `og-image.svg` (social preview), `manifest.webmanifest` and `sw.js` are included. The service worker caches the app shell for basic offline loading; API data still requires a connection. colors live in the `:root` variables at the top of `styles.css`.

## Production notes

- Authentication, an administrator-only `/api/reset`, per-IP / per-user rate limiting (login: 10 tries per 15 min per email, AI calls: 20 per minute per user, whole API: 240 per minute per IP), an audit log, signed-out token revocation, a strict Content-Security-Policy, same-origin-only CORS by default and structured JSON request logs are built in.
- Rate limits are counted in memory per serverless instance. They stop brute force and runaway AI spend, but they are not a global quota. Add Vercel Firewall rate limiting or a shared store such as Upstash Redis for hard guarantees.
- On Postgres every write uses optimistic concurrency (a `version` column, added automatically), so two instances can't silently overwrite each other. Data is still stored as one JSON document; moving to per-entity tables is a separate migration.
- Run `npm test` for the automated tests (store, concurrency, rate limiter). `npm run check` is a syntax check.
- The icon library still loads from unpkg (pinned version). To self-host it: `npm i lucide`, copy `node_modules/lucide/dist/umd/lucide.min.js` into the project, point `index.html` at it, and remove `https://unpkg.com` from the CSP in `vercel.json` and `server/src/app.js`.
- `privacy.html` and `terms.html` are plain-language starting points. Have them reviewed for your jurisdiction and organization.
- Task execution uses the configured OpenAI-compatible model to generate and persist deliverables. It does not perform external actions (such as editing repositories, sending email, or browsing) because no external tools are connected. Configure `OPENAI_API_KEY` to enable execution; without it, task runs return a clear configuration error.
- The JSON file is for local development only. Vercel uses Neon PostgreSQL when `DATABASE_URL` is configured.

## Project structure

```text
api/
  index.js           # Vercel serverless API entry point (all /api/* routes)
server/
  data/db.json       # Local development seed/store
  src/app.js         # Shared Express application
  src/index.js       # Local development server
  src/routes.js      # REST API routes
  src/ai.js          # Providers (OpenAI, Groq, Gemini, OpenRouter), routing, Maya replies + built-in planner
  src/builder.js     # Source-code deliverables: task classification, file-by-file generation
  src/store.js       # Neon PostgreSQL / local JSON persistence (optimistic concurrency)
  src/ratelimit.js   # In-memory rate limiter
test/                # node --test suites (npm test)
index.html
styles.css
app.js
privacy.html · terms.html · legal.css
logo.svg · logo-mark.svg · favicon.svg · og-image.svg · manifest.webmanifest
vercel.json
package.json
```

## License

Starter project for personal development and customization.

## Authentication, administrator, and AI provider setup

The workspace now requires an account. Public sign-up is disabled. The only initial administrator is `gabrielagsamosam@gmail.com`; that account is provisioned on the first login request using `ADMIN_PASSWORD`. Only this administrator can create or remove user accounts and configure provider API keys.

Before starting the server, copy `.env.example` to `.env` and set these required values:

- `ADMIN_PASSWORD`: strong password for the initial administrator (at least 12 characters).
- `SESSION_SECRET`: unique random secret, at least 24 characters.
- `ENCRYPTION_KEY`: a different unique random secret, at least 24 characters. Keep this value unchanged after saving provider keys or the stored keys cannot be decrypted.
- `DATABASE_URL`: required for persistent PostgreSQL storage on Vercel; local development can use the JSON store.

Start with `npm install` and `npm start`. Sign in using the administrator email and the `ADMIN_PASSWORD` you configured. Open **Settings** to add OpenAI, Groq, Google Gemini, or OpenRouter API keys. Keys are encrypted server-side and stored in the configured database; they are never sent back to the browser. Use **Refresh latest models** to retrieve the provider's current model list. The administrator can create accounts from the same Settings page. Give each new user their email and temporary password through a secure channel.

Changing `ADMIN_PASSWORD` after the administrator account has already been created does not reset that account's password. Use a password reset workflow or update the account record securely if you need to rotate it. Never commit `.env` or expose API keys in frontend code.


## AI Studio tools (added)

- **Project builder:** asks the configured AI provider for a bounded project (up to 12 files / 120 KB) and stores a downloadable ZIP artifact in the database.
- **Code sandbox:** sends code to the external Piston execution service (`emkc.org`). The code is not evaluated inside the NEXUS API server. Do not submit secrets or private source code unless you are comfortable sending it to that service.
- **Web research:** uses Tavily Search. Configure `TAVILY_API_KEY` in Vercel Project Settings → Environment Variables, then redeploy.
- **Multi-agent runs:** delegates sequentially to up to three active employees, passes each handoff to the next employee, stores step results, and creates a Markdown report. If `requireApproval` is enabled, the final report waits in Approvals.
- **Deliverables:** project ZIPs and agent reports are stored in the configured database. Keep the Neon database configured on Vercel; artifacts are not durable in serverless local filesystems.

AI Studio requires a configured OpenAI, Groq, Gemini, or OpenRouter key in the administrator Settings. Vercel function duration is set to 60 seconds; agent runs are deliberately limited to three employees to fit within that request window.


## Source-code deliverables (portfolios, websites, apps)

When a task asks an employee to **build** something, the deliverable is a downloadable **source-code ZIP**, not a block of text. Press **Run** on the task; when it finishes the card shows a **Source code (.zip)** button.

- **What counts as a build task?** Wording such as "Create a responsive professional portfolio", "Build a landing page", "Make a personal website" is detected automatically. Apps, APIs and scripts count when the assignee is in Development or Design. Writing, reviewing and research tasks ("Write copy for the website", "Review the landing page") stay written results. When creating a task you can override this in **Deliverable**: Automatic, Source code ZIP, or Written result.
- **Brief (optional)** on the task is passed to the employee: name, profession, projects, colours, links. Without it the site uses clearly marked placeholder text (search for `EDIT`).
- **What you get for a portfolio:** `index.html`, `styles.css`, `script.js` and `README.md` inside a named folder. Mobile-first and responsive, light and dark theme, accessible navigation, no external requests and no build step: unzip and open `index.html`, then upload the folder to GitHub Pages, Netlify or Vercel.
- **Other build tasks:** the model first plans the file list (up to 8 files), then writes each file.
- **Fits Vercel's 60 second limit:** files are written one model call at a time, a few per request, and the browser keeps asking until the project is complete. Finished files are saved, so after an error (rate limit, a model that ran out of output space) **Resume** continues with only the missing files. Close the tab and come back later: the task shows **Resume**.
- Downloads are kept for the newest 20 generated files, so download promptly.

## AI providers and which to use

| Provider | Recommended for | Notes |
| --- | --- | --- |
| **Groq** | Command Center chat, task routing, quick drafts and summaries | Very fast open models with small token allowances. Not recommended for building whole projects. |
| **OpenRouter** | Coding and website builds, or one key for many vendors | Default build model is the `~anthropic/claude-sonnet-latest` alias; choose any model in Settings. |
| **OpenAI** | General work, planning, coding | `gpt-4.1` is used for builds. |
| **Google Gemini** | Research, long documents, web UI coding | `gemini-2.5-pro` is used for builds. |

**Automatic routing for coding:** if the selected provider is Groq (or has no key), build tasks use the first configured provider of OpenRouter, OpenAI, Gemini instead, and the task card says so. An employee that is pinned to a specific provider and model on the Employees page is always respected; if that is Groq, you get a warning. Chat, planning and written tasks always use the provider you picked in Settings. Override the model used for builds with `OPENROUTER_CODE_MODEL`, `OPENAI_CODE_MODEL` or `GEMINI_CODE_MODEL`.

**OpenRouter setup:** create a key at openrouter.ai, then paste it in **Settings → AI provider API keys → OpenRouter** (or set `OPENROUTER_API_KEY`) and press **Refresh latest models**. Optional: `OPENROUTER_SITE_URL` and `OPENROUTER_APP_NAME` set the attribution OpenRouter shows for your app.
