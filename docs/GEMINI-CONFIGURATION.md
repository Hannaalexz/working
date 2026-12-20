# AMU — Gemini AI Configuration Guide

**Branch**: fix/odoo-phase2-stabilization  
**Status**: Configuration documentation — no credentials included

---

## 1. Current Configuration Status

| Variable | Status | Effect |
|---|---|---|
| `GEMINI_API_KEY` | Placeholder in `.env` — **not set** | Deterministic fallback is active for all AI features |
| `AI_PRIMARY_MODEL` | Not set | Defaults to `gemini-helium`; deprecated aliases (e.g., `gemini-2.0-flash`) auto-resolve to `gemini-helium` |
| `GEMINI_EMBEDDING_MODEL` | Not set | Defaults to `gemini-embedding-2` when `GEMINI_API_KEY` is configured |
| `GEMINI_EMBEDDING_DIMENSIONS` | Not set | Defaults to 768 when embedding is configured |
| `GEMINI_EMBEDDING_INDEX_VERSION` | Not set | Defaults to 1 |

The `/api/health` endpoint reports `aiConfigured: false` and `aiModel: "not-configured"` when the key is absent.

---

## 2. What Works Without a Gemini Key

The following capabilities are fully operational without `GEMINI_API_KEY`:

- All deterministic dashboards (Sales, Inventory, Customer, Assets, Executive)
- Demand forecasting and inventory position analysis
- Product catalog search and solution compatibility checks
- Advisory quotation calculations
- Lexical RAG retrieval (keyword-based document search with citations)
- Sales Copilot chat — returns a structured deterministic evidence response labeled "Deterministic AMU Sales Copilot mode"
- Executive briefing — returns a deterministic summary from server-authorized records
- Outreach drafts — returns a template draft labeled as deterministic server mode

---

## 3. What Requires a Live Gemini Key

| Feature | Endpoint | Behavior without key |
|---|---|---|
| Generative AI chat responses | `POST /api/ai/chat` | Deterministic fallback response |
| AI executive briefings | `POST /api/ai/briefing` | Deterministic fallback summary |
| Personalized outreach drafts | `POST /api/ai/outreach` | Template draft, no LLM synthesis |
| Gemini vector embeddings | RAG index rebuild | Lexical-only retrieval; `embeddingConfigured: false` |

---

## 4. How to Enable Live Gemini

### Step 1 — Obtain a Gemini API key

Obtain a server-side API key from Google AI Studio (https://aistudio.google.com) or Google Cloud Vertex AI. The key must have access to the Gemini API.

**Never use a browser-restricted key.** The key is used exclusively server-side in `src/server/aiGateway.ts` and is never sent to the browser.

### Step 2 — Set the key in `.env`

Open `.env` and replace the placeholder:

```
GEMINI_API_KEY=<your-actual-key>
```

Do not commit `.env`. It is listed in `.gitignore`.

### Step 3 — Optionally configure the model and embeddings

```
# Override the default model (gemini-helium)
AI_PRIMARY_MODEL=gemini-helium

# Enable Gemini gemini-embedding-2 for vector RAG
GEMINI_EMBEDDING_MODEL=gemini-embedding-2
GEMINI_EMBEDDING_DIMENSIONS=768
GEMINI_EMBEDDING_INDEX_VERSION=1
```

### Step 4 — Restart the server

```
npm run dev
```

Verify at `GET /api/health`:
```json
{
  "aiConfigured": true,
  "aiModel": "gemini-helium"
}
```

### Step 5 — Rebuild the vector index (optional, for semantic RAG)

If `GEMINI_EMBEDDING_MODEL` is set, trigger a reindex after uploading knowledge documents:

```
POST /api/knowledge/reindex
Authorization: Bearer <admin-token>
```

---

## 5. Key Validation Logic

The key is validated in `src/server/aiGateway.ts` → `getAiClient()`:

```typescript
const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
  throw new AiConfigError();
}
```

The placeholder string `MY_GEMINI_API_KEY` is treated as absent. Any other non-empty string is passed to `GoogleGenAI`. If the key is invalid, the Gemini SDK will return an authentication error on the first API call, which the gateway surfaces as a `503` response with a clear error message.

---

## 6. Deterministic Fallback Guarantee

When `GEMINI_API_KEY` is absent or invalid:

- `runEnterpriseAssistantChat` calls `buildDeterministicSalesCopilotFallback`, which executes the same server-authorized tool calls (inventory, products, customers, assets, knowledge base) and returns structured evidence without LLM synthesis.
- `generateExecutiveBriefing` returns a deterministic summary built from `summaryPayload` without calling Gemini.
- `generatePersonalizedOutreach` returns a template draft without calling Gemini.
- The response always includes `model: "deterministic-sales-copilot-fallback"` so the UI can badge it correctly.

The deterministic fallback is not a degraded mode — it is a fully grounded, evidence-based response path that remains authoritative for all business data. Only the natural-language synthesis layer is absent.

---

## 7. Security Constraints

- `GEMINI_API_KEY` is read exclusively from `process.env` on the server. It is never included in API responses, audit logs, or error messages.
- `sanitizeAuditDetailText` in `authRepository.ts` strips any string matching `api[_-]?key=...` from audit records.
- The AI gateway never sends raw customer PII, cost prices, or unauthorized branch data to Gemini. All context is filtered through `filterWorkspaceDataset` and `sanitizeConversationHistory` before assembly.
- Conversation history is sanitized through `sanitizeConversationHistory` before being included in any Gemini prompt.
