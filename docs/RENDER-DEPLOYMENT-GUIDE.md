# AMU Render Free Deployment & Free PostgreSQL Guide

## 1. Zero-Cost Architecture Summary

- **Web Service:** Render Free Web Service ([render.yaml](../render.yaml))
  - Binds to `0.0.0.0:$PORT` (Render injects `PORT`).
  - Free plan spins down after idle time (~15 min) and wakes on HTTP requests.
  - Build command: `npm ci && npm run build`
  - Start command: `npm run db:migrate && npm start`
  - Health check: `GET /api/health` (returns HTTP `200` when healthy, `503` if `DATABASE_URL` is configured but unreachable; reports `dataBackend`, `authBackend`, `workflowBackend`, `knowledgeBackend`, `conversationBackend`, `migrationUrlConfigured`, `odooEnabled`, `odooHandoffEnabled`).
- **Database Privilege Separation:**
  - `DATABASE_MIGRATION_URL` (`amu_migrator`): Used only by `npm run db:migrate` for DDL (`CREATE`/`ALTER`).
  - `DATABASE_URL` (`amu_app`): Used by the running server for DML only (`SELECT`/`INSERT`/`UPDATE`/`DELETE`).
  - `amu_security_audit` is append-only (`SELECT`, `INSERT` only for `amu_app`; no `UPDATE`, `DELETE`, `TRUNCATE`).
  - `schema_migrations` is read-only (`SELECT` only for `amu_app`).
  - If all migrations are already applied, `npm run db:migrate` checks `schema_migrations` via `SELECT` and succeeds cleanly even without DDL privileges on `DATABASE_URL`.
- **Odoo Status:** Strictly disabled (`AMU_DATA_SOURCE_MODE=synthetic-demo`, `ODOO_QUOTATION_HANDOFF_ENABLED=false`). Zero outbound calls to `altaeims.com` or `localhost:8069`.
- **Authentication:** Firebase Authentication + Google sign-in preserved.
- **Persistence:** Auth directory, groups, branch assignments, audits, sales workflows, catalog/CRM synthetic data, knowledge docs/chunks/vectors + small original files (`BYTEA`, <= 5 MB/doc), AI conversations/messages, and user preferences live in PostgreSQL. Nothing critical depends on Render's ephemeral filesystem.

## 2. Free Hosted PostgreSQL Comparison (Checked 2026-12)

| Provider | Storage | Compute / Connections | Sleep / Expiration | Recommendation |
|---|---|---|---|---|
| **Neon Free** | **1 GB per project** (20 GB account total) | 100 CU-hours/mo per project (~400 hrs at 0.25 CU), autoscale up to 2 CU (~8 GB RAM); up to **10,000 pooled connections** (PgBouncer) / ~112 direct | Scales to zero after **5 min idle**; **no 30-day expiration** | **Recommended** for temporary zero-cost demo |
| **Supabase Free** | **500 MB DB** + 1 GB file storage | Shared Nano compute (~500 MB RAM) | **Pauses after 7 days of inactivity** (manual unpause required) | Alternative (unpause before demos) |
| **Render Free Postgres** | **1 GB fixed SSD** | 1 active free DB per workspace | **Expires 30 days after creation**; deleted after 14-day grace period | Avoid for multi-month demos |

> **Never expose your local PostgreSQL database (`localhost:5432`) directly to the public internet.**

## 3. Required Render Environment Variables

Set these in the Render Dashboard (**never commit secrets to Git**):

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `AMU_DATA_SOURCE_MODE` | `synthetic-demo` |
| `AMU_DATA_BACKEND` | `postgres` |
| `AMU_AUTH_STORE` | `postgres` |
| `AMU_WORKFLOW_STORE` | `postgres` |
| `AMU_KNOWLEDGE_STORE` | `postgres` |
| `DATABASE_URL` | Hosted PostgreSQL connection string (`amu_app` or pooled runtime role) with `?sslmode=require` |
| `DATABASE_MIGRATION_URL` | Direct (non-pooled) migration connection string (`amu_migrator` or owner role) with `?sslmode=require` |
| `ODOO_QUOTATION_HANDOFF_ENABLED` | `false` |
| `AMU_DISABLE_DEMO_SEED` | `1` (after running `npm run db:seed` once) |
| `GEMINI_API_KEY` | Optional (without it AMU runs deterministic fallback + lexical RAG) |
| `AI_PRIMARY_MODEL` | `gemini-3.5-flash-lite` |
| `GEMINI_EMBEDDING_MODEL` | `gemini-embedding-2` |
| `AMU_BOOTSTRAP_ADMIN_EMAILS` | Your initial admin Google email |
| `AMU_ADMIN_BOOTSTRAP_SECRET` | Random secret for first-time admin bootstrap |

> **Neon note:** Use Neon's **pooled** connection string for `DATABASE_URL` and **direct** connection string for `DATABASE_MIGRATION_URL`.

## 4. Firebase Console Action Required

After Render assigns your public domain (e.g., `amu-sales-intelligence-demo.onrender.com`):
1. Open **Firebase Console → Authentication → Settings → Authorized domains**.
2. Add your Render hostname (`<your-service>.onrender.com`).
3. Verify Google sign-in works on the Render URL.

## 5. One-Time Local PostgreSQL Setup (pgAdmin)

Do **not** touch `mydb11` or any Odoo database. Use pgAdmin's Query Tool in two steps:

1. **Connected to `postgres` database as `postgres`:**
   Open [db/setup_local_amu_demo.sql](../db/setup_local_amu_demo.sql), replace `CHANGE_ME_MIGRATOR_PASSWORD` and `CHANGE_ME_APP_PASSWORD` with strong local passwords, and execute. *(If pgAdmin reports `CREATE DATABASE cannot run inside a transaction block`, run the `CREATE DATABASE amu_demo ...` line on its own, then run the `REVOKE`/`GRANT` lines.)*
2. **Connected to `amu_demo` database as `postgres` (or `amu_migrator`):**
   Open [db/setup_local_amu_demo_step2_schema.sql](../db/setup_local_amu_demo_step2_schema.sql) and execute once.
3. **Update local `.env` (do not commit or share passwords):**
   ```env
   DATABASE_URL=postgresql://amu_app:<YOUR_APP_PASSWORD>@127.0.0.1:5432/amu_demo
   DATABASE_MIGRATION_URL=postgresql://amu_migrator:<YOUR_MIGRATOR_PASSWORD>@127.0.0.1:5432/amu_demo
   ```
4. **Run migrations (auto-applies [db/harden_app_role.sql](../db/harden_app_role.sql)), seed, and verify:**
   ```powershell
   npm run db:migrate
   npm run db:seed
   npx tsx --test tests/postgres-foundation.test.ts
   ```
5. **Inspect in pgAdmin:** Expand `amu_demo` → `Schemas` → `public` → `Tables`.

## 6. First-Time Hosted Database Setup (Neon Free)

1. Create a free Neon project (no billing enabled).
2. Run migrations once using the direct connection string:
   ```bash
   DATABASE_MIGRATION_URL="<neon-direct-url>" DATABASE_URL="<neon-pooled-url>" npm run db:migrate
   ```
3. Run the idempotent synthetic seed once:
   ```bash
   DATABASE_URL="<neon-direct-url>" npm run db:seed
   ```
4. Confirm `AMU_DISABLE_DEMO_SEED=1` in Render environment variables so restarts never re-run seed logic.
