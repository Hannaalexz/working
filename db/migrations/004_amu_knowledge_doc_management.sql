-- =============================================================================
-- Migration 004: AMU Product Documentation Scopes, Many-to-Many Product Links,
-- Version History, and Separate Extraction / Embedding / Indexing Statuses
--
-- Fully idempotent and non-destructive: preserves all existing rows and
-- backfills verified product links from knowledge_documents.linked_product_ids.
-- =============================================================================

ALTER TABLE knowledge_documents
  ADD COLUMN IF NOT EXISTS document_scope TEXT DEFAULT 'general-reference',
  ADD COLUMN IF NOT EXISTS applicable_categories TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS model_numbers TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS applicability_notes TEXT,
  ADD COLUMN IF NOT EXISTS extraction_status TEXT,
  ADD COLUMN IF NOT EXISTS embedding_status TEXT,
  ADD COLUMN IF NOT EXISTS embedding_error TEXT,
  ADD COLUMN IF NOT EXISTS indexing_status TEXT,
  ADD COLUMN IF NOT EXISTS last_processed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS archived_by_uid TEXT,
  ADD COLUMN IF NOT EXISTS ai_metadata_suggestions JSONB,
  ADD COLUMN IF NOT EXISTS version_history JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Backfill document_scope sensibly for existing rows without overwriting explicit scopes
UPDATE knowledge_documents
SET document_scope = CASE
  WHEN array_length(linked_product_ids, 1) = 1 THEN 'specific-product'
  WHEN array_length(linked_product_ids, 1) > 1 THEN 'multiple-products'
  WHEN product_sku IS NOT NULL AND product_sku <> '' THEN 'specific-product'
  WHEN category IN ('Product Catalogue', 'Warranty Policy') AND manufacturer IS NOT NULL THEN 'supplier-portfolio'
  ELSE 'general-reference'
END
WHERE document_scope IS NULL;

-- Backfill explicit extraction / embedding / indexing statuses on legacy rows
UPDATE knowledge_documents
SET
  extraction_status = COALESCE(extraction_status, CASE WHEN status = 'failed' THEN 'failed' ELSE 'extracted' END),
  embedding_status = COALESCE(embedding_status, CASE WHEN embedding_model IS NOT NULL THEN 'indexed' ELSE 'not-configured' END),
  indexing_status = COALESCE(
    indexing_status,
    CASE
      WHEN status = 'failed' THEN 'failed'
      WHEN status = 'outdated' THEN 'outdated'
      WHEN embedding_model IS NOT NULL THEN 'hybrid-indexed'
      ELSE 'keyword-only'
    END
  ),
  last_processed_at = COALESCE(last_processed_at, updated_at)
WHERE extraction_status IS NULL
   OR embedding_status IS NULL
   OR indexing_status IS NULL
   OR last_processed_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_kb_docs_scope ON knowledge_documents (document_scope);
CREATE INDEX IF NOT EXISTS idx_kb_docs_archived ON knowledge_documents (is_archived);
CREATE INDEX IF NOT EXISTS idx_kb_docs_embedding_status ON knowledge_documents (embedding_status);
CREATE INDEX IF NOT EXISTS idx_kb_docs_source_file_hash ON knowledge_documents (source_file_hash) WHERE source_file_hash IS NOT NULL;

-- Many-to-many join table separating verified vs suggested vs rejected associations
CREATE TABLE IF NOT EXISTS knowledge_document_products (
  id                  BIGSERIAL PRIMARY KEY,
  document_id         TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
  product_id          TEXT NOT NULL,
  sku                 TEXT,
  product_name        TEXT,
  association_type    TEXT NOT NULL DEFAULT 'applicable',
  verification_status TEXT NOT NULL DEFAULT 'verified',
  verified_by_uid     TEXT,
  verified_by_name    TEXT,
  verified_at         TIMESTAMPTZ,
  confidence_note     TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (document_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_kb_doc_products_doc ON knowledge_document_products (document_id);
CREATE INDEX IF NOT EXISTS idx_kb_doc_products_product ON knowledge_document_products (product_id);
CREATE INDEX IF NOT EXISTS idx_kb_doc_products_status ON knowledge_document_products (verification_status);

-- Backfill existing linked_product_ids as verified associations
INSERT INTO knowledge_document_products (
  document_id,
  product_id,
  association_type,
  verification_status,
  verified_at
)
SELECT
  kd.id,
  unnest(kd.linked_product_ids),
  CASE WHEN array_length(kd.linked_product_ids, 1) = 1 THEN 'primary' ELSE 'applicable' END,
  'verified',
  kd.updated_at
FROM knowledge_documents kd
WHERE array_length(kd.linked_product_ids, 1) > 0
ON CONFLICT (document_id, product_id) DO NOTHING;

-- Retained version history for replaced documents
CREATE TABLE IF NOT EXISTS knowledge_document_versions (
  id               BIGSERIAL PRIMARY KEY,
  document_id      TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
  version          TEXT NOT NULL,
  source_filename  TEXT,
  content_hash     TEXT,
  source_file_hash TEXT,
  page_count       INTEGER,
  note             TEXT,
  replaced_by_uid  TEXT,
  replaced_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kb_doc_versions_doc ON knowledge_document_versions (document_id, replaced_at DESC);
