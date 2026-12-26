# AMU Sales Intelligence Platform — Batch 12 Executive Handover

## Executive summary

The platform is suitable for a **synthetic-data demonstration of advisory sales, demand/inventory, product, customer, and installed-base workflows**. It is not verified against live AMU business data. Firebase sign-in, Gemini, Odoo staging, and Firestore emulator verification were blocked by unavailable credentials or services; no end-to-end business journey is claimed as live-verified.

The implementation keeps operational decisions in Odoo 18. The platform exposes read-only Odoo integration foundations and does not create official quotations, sales orders, service requests, repairs, or inventory transactions.c

## Capability and workflow status

| Capability / workflow | Status | Evidence and limitation |
|---|---|---|
| Executive overview and management metrics | Implemented but not verified end-to-end | Local UI and server calculations exist; current demonstration data is synthetic. No real performance result is asserted. |
| Product intelligence and deterministic solution compatibility | Implemented but not verified end-to-end | Catalog, alternatives, specifications, and compatibility checks have automated coverage. |
| Customer history, retention, and replenishment | Implemented but not verified end-to-end | Server-filtered customer intelligence is covered by automated tests; live customer records are unavailable. |
| Sales Copilot and advisory quotation drafts | Implemented but not verified end-to-end | Deterministic demo fallback and draft flow exist. Drafts are not official Odoo quotations; live Gemini is unavailable. |
| Demand and inventory decisions | Implemented but not verified end-to-end | Server-side forecasts and inventory indicators use available evidence; live stock, sales history, and policy fields are not verified. |
| Installed-base, warranty, lifecycle, and service assessment | Implemented for available records; live Odoo mapping not verified | Missing or invalid dates remain unknown/invalid; synthetic provenance is preserved. Catalog items and standard Odoo maintenance records are not treated as proof of installed customer assets. |
| Workflow A — customer sales opportunity | Implemented but not verified end-to-end | Components and tests cover portions; no authorized customer session traversed the complete UI journey. |
| Workflow B — demand/inventory decision | Implemented but not verified end-to-end | Domain/API calculations are covered; no live branch inventory journey was executed. |
| Workflow C — installed-base follow-up | Blocked for live data | Demo assessment exists; verified customer-owned Odoo assets and linked service records are unavailable. |
| Workflow D — management review and exports | Implemented but not verified end-to-end | Dashboard/export code exists; no complete authenticated management journey was executed. |

## Authentication and browser verification

| Check | Status | Result |
|---|---|---|
| Local sign-in page rendering | Verified | The local sign-in page rendered in the browser. |
| API health and unauthenticated access | Verified | Local health endpoint returned HTTP 200; `/api/auth/me` returned HTTP 401 without a session. |
| Real Firebase browser sign-in | Blocked | No authorized test account/session was available. The `127.0.0.1` attempt showed an unauthorized OAuth-domain warning and popup-blocked error; localhost popup attempts ended cancelled. |
| Workspace loading, token refresh, refresh while signed in, sign-out, expired sessions, multiple tabs, unauthorized-user UI, and live rate-limit behavior | Implemented but not verified in a real browser session | Authentication/API regression tests cover selected guards and errors, but cannot replace an authenticated browser test. |

Authentication was not weakened to make the demonstration pass.

## Odoo integration readiness

Mappings below are code-level mappings only; live `fields_get`, sample reads, and staging connectivity were not performed.

| Domain | Mapped Odoo model(s) | Confirmed in code | Missing / unconfirmed | Status and business impact |
|---|---|---|---|---|
| Products | `product.product`, `product.template`, `product.supplierinfo` | IDs, name, SKU/default code, category, active, list/cost values, supplier and lead-time relations | AMU brand/model, discount ceiling, warranty duration, yield, duty cycle, compatibility | Implemented but not live-verified; richer product recommendations require confirmed fields. |
| Customers | `res.partner` | Name/company/parent/type, city, contact, customer rank | Branch ownership, consent, segment, retention fields | Implemented but not live-verified; custom branch/consent mapping is needed for reliable scope and outreach. |
| Sales and quotations | `sale.order`, `sale.order.line` | Partner, state, date, totals, warehouse, product and quantities | Approval, lost-reason, and version metadata | Implemented but not live-verified; platform drafts do not create official quotations. |
| Inventory | `stock.quant`, `stock.location`, `stock.warehouse`, `stock.warehouse.orderpoint` | Product/location/warehouse, quantities, reservations, reorder minimum | Lead time, average demand, safety stock, EOQ policy fields | Partial policy coverage; shortage or excess conclusions depend on complete verified inputs. |
| Installed assets and warranty | Configurable custom model or `maintenance.equipment` | Name, serial, assignment/warranty dates, technician/location where present | Confirmed customer ownership, branch, AMU asset identifier, SKU/brand/status, consumable compatibility | Blocked pending AMU model/field confirmation. Standard `partner_id` on maintenance equipment is not assumed to be the customer. |
| Service history | Configurable custom model or `maintenance.request` | Equipment, request/schedule date, stage, assigned user, description where present | Customer link, labor/service cost, warranty claim, parts replaced | Blocked pending AMU model/field confirmation. Standard maintenance requests do not establish complete customer service history. |
| Manufacturer knowledge | Platform-managed RAG or configurable Odoo source | Document title/body when a source model is confirmed | Product/model relationship, source and access metadata | Demo RAG supported; Odoo document source is unverified. |

Branch association uses warehouse IDs where mapped. There is no verified Odoo `company_id` entitlement crosswalk; multi-company isolation must be designed and staging-tested before production use.

**Next Odoo milestone:** provide authorized staging URL/database/read-only account and approved model/field access; run schema discovery and sample reads; confirm AMU customer-branch and company-entitlement mappings; identify supported installed-asset, warranty, and service models/custom fields; validate record completeness and freshness with business owners. Keep mutations disabled.

## Gemini and RAG

| Check | Status | Result |
|---|---|---|
| Deterministic Copilot fallback and lexical/document retrieval | Implemented; automated coverage executed | Demo mode does not require live Gemini credentials. Retrieval tests use controlled fixtures, not a live AMU/manufacturer corpus. |
| Live Gemini completions and embeddings | Blocked | No `GEMINI_API_KEY` was configured. |
| Live citation accuracy and external-document sufficiency | Blocked | No live indexed manufacturer corpus was available. Automated retrieval evaluations do not establish live-source accuracy. |
| Branch/role filtering before AI context and deterministic compatibility authority | Implemented; automated tests executed | The tested paths preserve authorization filters and deterministic compatibility results; no live AI integration was exercised. |

## Data trustworthiness and security

| Domain | Source/provenance | Readiness and limitation |
|---|---|---|
| Products, customers, sales, inventory | Synthetic demonstration dataset by default | Clearly labeled as synthetic; no live completeness or freshness percentage is asserted. |
| Installed assets, warranty, service | Synthetic demonstration records by default; Odoo mapping unverified | Missing/invalid dates remain explicit; standard maintenance records do not prove customer ownership. No live asset/service coverage is asserted. |
| Manufacturer documents | Platform-managed demo content or authorized indexed documents | Live corpus and live embedding/citation behavior were not verified. |
| Branch and role authorization | Server-resolved identity and scope | Automated tests cover branch isolation, PII/financial filtering, service/asset redaction, and AI authorization paths. Live Firebase sessions and Odoo company-level scope remain unverified. |

Automated security coverage includes server-side token authorization, branch-scoped data, role-based PII/financial redaction, RAG access checks, API validation/error handling, audit behavior, and read-only Odoo boundaries. Synthetic provenance is retained in the demo data. Firestore emulator execution was unavailable because Firebase CLI, Java, and an emulator host were not available.

## Automated validation record

These are local automated results; none represents a live end-to-end business workflow verification.

| Validation | Status | Result |
|---|---|---|
| TypeScript (`npm run lint`) | Verified | Passed. |
| Production build (`npm run build`) | Verified | Passed; emitted the existing Vite `__dirname` and >500 kB chunk warnings. |
| Firestore rules lint (`npx eslint firestore.rules`) | Verified | Passed. |
| Full sequential test suite | Verified | 21 test files; 81 tests, 80 passed, 0 failed, 1 skipped. The Firestore emulator case was skipped because `FIRESTORE_EMULATOR_HOST` was unset and Firebase CLI/Java were unavailable. |
| Firestore emulator tests | Blocked | Firebase CLI / Java / emulator host unavailable. |
| `git diff --check` | Verified | Passed after code changes; rerun after final documentation edit and before commit. |

Existing non-blocking build warnings include Vite's `__dirname` config-loader notice and a minified JavaScript chunk over 500 kB. Existing Express rate-limit default-export deprecation warnings appear in tests.

## Changed files

- `README.md`
- `src/App.tsx`
- `src/components/AssetsServiceView.tsx`
- `src/components/OverviewView.tsx`
- `src/components/ReportsIntegrationsAdminView.tsx`
- `src/engines/pricingAndAssets.ts`
- `src/server/aiGateway.ts`
- `src/server/domainDataSource.ts`
- `tests/authorization-batch2b.test.ts`
- `tests/frontend-auth-workspace-2c1.test.ts`
- `tests/frontend-operational-migration-2c2-2c3.test.ts`
- `tests/installed-base-batch11.test.ts`
- `BATCH12-EXECUTIVE-HANDOVER.md`

## Git delivery

| Item | Status |
|---|---|
| Branch | `v2` |
| Commit and push | Recorded in the accompanying completion report; this handover is included in the delivery. |

## Deployment prerequisites and next milestones

1. Provide authorized Firebase test credentials and approved browser domains; execute real sign-in, workspace load, token refresh, multi-tab, expiry, sign-out, and rate-limit journeys.
2. Provide authorized Odoo staging access and confirm model/field mappings, company/branch entitlements, and customer-owned asset/service relationships.
3. Provide a server-side Gemini key and authorized manufacturer-document corpus; verify citations, insufficient evidence, unsupported questions, and sensitive-context exclusion live.
4. Run Firestore emulator security tests in a Java/Firebase CLI-enabled environment.
5. Validate synthetic-to-live data migration and data ownership/completeness with AMU domain owners before management uses operational KPIs.

No secrets, credentials, or customer/financial exports are included in this handover.
