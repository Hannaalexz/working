-- =============================================================================
-- Migration 003: AMU Knowledge Library, Raw File BYTEA Storage, Chunks,
-- PostgreSQL Full-Text Lexical Search & Embedding Vector Storage
--
-- Works on standard PostgreSQL without requiring pgvector.
-- Optional future upgrade: enable pgvector (`CREATE EXTENSION vector`) and add
-- an HNSW/IVFFlat column without altering lexical/citation workflows.
-- =============================================================================

CREATE TABLE IF NOT EXISTS knowledge_documents (
  id                      TEXT PRIMARY KEY,
  title                   TEXT NOT NULL,
  category                TEXT NOT NULL,
  resource_group          TEXT,
  content_text            TEXT NOT NULL DEFAULT '',
  uploaded_by_uid         TEXT NOT NULL,
  manufacturer            TEXT,
  product_sku             TEXT,
  linked_product_ids      TEXT[] NOT NULL DEFAULT '{}',
  linked_skus             TEXT[] NOT NULL DEFAULT '{}',
  linked_customer_id      TEXT,
  linked_intake_id        TEXT,
  linked_opportunity_ref  TEXT,
  model                   TEXT,
  source_filename         TEXT,
  source_url              TEXT,
  source_url_type         TEXT,
  mime_type               TEXT,
  provenance              TEXT NOT NULL DEFAULT 'amu-uploaded',
  version                 TEXT,
  content_hash            TEXT,
  source_file_hash        TEXT,
  status                  TEXT NOT NULL DEFAULT 'indexed',
  error_message           TEXT,
  page_count              INTEGER,
  chunk_count             INTEGER NOT NULL DEFAULT 0,
  extracted_specs         JSONB,
  extracted_requirements  JSONB,
  embedding_model         TEXT,
  embedding_dimensions    INTEGER,
  embedding_index_version INTEGER,
  retrieved_at            TIMESTAMPTZ,
  ingested_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  allowed_roles           TEXT[],
  allowed_branch_ids      TEXT[],
  is_built_in             BOOLEAN NOT NULL DEFAULT FALSE,
  is_synthetic            BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_kb_docs_category ON knowledge_documents (category);
CREATE INDEX IF NOT EXISTS idx_kb_docs_status ON knowledge_documents (status);
CREATE INDEX IF NOT EXISTS idx_kb_docs_sku ON knowledge_documents (product_sku) WHERE product_sku IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_kb_docs_content_hash ON knowledge_documents (content_hash) WHERE content_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_kb_docs_customer ON knowledge_documents (linked_customer_id) WHERE linked_customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_kb_docs_opportunity ON knowledge_documents (linked_opportunity_ref) WHERE linked_opportunity_ref IS NOT NULL;

-- Separate binary storage table so metadata listing never transfers BYTEA blobs
CREATE TABLE IF NOT EXISTS knowledge_document_files (
  document_id   TEXT PRIMARY KEY REFERENCES knowledge_documents(id) ON DELETE CASCADE,
  mime_type     TEXT NOT NULL DEFAULT 'application/octet-stream',
  byte_size     INTEGER NOT NULL,
  content_bytes BYTEA NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS knowledge_chunks (
  id              TEXT PRIMARY KEY,
  document_id     TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
  chunk_index     INTEGER NOT NULL,
  text            TEXT NOT NULL,
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
  page_number     INTEGER NOT NULL DEFAULT 1,
  section         TEXT,
  category        TEXT NOT NULL,
  manufacturer    TEXT,
  product_sku     TEXT,
  model           TEXT,
  allowed_roles   TEXT[],
  allowed_branch_ids TEXT[],
  tsv             tsvector GENERATED ALWAYS AS (to_tsvector('english', COALESCE(text, ''))) STORED,
  ingested_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kb_chunks_doc ON knowledge_chunks (document_id, chunk_index);
CREATE INDEX IF NOT EXISTS idx_kb_chunks_category ON knowledge_chunks (category);
CREATE INDEX IF NOT EXISTS idx_kb_chunks_sku ON knowledge_chunks (product_sku) WHERE product_sku IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_kb_chunks_tsv ON knowledge_chunks USING GIN (tsv);

CREATE TABLE IF NOT EXISTS knowledge_vector_config (
  id              INTEGER PRIMARY KEY CHECK (id = 1),
  model_id        TEXT NOT NULL,
  dimensions      INTEGER NOT NULL,
  index_version   INTEGER NOT NULL DEFAULT 1,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Standard PostgreSQL-compatible float8[] embeddings (works without pgvector)
CREATE TABLE IF NOT EXISTS knowledge_vectors (
  chunk_id        TEXT PRIMARY KEY REFERENCES knowledge_chunks(id) ON DELETE CASCADE,
  document_id     TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
  model_id        TEXT NOT NULL,
  dimensions      INTEGER NOT NULL,
  vector_data     DOUBLE PRECISION[] NOT NULL,
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kb_vectors_doc ON knowledge_vectors (document_id);
