# AMU Sales Intelligence — Local Windows & VS Code Setup Guide

This guide covers running **AMU Sales Intelligence** locally in VS Code on Windows on port `3000`, with optional **Gemini API** (live AI + vector RAG embeddings) and local **Odoo 18** (`http://localhost:8069`, database `mydb11`).

No Google AI Studio runtime dependency is required to run this application locally.

---

## 1. Prerequisites

- **Node.js** 20 LTS or 22+ (`node -v`)
- **npm** 10+ (`npm -v`)
- **Git** and **VS Code**
- *(Optional, for live AI & vector RAG)* A server-side **Gemini API key**
- *(Optional, for live ERP data)* Local **Odoo 18** running at `http://localhost:8069` with database `mydb11`

---

## 2. Clone & Install

```powershell
git clone <your-repo-url>
cd <repo-folder>
npm install
```

---

## 3. Configure `.env` (Never Commit Secrets)

Copy `.env.example` to `.env`:

```powershell
Copy-Item .env.example .env
```

`.env` and `.amu-server-data/` are already excluded in `.gitignore`.

### Minimum settings for local demo with live Gemini

```env
PORT=3000
NODE_ENV=development
AMU_DATA_SOURCE_MODE=synthetic-demo

GEMINI_API_KEY=<your-local-gemini-api-key>
AI_PRIMARY_MODEL=gemini-helium
GEMINI_EMBEDDING_MODEL=gemini-embedding-2
GEMINI_EMBEDDING_DIMENSIONS=768
GEMINI_EMBEDDING_INDEX_VERSION=1
```

> Google AI Studio Secrets do **not** transfer through GitHub. Set your local `GEMINI_API_KEY` directly in your local `.env` file. Never place `GEMINI_API_KEY` in frontend code or `VITE_*` variables.

### Odoo 18 settings (when Antigravity connects local `mydb11`)

```env
AMU_DATA_SOURCE_MODE=odoo-readonly
ODOO_BASE_URL=http://localhost:8069
ODOO_DB=mydb11
ODOO_AUTH_METHOD=api_key
ODOO_USERNAME=<your-odoo-user>
ODOO_API_KEY=<your-odoo-api-key>
ODOO_ALLOW_INSECURE_HTTP=true
ODOO_ALLOWED_HOSTS=localhost,127.0.0.1
```

Leave `AMU_DATA_SOURCE_MODE=synthetic-demo` until Odoo credentials are verified by Antigravity.

---

## 4. Start the Application

```powershell
npm run dev
```

This runs Express + Vite middleware together (`tsx server.ts`) on **`http://localhost:3000`**.

To verify health and mode without exposing secrets:

```powershell
Invoke-RestMethod http://localhost:3000/api/health
```

Expected fields:
- `status`: `"ok"`
- `port`: `3000`
- `dataSourceMode`: `"synthetic-demo"` or `"odoo-readonly"`
- `aiConfigured`: `true` when `GEMINI_API_KEY` is set, otherwise `false`
- `aiModel`: `"gemini-helium"` when configured, otherwise `"not-configured"`
- `embeddingConfigured`: `true` when `GEMINI_API_KEY` is set, otherwise `false`
- `ragMode`: `"hybrid-ready"` when configured, otherwise `"lexical-only"`
- `authBackend`: `"file-store"` (default local persistence in `.amu-server-data/`)
- `authDurable`: `true`

---

## 5. Rebuild RAG Vector Index (Optional, When Gemini Key Is Set)

Without `GEMINI_API_KEY`, the existing `KnowledgeService` automatically uses lexical-only retrieval with citations.

Once `GEMINI_API_KEY` is set locally and documents are loaded, an authorized administrator can trigger vector indexing via the **Ask AMU → Knowledge Library → Rebuild Vector Index** button or `POST /api/knowledge/reindex` with a valid Bearer ID token.

---

## 6. Verification Commands (Windows PowerShell)

```powershell
# TypeScript check
npm run lint

# Production frontend build
npm run build

# Automated test suite
$env:AMU_SKIP_SERVER_LISTEN='1'
$files = Get-ChildItem -Path tests -Filter *.test.ts | Sort-Object Name | ForEach-Object { "tests/" + $_.Name }
npx tsx --test --test-concurrency=2 $files
```

---

## 7. Security & Demo Checklist

- [ ] `.env` is NOT staged in Git (`git status`).
- [ ] No real API keys or Odoo passwords appear in `.env.example`, frontend code, logs, or API responses.
- [ ] Keep Odoo port `8069` local only — do not expose it publicly.
- [ ] Keep `group_amu_admin` isolated from business agents unless explicitly assigned via AMU group management.
- [ ] Keep Odoo handoffs explicitly confirmed by a human operator; AMU never silently writes official Odoo records.
