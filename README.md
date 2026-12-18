# AMU Sales Intelligence Platform

Commercial analytics, demand forecasting, product intelligence, deterministic solution building, quotation guidance, and source-grounded technical RAG for AMU office equipment, IT hardware, and consumables distribution.

---

## 1. Project Overview

The **AMU Sales Intelligence Platform** equips AMU sales, inventory, asset management, finance, and executive teams with an external decision-support layer designed around **Odoo 18** as the operational system of record:

- **Executive Operations Overview & Canonical Metrics**: Branch-scoped revenue, order volume, AOV, chronological revenue trends, category performance, best-selling SKUs, customer retention indicators, and stock risk summaries defined deterministically in [`src/engines/businessMetrics.ts`](src/engines/businessMetrics.ts) and served from `GET /api/analytics/summary`.
- **Product Intelligence & Deterministic Solution Builder**: Catalog search across AMU IT infrastructure categories, side-by-side specification comparisons, alternative/related product discovery, and deterministic compatibility checks (interfaces, power budgets, form factor, required accessories, software dependencies) via [`src/engines/productIntelligence.ts`](src/engines/productIntelligence.ts).
- **Demand & Inventory Intelligence**: Server-computed product/category demand, trailing-average forecasts with rolling backtests, stock availability, evidence-based shortage/slow-moving/high-cover flags, and explicit data sufficiency through `GET /api/analytics/demand-inventory`.
- **Advisory Quotation & Policy Validation**: Deterministic tax, discount ceiling, gross-margin visibility, stock warnings, approval flagging, session draft management, PDF quotation export, and server verification via `POST /api/pricing/calculate`. (Official quotations remain in Odoo 18.)
- **AI Sales Copilot & Sales Opportunity Intelligence**: Evidence-grounded product discovery, RAG-backed technical explanations, deterministic solution compatibility, explainable customer opportunities, server-side advisory quotation drafts, and a deterministic chat fallback when Gemini credentials are unavailable. Official sales transactions remain in Odoo 18.
- **Installed-Base & Lifecycle Intelligence**: Server-side warranty, estimated age, documented lifecycle, repeat-service, and asset opportunity analysis across authorized synthetic or Odoo-read-only records. Customer ownership and Odoo asset/service mapping remain explicitly verified or withheld.
- **Customer 360, Retention & Opportunity Intelligence**: Server-computed purchase history, explainable retention signals, repeat-purchase replenishment recommendations, and catalog/lifecycle-backed advisory opportunities via `GET /api/customer-intelligence`.
- **Hardware Assets & Service**: Server-assessed recorded warranty status, synthetic/verified provenance, role-filtered customer/location fields, lifecycle evidence, and read-only service history. Unknown or invalid warranty dates remain unknown; no age-based refresh claim is made.
- **Knowledge Intelligence & Grounded RAG**: Document upload/ingestion, PDF extraction (`pdfjs-dist` on the server), hybrid lexical + vector search, metadata/branch/role access control, prompt-injection sanitization, and citation source inspection under [`src/rag/`](src/rag/).
- **Role-Based Security & Branch Isolation**: 12 server-enforced enterprise roles, strict branch scoping, field-level redaction (`costPrice`, margins, customer PII, service costs, integration URLs), persistent authorization/audit stores, and fail-closed production guards.

---

## 2. Technology Stack

| Layer | Implemented Technology | Notes |
|---|---|---|
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, Recharts, Lucide | Served in dev via Vite middleware inside Express (`server.ts`) |
| **Backend API** | Node.js, Express 4.21, Helmet, `express-rate-limit` | Thin HTTP controllers delegating to domain engines & adapters (`PORT=3000`) |
| **Authentication** | Firebase Authentication (`firebase` / `firebase-admin`) | Verified server-side via Bearer ID tokens on `/api/*`; browser never controls roles |
| **Demo Persistence** | Cloud Firestore (`firestore.rules`) & Local File Stores (`.amu-server-data/`) | **Demonstration technology only**, not a permanent production database commitment |
| **Future ERP Source** | Read-Only Odoo 18 JSON-RPC Adapter (`src/server/odoo*.ts`) | Enforces `search_read`, `read`, `search_count`, `fields_get`; mutation methods rejected |
| **AI & RAG Layer** | Google Gemini (`@google/genai`), `src/server/aiGateway.ts`, `src/rag/*`, `pdfjs-dist` | Read-only tool orchestration, hybrid retrieval, deterministic rules remain authoritative |
| **Exports** | `jspdf`, `xlsx`, `qrcode` | Client-side CSV / Excel / PDF exports & serial QR tags |

---

## 3. Prerequisites

- **Node.js**: v20 LTS or v22+ (tested on Node 22 with native TypeScript execution via `tsx`)
- **npm**: v10+ (ships with Node.js; lockfile `package-lock.json` included)
- **Optional (for Firestore Emulator Rules Tests)**: Java Runtime (`JDK 11+`) and Firebase CLI (`firebase-tools`)

---

## 4. Installation

Clone the repository and install dependencies from the lockfile:

```bash
git clone <repository-url>
cd AMUTECH
npm install
```

*(For clean reproducible CI installs, `npm ci` is supported against `package-lock.json`.)*

---

## 5. Configuration

1. Copy the environment template to create your local `.env` file:

   ```bash
   cp .env.example .env
   ```

2. In default **Synthetic Demo Mode** (`AMU_DATA_SOURCE_MODE=synthetic-demo`), the server starts **without** requiring Odoo credentials or a `GEMINI_API_KEY`:
   - Workspace business datasets run against the deterministic synthetic demo dataset in [`src/server/domainDataSource.ts`](src/server/domainDataSource.ts) (explicitly badged as synthetic demo data in the UI).
   - Server authorization and RAG knowledge persistence store local state in `.amu-server-data/` (gitignored) during local development.
   - Frontend Firebase Authentication uses the demonstration client project configured in [`firebase-applet-config.json`](firebase-applet-config.json) (public Firebase Web SDK identifiers).

3. Optional capabilities:
   - **Live Gemini features**: Set a valid server-side `GEMINI_API_KEY` in `.env` for live AI executive briefings, outreach drafting, and Gemini embeddings. The sales Copilot chat has a deterministic evidence-based fallback without Gemini; endpoints that require live generation return a clear configuration error when the key is absent. Deterministic dashboards, compatibility checks, lexical RAG retrieval, and pricing calculations remain available.
   - **Admin Bootstrap (Development/Staging)**: Set `AMU_BOOTSTRAP_ADMIN_EMAILS`, `AMU_BOOTSTRAP_ADMIN_UIDS`, or `AMU_ADMIN_BOOTSTRAP_SECRET` in `.env`.
   - **Production Persistence**: Setting `NODE_ENV=production` fails authorization closed unless `AMU_AUTH_STORE=firestore-admin` (with `GOOGLE_APPLICATION_CREDENTIALS` / ADC) or `AMU_AUTH_STORE=file` (with `AMU_AUTH_STORE_DIR`) is explicitly configured.

---

## 6. Running the Application

Start the unified development server (Express API + Vite React frontend on `PORT`, defaulting to `3000`):

```bash
npm run dev
```

Open `http://localhost:3000` in your browser (or `http://localhost:<PORT>` if `PORT` is customized). Avoid running standalone `npx vite` without the Express backend, or set `PORT` consistently if running backend and frontend separately so `/api/*` proxies to Express.

To build the production frontend bundle and preview/serve built assets:

```bash
npm run build
NODE_ENV=production AMU_AUTH_STORE=file AMU_AUTH_STORE_DIR=./.amu-server-data/auth npm start
```

*(Note: `NODE_ENV=production` requires explicit `AMU_AUTH_STORE` configuration so production deployments fail closed.)*

---

## 7. Testing

Run static type checks, Vite production bundle build, and Firestore security rules lint:

```bash
npm run lint
npm run build
npx eslint firestore.rules
```

Run the automated test suite (`node:test` via `tsx`):

```bash
# Linux / macOS
AMU_SKIP_SERVER_LISTEN=1 npx tsx --test --test-concurrency=2 tests/*.test.ts

# Windows PowerShell
$env:AMU_SKIP_SERVER_LISTEN='1'
$files = Get-ChildItem -Path tests -Filter *.test.ts | Sort-Object Name | ForEach-Object { "tests/" + $_.Name }
npx tsx --test --test-concurrency=2 $files
```

To run the Firestore Emulator rules test suite (requires Java + Firebase CLI):

```bash
npm run test:rules
```

---

## 8. Demo Limitations & Important Disclaimers

- **Firebase is a current demonstration technology**: Firestore and Firebase Auth support the current demo. PostgreSQL is a potential future production persistence target and has **not** been implemented; business logic and domain engines remain behind repository/adapter boundaries so storage can evolve independently.
- **Synthetic data is not authoritative AMU business data**: Under `AMU_DATA_SOURCE_MODE=synthetic-demo`, orders, inventory, prices, assets, and customer records are deterministic demonstration fixtures and are labeled as synthetic in UI badges and exports.
- **Odoo 18 integration is unconfigured and not live-tested in this demo**: The repository contains a strictly read-only Odoo 18 JSON-RPC foundation (`src/server/odoo*.ts`), but no production or staging Odoo instance is connected here. AMU does **not** perform Odoo writes (no quotations, purchase orders, invoices, or stock mutations).
- **Live Gemini AI calls require valid credentials**: Without `GEMINI_API_KEY`, chat uses its deterministic evidence-grounded fallback; live executive briefings, outreach drafting, and Gemini vector embeddings remain unavailable (evaluation suites distinguish lexical RAG and mock-vector behavior from live calls).
- **External connectors are read-only or illustrative**: Integration status views and ERP recommendations direct users to execute official transactions inside Odoo 18.

---

## 9. Customer Intelligence Definitions

Customer intelligence is computed on the server from the authorized, branch-scoped customer, sales-order, product, asset, and service records. The interface labels synthetic data and treats every recommendation as advisory; it does not infer a confirmed need or create an order.

- **Purchase history and revenue**: Distinct order references form purchases; dated purchases are grouped by order reference and date. Future-dated records are excluded. Observed revenue is the sum of valid sales-line amounts, and is reported as unavailable if any included amount is missing or invalid. Average order value is observed revenue divided by the distinct purchase count. Legacy CRM lifetime-value fields are not used for these calculations.
- **Repeat customer**: A customer with at least two distinct observed order references. Repeat-customer rate uses all customers in the authorized dataset as its denominator.
- **Purchase cadence and retention**: Cadence uses intervals between distinct valid purchase dates. At least three dates (two intervals) are required to compare a recent interval and classify retention. A latest interval more than 25% above the earlier average, or recency at least 1.5 times the average interval, is classified as declining. Inactive takes precedence when recency reaches the greater of 90 days or 2.5 times the average. Otherwise recency at least 1.25 times the average is monitor, and more recent activity is healthy. These are operational signals, not churn predictions.
- **Replenishment**: Only repeated purchases of an active catalog consumable/accessory with at least two dated purchases produce a cadence-based recommendation. The expected date is the last observed purchase date plus the average interval. Catalog compatibility or installed-asset compatibility is shown when present; no quantity is recommended or implied.
- **Opportunities**: Related products require an explicit catalog relationship; up-sell candidates require a structured improvement in a comparable specification; replacement candidates are based on catalog lifecycle or installed assets at least five years old or with at least three service records in the prior 365 days. Evidence and rationale are shown with every suggestion, and the result is advisory only.
- **Privacy and scope**: The endpoint recomputes from server-authorized branch data and applies role-based customer contact and financial redaction before returning profiles. Client-supplied customer records, role claims, and branch scope are not trusted.

---

## 10. Demand & Inventory Intelligence Definitions

Demand and stock assessments are calculated server-side from the authorized branch scope. Product and category sales quantities come from dated sales-order lines; inventory positions come from the current authorized stock snapshot. No purchase orders, stock transfers, or inventory adjustments are created.

- **Forecast eligibility**: Requires at least six contiguous monthly observations, valid quantities and dates, and a source not marked partial. Months with no sales are represented as zero only within the observed span of a complete source; gaps in partial data remain missing. Forecasts are withheld for incomplete history.
- **Demand forecast**: The mean unit sales of the latest three complete months, scaled by the selected horizon divided by 30. Rolling holdout MAE and WAPE compare these simple forecasts with the latest up to six actual months. Reliability remains limited unless there are at least 12 months and six backtest periods; higher reliability requires 36 months and WAPE at or below 25%. This is a planning signal, not a commitment or market prediction.
- **Trend**: Compares the latest three-month average with the preceding three-month average. At least six contiguous months are required; a difference of at least 10% is called increasing or declining. This does not establish cause.
- **Seasonality**: Not assessed until 36 contiguous months are available. A possible recurring pattern requires at least 25% variation among month-of-year averages and correlation of at least 0.5 between each of three annual cycles. The signal does not change the baseline forecast.
- **Sales velocity and cover**: Branch-specific trailing-90-day units divided by 90, only when authorized sales history spans the full period and is not partial. Days of cover is net available stock divided by positive observed velocity. Zero velocity, short coverage, or incomplete data yields unavailable cover.
- **Stock shortage**: Flagged for zero net available stock, stock at/below a recorded safety-stock level, inventory position (net available plus confirmed on-order units) at/below a recorded reorder point, or measured cover at/below an available supplier lead time. Missing policy values or lead times are not defaulted.
- **Slow-moving and excess indicators**: Stock is slow-moving when units remain and no valid sale is observed for at least 90 days in a supported window. High stock cover is indicated by exceeding a recorded warehouse maximum or at least 180 days of supported cover. Neither flag implies a financial loss.
- **Valuation and action**: The demand/inventory endpoint returns no product costs, valuation, or purchase quantity. Existing valuation summaries remain permission-gated; reports do not calculate EOQ or recommend a quantity from assumed ordering/holding costs. Review and execution remain in Odoo 18.

The current demonstration data is synthetic and sparse; products without six months of evidence correctly show “insufficient history.” A live AMU/Odoo deployment needs confirmed sales-history completeness, warehouse inventory policy, and supplier lead-time fields before stronger operational decisions are possible.

---

## 11. AI Sales Copilot & Advisory Quotation Drafts

- The AI chat gateway uses server-authorized product, customer, inventory, demand, solution, and RAG tools. Gemini live mode is optional; demo mode returns deterministic evidence from the existing domain engines and catalog.
- Product recommendations are matched to the authorized catalog and only use supported specifications or retrieved document citations. Inventory quantities are snapshot evidence, not a guarantee of current availability.
- Solution compatibility remains deterministic. The AI may explain validation results but cannot override incompatible, incomplete, or manual-verification findings.
- Customer opportunities use observed purchase history, replenishment windows, retention signals, catalog relationships, and lifecycle evidence. The platform never invents deal value or conversion probability.
- `POST /api/sales-copilot/quotation-draft` prepares a non-persistent advisory draft after server-side customer, branch, product, and quantity validation. It is not an official quotation and does not create an Odoo record.
- The existing Sales & Quotations draft builder allows local session drafts to be created, edited, discarded, and exported as clearly marked PDFs. Official tax, price, discount approval, and sales-order actions remain in Odoo 18.
- All AI context is branch-filtered and role/redaction filtered before assembly. PII and financial fields remain unavailable to unauthorized roles.

---

## 12. Installed-Base & Lifecycle Intelligence

Installed-base assessments are server-computed from authorized asset records, linked service records, catalog lifecycle fields, and customer relationships.

- **Warranty status**: A valid warranty expiry date is required. Expiry before the reference date is expired, expiry within the configurable attention period is approaching, a future date beyond the period is active, and missing or invalid dates are unknown/invalid. Warranty start after expiry is inconsistent.
- **Estimated age**: Calculated only from a valid, non-future installation/acquisition date. Missing or invalid dates produce no age estimate.
- **Lifecycle status**: Uses only the catalog's recorded `Active`, `End of Sale`, `End of Support`, `Deprecated`, or `Unknown` lifecycle value. Age alone never declares a product obsolete.
- **Repeat service**: At least two service records linked to the same asset or serial number indicate repeated service. The platform reports the count but does not infer issue categories or outcomes beyond recorded fields.
- **Opportunities**: Warranty follow-up, lifecycle review, and repeat-service review are advisory and include supporting evidence, missing information, priority, branch scope, and no invented revenue or savings.
- **Odoo coverage**: The standard `maintenance.equipment` model is not assumed to represent customer-owned installed assets. Standard `partner_id` is treated as Vendor unless a confirmed custom customer field or custom asset model is present. Standard `maintenance.request` is used only for supported fields; customer association and costs remain incomplete unless explicitly mapped.
- **Verification and provenance**: The current asset model has no per-record verification flag. The platform reports source provenance, customer linkage, and missing fields; it does not claim that a catalog item or imported asset record proves equipment is installed. Synthetic records are explicitly identified and never counted as verified AMU equipment.

The synthetic assets and service records are labeled separately from live/authoritative data. The asset register and executive overview consume the same server-computed assessment; the legacy client-side warranty/age scoring is not used for those views.

---

## 13. Architecture Overview

```text
React 19 + Vite Frontend (src/App.tsx, src/components/*)
   │  Bearer Firebase ID Token (no client role authority)
   ▼
Express 4 API Gateway (server.ts)
   ├── Auth & RBAC Middleware (src/server/authMiddleware.ts, authPersistence.ts)
   ├── Branch Isolation & Field Redaction (src/server/domainDataSource.ts)
   ├── Domain Engines (src/engines/*)
   │     ├── businessMetrics.ts     (canonical KPI definitions & summaries)
   │     ├── customerIntelligence.ts (purchase history, retention & advisory opportunities)
   │     ├── productIntelligence.ts (catalog & deterministic compatibility)
   │     ├── forecasting.ts         (observed demand, rolling backtests & stock intelligence)
   │     └── pricingAndAssets.ts    (pricing and installed-base intelligence)
   ├── Knowledge Intelligence / RAG (src/rag/*)
   │     └── ingestion, pdfjs-dist extraction, chunking, vectorIndex, hybrid retriever
   ├── AI Gateway (src/server/aiGateway.ts -> @google/genai tools)
   └── External Adapters
         ├── Synthetic Demo Store (default)
         ├── Odoo 18 Read-Only Client (src/server/odooClient.ts, odooDataSource.ts, odooMapping.ts)
         └── Firebase Admin / File-Backed Persistence (demo persistence adapters)
```

### Security Highlights

- **Server-verified authorization**: Every `/api/*` endpoint verifies Firebase ID tokens server-side and resolves roles, branch scopes, and active status from persistent server records.
- **Strict fail-closed boundaries**: Unknown/unverified tokens receive `401`; unauthorized cross-branch requests receive `403` and record audit events; `odoo-readonly` mode never silently falls back to synthetic data on error.
- **Firestore hardening**: [`firestore.rules`](firestore.rules) enforces default-deny across unmatched collections, blocks all browser reads/writes on Odoo operational collections, isolates AI conversations/messages by `ownerUid`, and prevents client role self-escalation or forged audit writes.

---

## 14. Batch 12 Integration Readiness

This status is a source and local-automated-test assessment, not a claim that external services or complete business journeys were live-verified.

See the [Batch 12 executive handover](./BATCH12-EXECUTIVE-HANDOVER.md) for workflow status, live-integration blockers, Odoo field readiness, data limitations, validation results, and next milestones.

| Area | Status | Current evidence and boundary |
|---|---|---|
| Workspace authentication and server authorization | Implemented; live browser sign-in not verified | Firebase ID-token verification, server-resolved roles/branches, session guards, and auth/workspace tests exist. No live Firebase account/session was available for this audit. |
| Product, customer, sales and inventory data | Demonstration-ready; AMU live data blocked | Default dataset is synthetic and visibly labeled. Odoo adapter and mappings exist but no staging credentials/host are configured. |
| Demand/inventory | Implemented; live source not verified | Server-computed evidence-based endpoint and regression tests; results depend on complete dated sales history and recorded stock policy/lead-time fields. |
| Sales Copilot and RAG | Implemented; live Gemini not verified | Deterministic Copilot fallback and lexical retrieval are available; live Gemini/embeddings require credentials. RAG citations can only support documents actually indexed and authorized. |
| Installed assets, warranty and service | Demonstration assessment implemented; Odoo mapping unverified | Server assessment preserves unknown/missing dates and synthetic provenance. Standard Odoo maintenance models do not establish customer ownership or a complete customer service history without AMU-confirmed mappings. |
| Odoo integration | Read-only foundation implemented; live connectivity blocked | JSON-RPC adapter and model/field registry exist; no Odoo staging URL, database, or credentials were present. No Odoo write path is enabled. |
| End-to-end customer, inventory and management journeys | Partially automated; full UI journey not verified | Targeted API/domain tests exercise portions of the journeys. No workflow is marked verified solely because it builds or passes isolated tests. |

### Odoo field readiness (mapping registry, not live field discovery)

| Business domain | Odoo model(s) mapped | Main mapped fields | Unconfirmed or missing AMU fields | Status |
|---|---|---|---|---|
| Products | `product.product`, `product.template`, `product.supplierinfo` | IDs, name, SKU/default code, category, active, list/cost values, supplier and lead-time relations | Brand/model, discount ceiling, warranty duration, yield, duty cycle and compatibility fields | Code mapping only; staging `fields_get` not run |
| Customers | `res.partner` | Name, company/parent/type, city, contact, customer rank | Branch ownership, consent, segment and retention fields | Code mapping only; branch custom mapping required |
| Sales/quotations | `sale.order`, `sale.order.line` | Partner, state, date, totals, warehouse, product and quantities | Approval/lost-reason/version metadata | Standard fields mapped; not live verified |
| Inventory | `stock.quant`, `stock.location`, `stock.warehouse`, `stock.warehouse.orderpoint` | Product/location/warehouse, quantities, reservations and reorder minimum | Lead time, average demand, safety stock and EOQ policy fields | Partial policy coverage; not live verified |
| Installed assets/warranty | Configurable custom model or `maintenance.equipment` | Name, serial, assignment/warranty dates, technician and location (where present) | Confirmed customer ownership, branch, AMU asset identifier, SKU/brand/status and consumable compatibility | Blocked pending AMU model/field confirmation; standard vendor relation is not proof of customer ownership |
| Service history | Configurable custom model or `maintenance.request` | Equipment, request/schedule date, stage, assigned user and description | Customer link, labor/service cost, warranty claim and parts replaced | Blocked pending AMU model/field confirmation; standard maintenance request is not a complete customer service record |
| Manufacturer knowledge | Configurable model or platform-managed RAG | Document title/body when source model is confirmed | Model, category, product relationship, source and access metadata | Platform-managed demo supported; Odoo source unverified |

The adapter associates operational records to branches through warehouse IDs and uses the platform's server-authorized branch scope. The current mapping registry does not establish an Odoo `company_id` entitlement crosswalk; company-level isolation in a multi-company Odoo instance is therefore **not verified** and must be designed and staging-tested before production use.

### Data trustworthiness

- Products, customers, sales, inventory, assets, warranty and service use the synthetic demonstration source by default. Synthetic values are examples, not AMU records; no live completeness or freshness percentage is asserted.
- Manufacturer knowledge may be platform-managed demonstration content or authorized indexed documents. No live manufacturer corpus, Gemini embedding, or citation accuracy against external documents was verified.
- Branch and role scope are enforced server-side in code and covered by automated authorization tests. Live identity-provider, multi-tab refresh, and browser session-expiry behavior require an authorized browser account to verify.
- Firestore emulator rules were not executable in the inspected environment because Firebase CLI and Java were unavailable.

---

## 15. Enterprise Navigation & Administration

The authenticated workspace is organized around **Home / Command Center**, six business agents, and **Administration**:

| Navigation destination | Existing capabilities | Readiness boundary |
|---|---|---|
| **Sales Intelligence** | Observed sales performance, customer opportunities, advisory quotation drafts | Existing workflows use authorized workspace data; live Odoo data and end-to-end browser flow are not verified |
| **Product & Solution** | Product discovery and specifications, manufacturer knowledge, Solution Builder | Compatibility checks use existing deterministic rules; catalog and document coverage depend on available source data |
| **Customer Intelligence** | Customer 360, purchase history, retention signals, repeat-purchase planning | Implemented on authorized records; synthetic demo data is not AMU customer history |
| **Inventory & Demand** | Demand forecasts, forecast reliability, branch stock health | Forecasts require sufficient complete history and stock policy data; live source is not verified |
| **Asset & Service** | Installed-equipment records, warranty/lifecycle evidence, service history | Demo assessment exists; customer ownership and service mapping in Odoo remain unverified |
| **Executive Intelligence** | Business performance overview, supported reports and analytics | Indicators are limited to returned authorized data; no live management workflow is claimed as verified |
| **Administration** | User Management, Roles & Permissions, Audit Logs, Integrations, Platform Settings | User assignments are server-controlled; roles and settings are informational, and integration status is not proof of live connectivity |

These are business navigation groupings, not six independently powered AI systems or a claim that every underlying capability is live-data ready. Agent pages introduce their purpose, expose task cards for existing workflows, show only available supported indicators, and offer suggested natural-language questions. **Ask AMU** opens the existing shared assistant and grounded-data workflow; agents do not create separate chatbots, AI gateways, or business engines. Internal detail destinations remain available from the relevant agent instead of appearing as top-level navigation. See the [Batch 12 readiness matrix](#14-batch-12-integration-readiness) for service and verification status.

The Command Center and agent ordering adapt to the server-resolved role. Existing permission checks filter navigation and tasks for usability; this does not grant authority or replace server-side API checks. Branch selection remains limited to server-authorized branches. The shell includes responsive/collapsible navigation, page breadcrumbs, and a current-user menu. Pre-Sales Engineer is a user persona, not a new role; it uses the existing Sales Representative permissions.

- **User Management** reads the existing server-managed user directory and updates supported role, branch assignment, and active-status fields through the existing administrator-only API. A change requires an audit reason; self-assignment changes remain blocked by the server. The directory is capped at 200 returned records.
- **Roles & Permissions** is a read-only view of the existing role policy. Role definitions cannot be edited in the UI.
- **Audit Logs** reads server-generated events from the existing permission- and branch-scoped endpoint. The server returns at most 150 recent records; local filters and pagination only apply to that returned set.
- **Platform Settings** displays available session, data-source, and API-health information. It is informational only: persistent preference, forecast, replenishment, and warranty-threshold settings are not exposed by the current backend.
- **Integrations** uses the existing Odoo diagnostics endpoint. Current session identity, authorized Knowledge Base record count, and unsupported health checks are labeled separately; Firestore persistence, live Gemini, and RAG retrieval health are not asserted as verified.
- No Market Intelligence destination is exposed because no market-data capability or source is implemented. No placeholder market results are shown.

There is no global-search or notification service in the current application, and no UI is provided for either. Odoo remains read-only and its server-side diagnostics and authorization are authoritative.
