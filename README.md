# NEXUS AI — Vercel-ready AI Workforce Dashboard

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
6. Deploy. Vercel detects `api/[...path].js` as a serverless API function.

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

## API endpoints

- `GET /api/health`
- `GET /api/overview`
- `GET`, `POST`, `PATCH /:id`, and `DELETE /:id` for `/api/employees`, `/api/tasks`, and `/api/approvals`
- `GET /api/activity` and `POST /api/activity`
- `POST /api/chat` (returns a clear not-configured response; it does not execute an AI agent)

## Important prototype limitations

- The existing dashboard interactions still primarily use browser `localStorage`; this upgrade makes the API deployable but does not yet migrate every UI action to API calls.
- The chat endpoint is a placeholder. No autonomous AI employees, computer-use actions, or external tools are executed.
- Add authentication, authorization, rate limiting, input validation and audit logging before exposing write endpoints to the public internet.
- The JSON file is for local development only. Vercel uses Neon PostgreSQL when `DATABASE_URL` is configured.

## Project structure

```text
api/
  [...path].js       # Vercel serverless API entry point
server/
  data/db.json       # Local development seed/store
  src/app.js         # Shared Express application
  src/index.js       # Local development server
  src/routes.js      # REST API routes
  src/store.js       # Neon PostgreSQL / local JSON persistence
index.html
styles.css
app.js
vercel.json
package.json
```

## License

Starter project for personal development and customization.
