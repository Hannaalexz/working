# AMU — PostgreSQL + pgvector Migration Design

**Branch**: fix/odoo-phase2-stabilization  
**Status**: Design document only — Firebase implementation remains operational, no migration code written

---

## 1. Scope and Constraints

This document covers the design for migrating AMU's demonstration persistence layer from Cloud Firestore + local file stores to PostgreSQL with pgvector. It does not implement the migration.

**Hard constraints**:
- The current Firebase/Firestore implementation must remain fully operational throughout.
- No Odoo writes are introduced at any stage.
- Synthetic demo mode and Odoo read-only mode must both work after migration.
- All server-authoritative RBAC, branch isolation, and field redaction rules are preserved unchanged.
- No credentials, connection strings, or secrets appear in this document.

---

## 2. Current Persistence Architecture

| Store | Technology | Contents | Durability |
|---|---|---|---|
| Auth directory | `.amu-server-data/auth-directory.json` (file) or Firestore Admin | User assignments, roles, branch scope, group memberships | Durable (file or Firestore) |
| Security audit log | `.amu-server-data/security-audit.ndjson` (NDJSON append) or Firestore Admin | Auth events, RBAC denials, admin actions | Durable (file or Firestore) |
| AMU groups | `.amu-server-data/amu-groups.json` (file) or Firestore Admin | Custom group definitions with agent/permission overrides | Durable (file or Firestore) |
| AI conversation history | Firestore `aiConversations/{convId}/messages/{msgId}` | Per-user chat turns, tool calls, citations | Firestore only |
| Advisory drafts | Firestore `advisoryDrafts/{draftId}` | Non-official quotation/solution drafts, owner-scoped | Firestore only |
| User preferences | Firestore `users/{uid}/private/preferences` | Branch preference, theme, horizon days | Firestore only |
| Knowledge documents | `.amu-server-data/knowledge/knowledge-documents.json` | Document metadata, extracted text, ingestion status | File store |
| Knowledge chunks | `.amu-server-data/knowledge/knowledge-chunks.json` | Chunked text with page/section metadata | File store |
| Knowledge vectors | `.amu-server-data/knowledge/knowledge-vectors.json` | Float32 embedding arrays per chunk | File store |
| Raw document files | `.amu-server-data/knowledge/sources/` | Original uploaded PDFs and text files | File store |
| Operational data | Synthetic demo dataset (in-memory) or Odoo 18 JSON-RPC (read-only) | Products, customers, orders, inventory, assets | Not persisted by AMU |

---

## 3. Target PostgreSQL Schema

### 3.1 Authentication and RBAC

```sql
-- Server-managed user directory (replaces auth-directory.json / Firestore users)
CREATE TABLE amu_user_assignments (
    uid                 TEXT PRIMARY KEY,
    email               TEXT NOT NULL UNIQUE,
    display_name        TEXT NOT NULL,
    role                TEXT NOT NULL,
    branch_id           TEXT NOT NULL DEFAULT 'branch_addis_hq',
    allowed_branch_ids  TEXT[],          -- NULL means [branch_id] only
    group_ids           TEXT[],
    active              BOOLEAN NOT NULL DEFAULT TRUE,
    invited_pending     BOOLEAN NOT NULL DEFAULT FALSE,
    provisioned         BOOLEAN NOT NULL DEFAULT TRUE,
    version             INTEGER NOT NULL DEFAULT 1,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by_uid      TEXT,
    last_change_reason  TEXT
);

CREATE INDEX idx_amu_user_email ON amu_user_assignments (LOWER(email));
CREATE INDEX idx_amu_user_active ON amu_user_assignments (active) WHERE active = TRUE;

-- AMU group definitions (replaces amu-groups.json)
CREATE TABLE amu_groups (
    id                  TEXT PRIMARY KEY,
    name                TEXT NOT NULL UNIQUE,
    description         TEXT,
    base_role           TEXT NOT NULL,
    allowed_agents      TEXT[] NOT NULL DEFAULT '{}',
    permissions         JSONB NOT NULL DEFAULT '{}',
    allow_all_branches  BOOLEAN NOT NULL DEFAULT FALSE,
    is_built_in         BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by_uid      TEXT
);
```

**Migration note**: `AuthDirectoryRepository` and `AmuGroupRepository` interfaces in `authRepository.ts` are already abstract. A `PostgresAuthPersistence` class implementing `AuthPersistenceBundle` can be added alongside `FileBackedAuthPersistence` and `FirestoreAdminAuthPersistence` without changing any caller.

### 3.2 Security Audit Logs

```sql
-- Append-only security audit log (replaces security-audit.ndjson / Firestore auditLogs)
CREATE TABLE amu_security_audit (
    id              TEXT PRIMARY KEY,
    timestamp       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actor_uid       TEXT NOT NULL,
    actor_email     TEXT NOT NULL,
    actor_role      TEXT NOT NULL,
    target_uid      TEXT,
    category        TEXT NOT NULL,   -- AUTH, AUTHZ, ADMIN, BRANCH, SYSTEM
    action          TEXT NOT NULL,
    outcome         TEXT NOT NULL,   -- SUCCESS, DENIED, ERROR
    path            TEXT NOT NULL,
    resource_id     TEXT,
    branch_id       TEXT,
    detail          TEXT NOT NULL,
    metadata        JSONB
);

-- Append-only: no UPDATE or DELETE granted to application role
CREATE INDEX idx_audit_actor ON amu_security_audit (actor_uid, timestamp DESC);
CREATE INDEX idx_audit_branch ON amu_security_audit (branch_id, timestamp DESC);
CREATE INDEX idx_audit_category ON amu_security_audit (category, timestamp DESC);
```

**Row-level security**: Grant `INSERT` only to the application role. `SELECT` is filtered by branch scope in the application layer (matching `filterAuditEventsForViewer`). No `UPDATE` or `DELETE` is ever granted.

### 3.3 AI Conversation History

```sql
-- Per-user conversation metadata (replaces Firestore aiConversations)
CREATE TABLE amu_ai_conversations (
    id              TEXT PRIMARY KEY,
    owner_uid       TEXT NOT NULL,
    title           TEXT NOT NULL,
    module_context  TEXT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_conv_owner ON amu_ai_conversations (owner_uid, updated_at DESC);

-- Per-conversation messages (replaces Firestore aiConversations/{id}/messages)
CREATE TABLE amu_ai_messages (
    id              TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES amu_ai_conversations(id) ON DELETE CASCADE,
    owner_uid       TEXT NOT NULL,
    role            TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content         TEXT NOT NULL,
    tool_calls      TEXT[],
    citations       TEXT[],
    token_estimate  INTEGER,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_msg_conv ON amu_ai_messages (conversation_id, created_at ASC);
```

**Isolation**: Application queries always include `WHERE owner_uid = $uid`. Row-level security can enforce this at the database level as a defence-in-depth measure.

### 3.4 Advisory Quotation Drafts and User Preferences

```sql
-- Non-official advisory drafts (replaces Firestore advisoryDrafts)
CREATE TABLE amu_advisory_drafts (
    id              TEXT PRIMARY KEY,
    owner_uid       TEXT NOT NULL,
    branch_id       TEXT NOT NULL,
    draft_type      TEXT NOT NULL CHECK (draft_type IN ('quotation', 'solution')),
    title           TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'Draft',
    payload_json    TEXT NOT NULL,   -- max 60 000 bytes enforced in application
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_draft_owner ON amu_advisory_drafts (owner_uid, updated_at DESC);

-- User workspace preferences (replaces Firestore users/{uid}/private/preferences)
CREATE TABLE amu_user_preferences (
    owner_uid               TEXT PRIMARY KEY,
    preferred_branch_id     TEXT,
    theme                   TEXT CHECK (theme IN ('light', 'system')),
    default_horizon_days    INTEGER CHECK (default_horizon_days IN (7, 30, 60, 90, 180)),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

### 3.5 Knowledge Documents and Vector Search

```sql
-- Knowledge document metadata (replaces knowledge-documents.json)
CREATE TABLE amu_knowledge_documents (
    id                  TEXT PRIMARY KEY,
    title               TEXT NOT NULL,
    category            TEXT NOT NULL,
    source_filename     TEXT NOT NULL,
    source_url          TEXT,
    source_url_type     TEXT,
    mime_type           TEXT NOT NULL,
    content_text        TEXT NOT NULL,
    content_hash        TEXT NOT NULL,
    source_file_hash    TEXT,
    manufacturer        TEXT,
    product_sku         TEXT,
    model               TEXT,
    version             TEXT,
    status              TEXT NOT NULL DEFAULT 'indexed',
    provenance          TEXT NOT NULL DEFAULT 'platform-managed',
    uploaded_by_uid     TEXT,
    allowed_roles       TEXT[],
    allowed_branch_ids  TEXT[],
    ingested_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    retrieved_at        TIMESTAMPTZ
);

CREATE INDEX idx_doc_category ON amu_knowledge_documents (category);
CREATE INDEX idx_doc_sku ON amu_knowledge_documents (product_sku) WHERE product_sku IS NOT NULL;

-- Knowledge chunks with pgvector embeddings (replaces knowledge-chunks.json + knowledge-vectors.json)
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE amu_knowledge_chunks (
    id              TEXT PRIMARY KEY,
    document_id     TEXT NOT NULL REFERENCES amu_knowledge_documents(id) ON DELETE CASCADE,
    chunk_index     INTEGER NOT NULL,
    text            TEXT NOT NULL,
    page_number     INTEGER,
    section         TEXT,
    token_count     INTEGER,
    embedding       vector(768),     -- NULL when Gemini embeddings are unavailable
    ingested_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_chunk_doc ON amu_knowledge_chunks (document_id, chunk_index);

-- IVFFlat index for approximate nearest-neighbour search (build after initial load)
-- CREATE INDEX idx_chunk_embedding ON amu_knowledge_chunks
--     USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);
```

**Lexical fallback**: When `embedding IS NULL`, the retriever falls back to PostgreSQL full-text search (`to_tsvector` / `plainto_tsquery`) matching the existing `computeLexicalScore` logic. This preserves the current behaviour when Gemini embeddings are unavailable.

### 3.6 Raw Document / Object Storage

Uploaded PDF and text files currently stored in `.amu-server-data/knowledge/sources/` should move to object storage (e.g. Google Cloud Storage, AWS S3, or a self-hosted MinIO instance) rather than a PostgreSQL `BYTEA` column, to avoid bloating the database.

```
Recommended path: gs://amu-knowledge-sources/{document_id}/{source_filename}
```

The `amu_knowledge_documents.source_filename` column becomes a reference key. The application fetches the raw file from object storage only during reprocessing, not on every retrieval.

---

## 4. Repository Adapter Pattern

All persistence access goes through interfaces already defined in the codebase:

| Interface | File | PostgreSQL adapter class |
|---|---|---|
| `AuthDirectoryRepository` | `authRepository.ts` | `PostgresAuthDirectoryRepository` |
| `SecurityAuditRepository` | `authRepository.ts` | `PostgresSecurityAuditRepository` |
| `AmuGroupRepository` | `authRepository.ts` | `PostgresAmuGroupRepository` |
| `ConversationHistoryRepository` | `enterpriseData.ts` | `PostgresConversationHistoryRepository` |
| `AdvisoryDraftRepository` | `enterpriseData.ts` | `PostgresAdvisoryDraftRepository` |
| `UserPreferencesRepository` | `enterpriseData.ts` | `PostgresUserPreferencesRepository` |
| `KnowledgeService` | `rag/knowledgeService.ts` | `PostgresKnowledgeService` |

Each adapter is registered via the existing `set*Repository` functions. No view or engine code changes.

---

## 5. Migration from Firebase

### Phase 1 — Dual-write (zero downtime)

1. Deploy PostgreSQL alongside Firebase.
2. Implement all PostgreSQL adapters behind the existing interfaces.
3. Add `AMU_AUTH_STORE=postgres` to `.env` to activate the PostgreSQL persistence bundle.
4. Run a one-time migration script that reads all records from `auth-directory.json` / Firestore and writes them to PostgreSQL.
5. Verify record counts and spot-check role assignments.

### Phase 2 — Read from PostgreSQL, write to both

1. Switch reads to PostgreSQL.
2. Continue writing to both stores for one release cycle.
3. Run automated tests against the PostgreSQL adapter using the existing test suite (swap `InMemoryAuthPersistence` for `PostgresAuthPersistence` in test setup).

### Phase 3 — PostgreSQL only

1. Remove Firebase write paths.
2. Archive Firestore data.
3. Remove `firebase` client SDK dependency from `src/services/enterpriseData.ts` (conversation history, drafts, preferences now served by Express API endpoints backed by PostgreSQL).

### Knowledge store migration

1. Export all documents from `knowledge-documents.json`.
2. Insert metadata rows into `amu_knowledge_documents`.
3. Copy source files to object storage.
4. Re-run `POST /api/knowledge/reindex` to regenerate chunks and embeddings into `amu_knowledge_chunks`.

---

## 6. Coexistence of Demo and Odoo Integration Modes

The `AMU_DATA_SOURCE_MODE` environment variable controls operational data only (products, customers, orders, inventory). It is independent of the persistence backend for auth, audit, conversations, and knowledge.

| `AMU_DATA_SOURCE_MODE` | `AMU_AUTH_STORE` | Behaviour |
|---|---|---|
| `synthetic-demo` | `file` (current) | Synthetic data + file-backed auth. No change required. |
| `synthetic-demo` | `postgres` | Synthetic data + PostgreSQL auth/audit/knowledge. |
| `odoo-readonly` | `file` (current) | Live Odoo data + file-backed auth. No change required. |
| `odoo-readonly` | `postgres` | Live Odoo data + PostgreSQL auth/audit/knowledge. Production target. |

The `DomainDataSource` interface (`domainDataSource.ts`) is already separate from the persistence interfaces. Switching auth storage does not affect Odoo connectivity.

---

## 7. Connection Security Requirements

- Use TLS for all PostgreSQL connections (`sslmode=require` minimum; `sslmode=verify-full` for production).
- Store the connection string in `.env` as `DATABASE_URL` (never committed).
- Use a dedicated application role with minimal privileges: `INSERT`, `SELECT`, `UPDATE`, `DELETE` on application tables only. No `DROP`, `TRUNCATE`, or DDL.
- The audit table grants `INSERT` and `SELECT` only — no `UPDATE` or `DELETE` to the application role.
- Enable `pg_audit` or equivalent for DDL and privilege-change logging at the database level.

---

## 8. What This Document Does Not Cover

- Specific PostgreSQL hosting provider selection.
- Connection pooling configuration (PgBouncer / built-in pooling).
- Backup and point-in-time recovery procedures.
- Multi-region replication.
- Actual migration scripts (to be written as a separate implementation task).
- Any Odoo write paths (explicitly out of scope for AMU).
