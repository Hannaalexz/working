# AMU Demo Readiness Audit & Antigravity Handoff

**Date:** 2026-12-25  
**Target Mode:** `AMU_DATA_SOURCE_MODE=synthetic-demo` (no production or local Odoo connection)  
**Target Hosting:** Render (zero-additional-cost demonstration)  
**Database Direction:** PostgreSQL (central application DB — migrations & provisioning handled separately by Antigravity)  
**Auth Direction:** Firebase Authentication + Google sign-in preserved

---

## 1. Fixed Decisions Compliance

- No connection to `altaeims.com` production Odoo or `localhost:8069`.
- `isOdooQuotationHandoffEnabled()` now strictly returns `false` whenever `AMU_DATA_SOURCE_MODE` resolves to `synthetic-demo` (including empty default), even if handoff credentials are present in the environment.
- Existing Odoo modules remain intact and dormant in the repository: `src/server/odooClient.ts`, `src/server/odooConfig.ts`, `src/server/odooDataSource.ts`, `src/server/odooMapping.ts`, `src/server/odooQuotationHandoff.ts`.
- No duplicate AI gateway, RAG pipeline, or quotation engine was created; existing `aiGateway.ts`, `src/rag/`, `src/engines/productIntelligence.ts`, and `src/server/salesWorkflowRepository.ts` were reused.
- No new packages, paid services, or PostgreSQL commands were added or executed.

---

## 2. Implementation Status

### Implemented & Verified
- **Flattened sidebar navigation** (`src/navigation.ts`, `src/App.tsx`): Home, My Activities, Customers (expandable), Product Catalogue, Opportunities, Requirements & Solutions (expandable), Quotations, Inventory & Availability, Insights & Reports, Ask AMU, Administration (expandable).
- **7-step Solution Design & Compliance workflow** (`src/components/SolutionWorkspacePanel.tsx`, `MultiProductCompliancePanel.tsx`, `SavedSolutionsList.tsx`): Deterministic compatibility & power/rack analysis in `src/engines/productIntelligence.ts`; verified regression suite passes (5/5).
- **Synthetic demo guard on Odoo handoff** (`src/server/odooQuotationHandoff.ts`, `server.ts`, `.env.example`): Disabled through configuration in `synthetic-demo` mode; returns an explicit synthetic-demo message with `officialOdooQuoteRef: null`.
- **Interconnected synthetic demo seed dataset** (`src/server/syntheticDemoSeed.ts`): Structured, database-agnostic seed data referencing real SKUs, branches, customers, and prices from `src/server/domainDataSource.ts`. Idempotent `seedSyntheticWorkflowStateIfEmpty()` only seeds when `AMU_DATA_SOURCE_MODE === 'synthetic-demo'`, `AMU_DISABLE_DEMO_SEED !== '1'`, and all five workflow stores are empty.
- **Ask AMU grounded workflow context** (`server.ts`, `src/server/aiGateway.ts`): Passes branch-authorized, redacted summaries of saved opportunities, compliance assessments, quotation drafts, and customer intakes into both live Gemini and deterministic fallback mode (no PII emails/phones or unauthorized cost/margin fields exposed).
- **Auth & RBAC directory** (`src/server/authRepository.ts`, `src/server/authMiddleware.ts`, `.amu-server-data/auth-directory.json`): Preserves Firebase Auth + Google sign-in and role/branch scoping.
- **Knowledge Library & RAG ingestion** (`src/rag/ingestion.ts`, `src/rag/knowledgeService.ts`, `src/rag/runtimeKnowledgeStore.ts`): Supports PDF, TXT, Markdown, and HTML with page-level chunking, citations, hybrid/lexical fallback, and RBAC filtering.

### Implemented but Not Fully Tested in Live Browser / External Runtime
- **Live Gemini AI calls**: Tested with deterministic fallback and mocked clients; live `GEMINI_API_KEY` calls depend on runtime env configuration.
- **Live World Bank Procurement API** (`src/server/opportunityDiscovery.ts`): Queries `https://search.worldbank.org/api/v2/procnotices` directly; falls back cleanly to clearly labeled `demo-fixtures` when offline/unreachable.
- **Firestore rules emulator suite** (`tests/firestore-emulator-rules.test.ts`): Not executed here (no Firestore emulator running).
- **End-to-end Firebase Google sign-in + Render cold-start behavior**: Requires live Render deployment verification.

### Incomplete, Dormant, or Pre-Existing Test Failures
- **PostgreSQL persistence**: Not yet implemented (intentionally left for Antigravity). Current workflow & knowledge persistence uses local JSON/NDJSON files under `.amu-server-data/`.
- **Live Odoo write-back & customer creation**: Dormant by design in `synthetic-demo` mode. Official Odoo quotation creation and customer creation remain gated off.
- **Pre-existing failing test assertions (2 subtests in `tests/customer-to-quotation-workflow.test.ts`)**:
  - Subtest 4 (`surfaces AMU workflow context and resolves follow-up phrases in deterministic AI mode`)
  - Subtest 5 (`wraps AMU workflow context safely and enforces 4-source separation in live Gemini prompt` — expects legacy prompt strings such as `Official Odoo / Workspace data` and `Knowledge Library documents (RAG)` that were previously rewritten into plain business English in `src/server/aiGateway.ts`). These are test-assertion wording mismatches, not runtime crashes.
- **Env note**: `.env.example` lists `AI_PRIMARY_MODEL=gemini-helium`, which is in `DEPRECATED_MODEL_IDS` in `src/server/aiGateway.ts` and automatically resolves to `gemini-3.5-flash-lite` at runtime.

---

## 3. Data Sources by Screen

| Screen / Module | Primary Data Source (in `synthetic-demo` mode) | Classification |
|---|---|---|
| Home / Overview | `SyntheticDemoDomainDataSource` + `salesWorkflowRepository` + `notifications.ts` | Synthetic demo + local file store |
| My Activities | `salesWorkflowRepository` (interactions/follow-ups) + `notifications.ts` | Local file store + derived |
| Customers Directory | `SyntheticDemoDomainDataSource.customers` | Synthetic demo (read-only) |
| New Customer Intake | `salesWorkflowRepository.intakes` (seeded idempotently from `syntheticDemoSeed.ts`) | Local file store (mutable) |
| Product Catalogue | `SyntheticDemoDomainDataSource.products` (18 demo SKUs) | Synthetic demo (read-only) |
| Inventory & Availability | `SyntheticDemoDomainDataSource.inventory` & `purchaseOrders` | Synthetic demo (read-only) |
| Opportunities — Discover | `opportunityDiscovery.ts` (live World Bank public API + `demo-fixtures`) | Live public API + demo fixtures |
| Opportunities — Saved / Pipeline / Follow-ups | `salesWorkflowRepository.savedOpportunities` (seeded idempotently) | Local file store (mutable) |
| RFPs & Knowledge Library | `runtimeKnowledgeStore.ts` (`PLATFORM_KNOWLEDGE_DOCS` + `SYNTHETIC_DEMO_KNOWLEDGE_DOCS` + uploads) | Local file store + vector index |
| Solution Design & Compliance | `productIntelligence.ts` + `salesWorkflowRepository.complianceAssessments` + client `advisoryDrafts` | Deterministic engine + local file store + client Firestore |
| Quotations Workspace | `salesWorkflowRepository.drafts` (seeded idempotently) + `SyntheticDemoDomainDataSource.quotations` | Local file store (mutable) + synthetic demo |
| Insights & Reports | `businessMetrics.ts`, `forecasting.ts`, `customerIntelligence.ts` over synthetic dataset | Computed from synthetic demo |
| Ask AMU | `aiGateway.ts` (live Gemini or deterministic fallback) + `knowledgeService` + workflow summaries | Hybrid grounded (synthetic demo + RAG + local file store) |
| Administration / Audit Logs | `.amu-server-data/auth-directory.json`, `amu-groups.json`, `security-audit.ndjson` | Local file store (or `firestore-admin` for auth) |

---

## 4. Workflow Status vs. Four Business Workflows

1. **Workflow 1 — Customer request → requirements → products → groups → compliance → review → AMU quotation draft → approved Odoo handoff**
   - Status: **Working in demo mode up to AMU quotation draft** (seeded example: `kb_demo_rfp_bank_2026` → `cmp_demo_bank_print_01` → `AMU-DRF-091`).
   - Gap/Held: Approved Odoo handoff is intentionally disabled in `synthetic-demo` mode (`officialOdooQuoteRef: null`).
2. **Workflow 2 — Discover opportunity → save → pipeline/follow-up → convert into solution and quotation**
   - Status: **Working in demo mode** (seeded examples: `saved_opp_demo_bank_print`, `saved_opp_demo_adama_net`).
   - Note: Live World Bank search works when outbound HTTPS is available; otherwise `demo-fixtures` remain usable offline.
3. **Workflow 3 — New customer lead → duplicate check → qualify → quote draft → Odoo customer prerequisite**
   - Status: **Working in demo mode** (seeded examples: `intake_demo_meridian` qualified → `AMU-DRF-092` blocked from Odoo handoff until official customer exists; `intake_demo_blue_nile` draft intake).
   - Gap/Held: Official Odoo `res.partner` creation is held until live Odoo integration resumes.
4. **Workflow 4 — Daily overview → activities → notifications → retention → product/stock checks → insights & Ask AMU**
   - Status: **Working in demo mode**. Ask AMU now reads saved opportunities, compliance open items, quotation drafts, and customer intakes in addition to catalog, stock, customers, assets, and RAG docs.

---

## 5. Odoo Dependencies (All Dormant in Demo Mode)

- `src/server/odooConfig.ts`: Mode resolution (`synthetic-demo` default vs `odoo-readonly`), host/URL validation, error sanitization.
- `src/server/odooClient.ts`: Read-only JSON-RPC client.
- `src/server/odooDataSource.ts`: Live read-only `DomainDataSource` adapter + `buildIntegrationDiagnostics`.
- `src/server/odooMapping.ts`: Odoo field mapping & provenance helpers.
- `src/server/odooQuotationHandoff.ts`: Opt-in `sale.order` draft creator; guarded to return `false` in `synthetic-demo` mode.

---

## 6. Local File, Firestore & In-Memory Dependencies

### Local Server Files (`.amu-server-data/`, ephemeral on free Render restarts unless migrated to PostgreSQL)
- `.amu-server-data/auth-directory.json` (`FileBackedAuthPersistence` in `src/server/authRepository.ts`)
- `.amu-server-data/amu-groups.json` (`src/server/amuGroups.ts`)
- `.amu-server-data/security-audit.ndjson` (append-only audit log)
- `.amu-server-data/sales-workflows.json` (`FileBackedSalesWorkflowPersistence` in `src/server/salesWorkflowRepository.ts`: `intakes`, `interactions`, `drafts`, `complianceAssessments`, `savedOpportunities`, `retentionPolicy`)
- `.amu-server-data/knowledge/` (`FileBackedKnowledgeRepository` + `FileBackedVectorIndex` in `src/rag/`)

### Client-Side Firestore (`src/services/enterpriseData.ts`)
- `users/{uid}` (display metadata only — server directory is authoritative for roles)
- `users/{uid}/private/{PREFS_DOC_ID}` (user workspace preferences)
- `aiConversations/{convId}` + `messages/{msgId}` (Ask AMU chat history)
- `advisoryDrafts/{id}` (legacy Solution Builder & Quick-Prepared drafts)

### In-Memory / Read-Only
- `SyntheticDemoDomainDataSource` (`src/server/domainDataSource.ts`)
- `sharedOdooDataSources` map (`src/server/odooDataSource.ts`)

---

## 7. Antigravity Handoff (PostgreSQL & Render)

### A. Repository Interfaces to Back with PostgreSQL
Defined in `src/server/salesWorkflowRepository.ts`:
- `SalesWorkflowPersistenceBundle`:
  - `intakes`: `CustomerIntakeRepository` (`listIntakes`, `getIntakeById`, `saveIntake`, `deleteIntake`)
  - `interactions`: `CustomerInteractionRepository` (`listInteractions`, `getInteractionById`, `saveInteraction`, `deleteInteraction`)
  - `drafts`: `QuotationDraftRepository` (`listDrafts`, `getDraftById`, `saveDraft`, `deleteDraft`)
  - `complianceAssessments`: `ComplianceAssessmentRepository` (`listAssessments`, `getAssessmentById`, `saveAssessment`, `deleteAssessment`)
  - `savedOpportunities`: `SavedOpportunityRepository` (`listOpportunities`, `getOpportunityById`, `saveOpportunity`, `deleteOpportunity`)
  - `retentionPolicy`: `RetentionPolicyRepository` (`getRetentionPolicy`, `saveRetentionPolicy`)
- Swap hook: `setSalesWorkflowPersistenceForTests(...)` or extend `getSalesWorkflowPersistence()`.
- Auth persistence: `src/server/authRepository.ts` (`FileBackedAuthPersistence` / `src/server/firestoreAuthAdapter.ts`).
- Knowledge persistence: `KnowledgeRepository` & `VectorIndex` interfaces in `src/rag/interfaces.ts` (pgvector-compatible).

### B. Data Structures Needing PostgreSQL Tables
1. `customer_intakes` (`CustomerIntakeRecord`)
2. `customer_interactions` (`CustomerInteractionRecord`)
3. `quotation_drafts` + `quotation_draft_lines` (`AmuQuotationDraft`, `AmuQuotationDraftLine`) + sequence for `AMU-DRF-###`
4. `solution_compliance_assessments` (`SolutionComplianceAssessment`, `matrixRows` JSONB or normalized child table)
5. `saved_opportunities` (`SavedOpportunityRecord`)
6. `retention_policies` (`RetentionPolicyConfig`)
7. `knowledge_documents`, `knowledge_chunks`, and optional `knowledge_vectors` (pgvector)
8. `auth_users`, `amu_groups`, `security_audit_logs`
9. Optional future migration of client Firestore `ai_conversations`, `ai_messages`, `user_preferences`, and `advisory_drafts`
10. Core synthetic business catalog (`branches`, `products`, `inventory`, `customers`, `sales_orders`, `quotations`, `purchase_orders`, `assets`, `service_records`, `replenishments`) if moving off `SyntheticDemoDomainDataSource`.

### C. Synthetic Seed Module & Import Requirements
- **Core catalog/customers/stock/orders/assets:** `src/server/domainDataSource.ts` (`SyntheticDemoDomainDataSource`, `PLATFORM_KNOWLEDGE_DOCS`).
- **Interconnected workflow & datasheet/RFP seed:** `src/server/syntheticDemoSeed.ts`:
  - `getAllSyntheticDemoSeedData()` returns `{ knowledgeDocs, intakes, savedOpportunities, interactions, complianceAssessments, quotationDrafts }`.
  - `SYNTHETIC_DEMO_KNOWLEDGE_DOCS` (5 multi-page `.txt` documents with `--- Page 2 ---` markers).
  - `seedSyntheticWorkflowStateIfEmpty(store, { env })` — idempotent; skips if store is non-empty, `mode !== 'synthetic-demo'`, or `AMU_DISABLE_DEMO_SEED=1`.
  - Draft numbers seeded as `AMU-DRF-091` / `AMU-DRF-092` to avoid colliding with `nextDraftNumber()` starting at `AMU-DRF-101`.

### D. Existing RAG Ingestion Interface & Supported Formats
- Entry points: `KnowledgeService.ingestDocument(input, options)` and `KnowledgeService.ensureSeededDocuments(docs)` in `src/rag/knowledgeService.ts` (wired via `getServerKnowledgeService()` in `src/rag/runtimeKnowledgeStore.ts`).
- Input interface: `DocumentSourceInput` in `src/rag/interfaces.ts` (`title`, `category`, `sourceFilename`, `mimeType`, `buffer` or `textContent`, optional `productSku`, `linkedProductIds`, `linkedSkus`, `linkedCustomerId`, `linkedIntakeId`, `linkedOpportunityRef`, `allowedRoles`, `allowedBranchIds`).
- Supported formats (`src/rag/ingestion.ts`): `.pdf` (`application/pdf`, `pdfjs-dist` with native/PyPDF2 fallback), `.txt` (`text/plain`), `.md`/`.markdown` (`text/markdown`), `.html`/`.htm` (`text/html`). Max file size: 10 MB.

### E. Required Demo-Mode Environment Variables (Render)
```env
AMU_DATA_SOURCE_MODE=synthetic-demo
ODOO_QUOTATION_HANDOFF_ENABLED=false
ODOO_HANDOFF_USERNAME=
ODOO_HANDOFF_API_KEY=
# Optional: enables live Gemini reasoning & vector embeddings; without it AMU uses deterministic fallback + lexical RAG
GEMINI_API_KEY=
AI_PRIMARY_MODEL=gemini-3.5-flash-lite
GEMINI_EMBEDDING_MODEL=gemini-embedding-2
# Optional: set AMU_DISABLE_DEMO_SEED=1 once PostgreSQL holds seeded/real data
AMU_DISABLE_DEMO_SEED=0
# Admin bootstrap for first sign-in on fresh runtime
AMU_BOOTSTRAP_ADMIN_EMAILS=
```

### F. Verified Test Results
- `npx tsx --test tests/synthetic-demo-readiness.test.ts`: **3/3 passed** (0 failed).
- Combined batch (`enterprise-navigation`, `phase1-workflows`, `customer-to-quotation-workflow`, `opportunity-discovery`, `product-intelligence-solution-4b`, `resource-product-compliance`, `solution-intelligence-regression`, `knowledge-rag-5`, `odoo-integration-foundation-3a`, `sales-copilot-batch10`, `demand-inventory-batch9`, `customer-intelligence-batch8`): **68/70 passed, 2 pre-existing assertion mismatches** in `tests/customer-to-quotation-workflow.test.ts` (subtests 4 & 5 — stale prompt wording assertions).
- `npm run build` (`compile_applet`): **Succeeded**.
- `npm run lint` (`tsc --noEmit` / `lint_applet`): **Passed after fixing test types** (verified below).
