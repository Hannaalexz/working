import type pg from 'pg';
import type { KnowledgeDoc } from '../types/enterprise.ts';
import { withTransaction } from '../server/db/postgresPool.ts';
import { cosineSimilarity } from './embeddings.ts';
import type {
  ChunkMetadata,
  EmbeddingConfig,
  KnowledgeChunk,
  KnowledgeRepository,
  VectorIndex,
  VectorRecord,
  VectorSearchHit,
  VectorSearchOptions,
} from './interfaces.ts';
import {
  isChunkMetadataAuthorized,
  matchesVectorFilters,
  VectorIndexConfigMismatchError,
} from './vectorIndex.ts';

function toIso(v: Date | string | null | undefined): string | undefined {
  if (!v) return undefined;
  return v instanceof Date ? v.toISOString() : String(v);
}

function mapDocRow(row: Record<string, unknown>): KnowledgeDoc {
  return {
    id: String(row.id),
    title: String(row.title),
    category: row.category as KnowledgeDoc['category'],
    ...(row.resource_group ? { resourceGroup: row.resource_group as KnowledgeDoc['resourceGroup'] } : {}),
    contentText: String(row.content_text ?? ''),
    uploadedByUid: String(row.uploaded_by_uid),
    ...(row.manufacturer ? { manufacturer: String(row.manufacturer) } : {}),
    ...(row.product_sku ? { productSku: String(row.product_sku) } : {}),
    ...(Array.isArray(row.linked_product_ids) && row.linked_product_ids.length > 0
      ? { linkedProductIds: row.linked_product_ids as string[] }
      : {}),
    ...(Array.isArray(row.linked_skus) && row.linked_skus.length > 0
      ? { linkedSkus: row.linked_skus as string[] }
      : {}),
    ...(row.linked_customer_id ? { linkedCustomerId: String(row.linked_customer_id) } : {}),
    ...(row.linked_intake_id ? { linkedIntakeId: String(row.linked_intake_id) } : {}),
    ...(row.linked_opportunity_ref ? { linkedOpportunityRef: String(row.linked_opportunity_ref) } : {}),
    ...(row.model ? { model: String(row.model) } : {}),
    ...(row.source_filename ? { sourceFilename: String(row.source_filename) } : {}),
    ...(row.source_url ? { sourceUrl: String(row.source_url) } : {}),
    ...(row.source_url_type ? { sourceUrlType: row.source_url_type as KnowledgeDoc['sourceUrlType'] } : {}),
    ...(row.mime_type ? { mimeType: String(row.mime_type) } : {}),
    provenance: row.provenance as KnowledgeDoc['provenance'],
    ...(row.version ? { version: String(row.version) } : {}),
    ...(row.content_hash ? { contentHash: String(row.content_hash) } : {}),
    ...(row.source_file_hash ? { sourceFileHash: String(row.source_file_hash) } : {}),
    status: row.status as KnowledgeDoc['status'],
    ...(row.error_message ? { errorMessage: String(row.error_message) } : {}),
    ...(row.page_count !== null && row.page_count !== undefined ? { pageCount: Number(row.page_count) } : {}),
    chunkCount: Number(row.chunk_count) || 0,
    ...(row.extracted_specs ? { extractedSpecs: row.extracted_specs as KnowledgeDoc['extractedSpecs'] } : {}),
    ...(row.extracted_requirements
      ? { extractedRequirements: row.extracted_requirements as KnowledgeDoc['extractedRequirements'] }
      : {}),
    ...(row.embedding_model ? { embeddingModel: String(row.embedding_model) } : {}),
    ...(row.embedding_dimensions !== null && row.embedding_dimensions !== undefined
      ? { embeddingDimensions: Number(row.embedding_dimensions) }
      : {}),
    ...(row.embedding_index_version !== null && row.embedding_index_version !== undefined
      ? { embeddingIndexVersion: Number(row.embedding_index_version) }
      : {}),
    ...(row.retrieved_at ? { retrievedAt: toIso(row.retrieved_at as Date) } : {}),
    ...(row.ingested_at ? { ingestedAt: toIso(row.ingested_at as Date) } : {}),
    ...(row.updated_at ? { updatedAt: toIso(row.updated_at as Date) } : {}),
    ...(Array.isArray(row.allowed_roles) && row.allowed_roles.length > 0
      ? { allowedRoles: row.allowed_roles as KnowledgeDoc['allowedRoles'] }
      : {}),
    ...(Array.isArray(row.allowed_branch_ids) && row.allowed_branch_ids.length > 0
      ? { allowedBranchIds: row.allowed_branch_ids as string[] }
      : {}),
    ...(row.is_built_in ? { isBuiltIn: true } : {}),
  };
}

function mapChunkRow(row: Record<string, unknown>): KnowledgeChunk {
  return {
    id: String(row.id),
    documentId: String(row.document_id),
    chunkIndex: Number(row.chunk_index),
    text: String(row.text),
    metadata: row.metadata as ChunkMetadata,
  };
}

/**
 * Maximum binary size accepted for PostgreSQL BYTEA reference doc storage.
 * Keeps Render/Neon free-tier database sizes safe (5 MB per file cap).
 */
export const MAX_PG_SOURCE_BYTES = 5 * 1024 * 1024;

export class PostgresKnowledgeRepository implements KnowledgeRepository {
  private readonly pool: pg.Pool;

  constructor(pool: pg.Pool) {
    this.pool = pool;
  }

  async listDocuments(): Promise<KnowledgeDoc[]> {
    const res = await this.pool.query(
      'SELECT * FROM knowledge_documents ORDER BY updated_at DESC, id ASC',
    );
    return res.rows.map(mapDocRow);
  }

  async getDocumentById(id: string): Promise<KnowledgeDoc | null> {
    const res = await this.pool.query('SELECT * FROM knowledge_documents WHERE id = $1', [id]);
    return res.rows[0] ? mapDocRow(res.rows[0]) : null;
  }

  async findByContentHash(contentHash: string): Promise<KnowledgeDoc | null> {
    const res = await this.pool.query(
      'SELECT * FROM knowledge_documents WHERE content_hash = $1 LIMIT 1',
      [contentHash],
    );
    return res.rows[0] ? mapDocRow(res.rows[0]) : null;
  }

  private async upsertDocumentWithExecutor(
    executor: pg.Pool | pg.PoolClient,
    doc: KnowledgeDoc,
  ): Promise<void> {
    await executor.query(
      `INSERT INTO knowledge_documents (
         id, title, category, resource_group, content_text, uploaded_by_uid,
         manufacturer, product_sku, linked_product_ids, linked_skus,
         linked_customer_id, linked_intake_id, linked_opportunity_ref, model,
         source_filename, source_url, source_url_type, mime_type, provenance,
         version, content_hash, source_file_hash, status, error_message,
         page_count, chunk_count, extracted_specs, extracted_requirements,
         embedding_model, embedding_dimensions, embedding_index_version,
         retrieved_at, ingested_at, updated_at, allowed_roles, allowed_branch_ids,
         is_built_in, is_synthetic
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,
         $20,$21,$22,$23,$24,$25,$26,$27::jsonb,$28::jsonb,$29,$30,$31,$32,$33,$34,$35,$36,$37,$38
       )
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title,
         category = EXCLUDED.category,
         resource_group = EXCLUDED.resource_group,
         content_text = EXCLUDED.content_text,
         manufacturer = EXCLUDED.manufacturer,
         product_sku = EXCLUDED.product_sku,
         linked_product_ids = EXCLUDED.linked_product_ids,
         linked_skus = EXCLUDED.linked_skus,
         linked_customer_id = EXCLUDED.linked_customer_id,
         linked_intake_id = EXCLUDED.linked_intake_id,
         linked_opportunity_ref = EXCLUDED.linked_opportunity_ref,
         model = EXCLUDED.model,
         source_filename = EXCLUDED.source_filename,
         source_url = EXCLUDED.source_url,
         source_url_type = EXCLUDED.source_url_type,
         mime_type = EXCLUDED.mime_type,
         provenance = EXCLUDED.provenance,
         version = EXCLUDED.version,
         content_hash = EXCLUDED.content_hash,
         source_file_hash = EXCLUDED.source_file_hash,
         status = EXCLUDED.status,
         error_message = EXCLUDED.error_message,
         page_count = EXCLUDED.page_count,
         chunk_count = EXCLUDED.chunk_count,
         extracted_specs = EXCLUDED.extracted_specs,
         extracted_requirements = EXCLUDED.extracted_requirements,
         embedding_model = EXCLUDED.embedding_model,
         embedding_dimensions = EXCLUDED.embedding_dimensions,
         embedding_index_version = EXCLUDED.embedding_index_version,
         retrieved_at = EXCLUDED.retrieved_at,
         updated_at = EXCLUDED.updated_at,
         allowed_roles = EXCLUDED.allowed_roles,
         allowed_branch_ids = EXCLUDED.allowed_branch_ids,
         is_built_in = EXCLUDED.is_built_in`,
      [
        doc.id,
        doc.title,
        doc.category,
        doc.resourceGroup ?? null,
        doc.contentText ?? '',
        doc.uploadedByUid || 'platform_managed',
        doc.manufacturer ?? null,
        doc.productSku ?? null,
        doc.linkedProductIds ?? [],
        doc.linkedSkus ?? [],
        doc.linkedCustomerId ?? null,
        doc.linkedIntakeId ?? null,
        doc.linkedOpportunityRef ?? null,
        doc.model ?? null,
        doc.sourceFilename ?? null,
        doc.sourceUrl ?? null,
        doc.sourceUrlType ?? null,
        doc.mimeType ?? null,
        doc.provenance ?? 'amu-uploaded',
        doc.version ?? null,
        doc.contentHash ?? null,
        doc.sourceFileHash ?? null,
        doc.status ?? 'indexed',
        doc.errorMessage ?? null,
        doc.pageCount ?? null,
        doc.chunkCount ?? 0,
        doc.extractedSpecs ? JSON.stringify(doc.extractedSpecs) : null,
        doc.extractedRequirements ? JSON.stringify(doc.extractedRequirements) : null,
        doc.embeddingModel ?? null,
        doc.embeddingDimensions ?? null,
        doc.embeddingIndexVersion ?? null,
        doc.retrievedAt ?? null,
        doc.ingestedAt ?? new Date().toISOString(),
        doc.updatedAt ?? new Date().toISOString(),
        doc.allowedRoles ?? null,
        doc.allowedBranchIds ?? null,
        Boolean(doc.isBuiltIn),
        doc.uploadedByUid === 'synthetic_demo_seed' || doc.id.startsWith('kb_demo_'),
      ],
    );
  }

  private async upsertSourceBytesWithExecutor(
    executor: pg.Pool | pg.PoolClient,
    documentId: string,
    bytes: Buffer,
    mimeType = 'application/octet-stream',
  ): Promise<void> {
    if (bytes.byteLength > MAX_PG_SOURCE_BYTES) {
      throw new Error(
        `Source document exceeds PostgreSQL BYTEA storage limit (${Math.round(MAX_PG_SOURCE_BYTES / (1024 * 1024))} MB).`,
      );
    }
    await executor.query(
      `INSERT INTO knowledge_document_files (document_id, mime_type, byte_size, content_bytes, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (document_id) DO UPDATE SET
         mime_type = EXCLUDED.mime_type,
         byte_size = EXCLUDED.byte_size,
         content_bytes = EXCLUDED.content_bytes,
         updated_at = NOW()`,
      [documentId, mimeType || 'application/octet-stream', bytes.byteLength, bytes],
    );
  }

  private async replaceChunksWithExecutor(
    client: pg.PoolClient,
    documentId: string,
    chunks: KnowledgeChunk[],
  ): Promise<void> {
    await client.query('DELETE FROM knowledge_chunks WHERE document_id = $1', [documentId]);
    for (const ch of chunks) {
      await client.query(
        `INSERT INTO knowledge_chunks (
           id, document_id, chunk_index, text, metadata,
           page_number, section, category, manufacturer, product_sku, model,
           allowed_roles, allowed_branch_ids, ingested_at
         ) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          ch.id,
          documentId,
          ch.chunkIndex,
          ch.text,
          JSON.stringify(ch.metadata),
          ch.metadata.pageNumber ?? 1,
          ch.metadata.section ?? null,
          ch.metadata.category,
          ch.metadata.manufacturer ?? null,
          ch.metadata.productSku ?? null,
          ch.metadata.model ?? null,
          ch.metadata.allowedRoles ?? null,
          ch.metadata.allowedBranchIds ?? null,
          ch.metadata.ingestedAt ?? new Date().toISOString(),
        ],
      );
    }
  }

  async saveDocument(doc: KnowledgeDoc): Promise<void> {
    await this.upsertDocumentWithExecutor(this.pool, doc);
  }

  /**
   * Atomically persists parent document metadata, optional source file bytes,
   * and replacement chunks inside a single PostgreSQL transaction so the
   * knowledge_document_files FK always sees its parent row and failures roll
   * back completely with no orphan records.
   */
  async saveDocumentWithSourceAndChunks(params: {
    document: KnowledgeDoc;
    chunks: KnowledgeChunk[];
    sourceBytes?: Buffer;
    sourceMimeType?: string;
    clearSourceBytes?: boolean;
  }): Promise<void> {
    if (params.sourceBytes && params.sourceBytes.byteLength > MAX_PG_SOURCE_BYTES) {
      throw new Error(
        `Source document exceeds PostgreSQL BYTEA storage limit (${Math.round(MAX_PG_SOURCE_BYTES / (1024 * 1024))} MB).`,
      );
    }
    await withTransaction(this.pool, async (client) => {
      await this.upsertDocumentWithExecutor(client, params.document);
      if (params.sourceBytes) {
        await this.upsertSourceBytesWithExecutor(
          client,
          params.document.id,
          params.sourceBytes,
          params.sourceMimeType ?? params.document.mimeType ?? 'application/octet-stream',
        );
      } else if (params.clearSourceBytes) {
        await client.query('DELETE FROM knowledge_document_files WHERE document_id = $1', [
          params.document.id,
        ]);
      }
      await this.replaceChunksWithExecutor(client, params.document.id, params.chunks);
    });
  }

  async deleteDocument(id: string): Promise<boolean> {
    const res = await this.pool.query('DELETE FROM knowledge_documents WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }

  async listChunks(documentId?: string): Promise<KnowledgeChunk[]> {
    const res = documentId
      ? await this.pool.query(
          'SELECT id, document_id, chunk_index, text, metadata FROM knowledge_chunks WHERE document_id = $1 ORDER BY chunk_index ASC',
          [documentId],
        )
      : await this.pool.query(
          'SELECT id, document_id, chunk_index, text, metadata FROM knowledge_chunks ORDER BY document_id ASC, chunk_index ASC',
        );
    return res.rows.map(mapChunkRow);
  }

  async replaceDocumentChunks(documentId: string, chunks: KnowledgeChunk[]): Promise<void> {
    await withTransaction(this.pool, async (client) => {
      await this.replaceChunksWithExecutor(client, documentId, chunks);
    });
  }

  async deleteDocumentChunks(documentId: string): Promise<void> {
    await this.pool.query('DELETE FROM knowledge_chunks WHERE document_id = $1', [documentId]);
  }

  async markNonMatchingEmbeddingsOutdated(activeConfig: EmbeddingConfig): Promise<number> {
    const res = await this.pool.query(
      `UPDATE knowledge_documents
       SET status = 'outdated', updated_at = NOW()
       WHERE status = 'indexed'
         AND embedding_model IS NOT NULL
         AND (
           embedding_model <> $1
           OR embedding_dimensions <> $2
           OR ($3::int IS NOT NULL AND embedding_index_version IS NOT NULL AND embedding_index_version <> $3::int)
         )`,
      [activeConfig.modelId, activeConfig.dimensions, activeConfig.indexVersion ?? null],
    );
    return res.rowCount ?? 0;
  }

  async saveSourceBytes(documentId: string, bytes: Buffer, mimeType?: string): Promise<void> {
    await this.upsertSourceBytesWithExecutor(this.pool, documentId, bytes, mimeType);
  }

  async loadSourceBytes(documentId: string): Promise<Buffer | null> {
    const res = await this.pool.query<{ content_bytes: Buffer }>(
      'SELECT content_bytes FROM knowledge_document_files WHERE document_id = $1',
      [documentId],
    );
    return res.rows[0]?.content_bytes ?? null;
  }

  async deleteSourceBytes(documentId: string): Promise<void> {
    await this.pool.query('DELETE FROM knowledge_document_files WHERE document_id = $1', [
      documentId,
    ]);
  }

  /**
   * Optional PostgreSQL native full-text lexical search helper (GIN-indexed tsvector).
   * Complements HybridKnowledgeRetriever even when pgvector is unavailable.
   */
  async searchLexicalFts(queryText: string, limit = 20): Promise<KnowledgeChunk[]> {
    const res = await this.pool.query(
      `SELECT id, document_id, chunk_index, text, metadata,
              ts_rank_cd(tsv, plainto_tsquery('english', $1)) AS rank
       FROM knowledge_chunks
       WHERE tsv @@ plainto_tsquery('english', $1)
       ORDER BY rank DESC
       LIMIT $2`,
      [queryText, Math.max(1, Math.min(50, limit))],
    );
    return res.rows.map(mapChunkRow);
  }
}

function isConfigCompatible(a: EmbeddingConfig, b: EmbeddingConfig): boolean {
  if (a.modelId !== b.modelId || a.dimensions !== b.dimensions) return false;
  if (a.indexVersion !== undefined && b.indexVersion !== undefined && a.indexVersion !== b.indexVersion) {
    return false;
  }
  return true;
}

/**
 * Standard PostgreSQL VectorIndex storing float8[] embeddings in knowledge_vectors.
 * Works identically on local PostgreSQL 18, Neon Free, and Render Postgres without
 * requiring the pgvector extension; cosine similarity runs safely with RBAC filtering.
 */
export class PostgresVectorIndex implements VectorIndex {
  private readonly pool: pg.Pool;

  constructor(pool: pg.Pool) {
    this.pool = pool;
  }

  async getConfig(): Promise<EmbeddingConfig | null> {
    const res = await this.pool.query<{
      model_id: string;
      dimensions: number;
      index_version: number;
    }>('SELECT model_id, dimensions, index_version FROM knowledge_vector_config WHERE id = 1');
    const row = res.rows[0];
    if (!row) return null;
    return {
      modelId: row.model_id,
      dimensions: Number(row.dimensions),
      indexVersion: Number(row.index_version),
    };
  }

  async clearAndReconfigure(config: EmbeddingConfig): Promise<void> {
    await withTransaction(this.pool, async (client) => {
      await client.query('DELETE FROM knowledge_vectors');
      await client.query(
        `INSERT INTO knowledge_vector_config (id, model_id, dimensions, index_version, updated_at)
         VALUES (1, $1, $2, $3, NOW())
         ON CONFLICT (id) DO UPDATE SET
           model_id = EXCLUDED.model_id,
           dimensions = EXCLUDED.dimensions,
           index_version = EXCLUDED.index_version,
           updated_at = NOW()`,
        [config.modelId, config.dimensions, config.indexVersion ?? 1],
      );
    });
  }

  async upsert(records: VectorRecord[], config: EmbeddingConfig): Promise<void> {
    const existingCfg = await this.getConfig();
    if (existingCfg && !isConfigCompatible(existingCfg, config)) {
      throw new VectorIndexConfigMismatchError(existingCfg, config);
    }
    await withTransaction(this.pool, async (client) => {
      if (!existingCfg) {
        await client.query(
          `INSERT INTO knowledge_vector_config (id, model_id, dimensions, index_version, updated_at)
           VALUES (1, $1, $2, $3, NOW())
           ON CONFLICT (id) DO NOTHING`,
          [config.modelId, config.dimensions, config.indexVersion ?? 1],
        );
      }
      for (const rec of records) {
        if (rec.vector.length !== config.dimensions) {
          throw new VectorIndexConfigMismatchError(config, {
            modelId: rec.modelId,
            dimensions: rec.vector.length,
          });
        }
        await client.query(
          `INSERT INTO knowledge_vectors (
             chunk_id, document_id, model_id, dimensions, vector_data, metadata, updated_at
           ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,NOW())
           ON CONFLICT (chunk_id) DO UPDATE SET
             document_id = EXCLUDED.document_id,
             model_id = EXCLUDED.model_id,
             dimensions = EXCLUDED.dimensions,
             vector_data = EXCLUDED.vector_data,
             metadata = EXCLUDED.metadata,
             updated_at = NOW()`,
          [
            rec.chunkId,
            rec.documentId,
            rec.modelId,
            rec.dimensions,
            rec.vector,
            JSON.stringify(rec.metadata),
          ],
        );
      }
    });
  }

  async deleteByDocumentId(documentId: string): Promise<void> {
    await this.pool.query('DELETE FROM knowledge_vectors WHERE document_id = $1', [documentId]);
  }

  async count(): Promise<number> {
    const res = await this.pool.query<{ cnt: string }>(
      'SELECT COUNT(*)::text AS cnt FROM knowledge_vectors',
    );
    return Number(res.rows[0]?.cnt ?? 0);
  }

  async listDocumentIds(): Promise<string[]> {
    const res = await this.pool.query<{ document_id: string }>(
      'SELECT DISTINCT document_id FROM knowledge_vectors ORDER BY document_id ASC',
    );
    return res.rows.map((r) => r.document_id);
  }

  async search(options: VectorSearchOptions): Promise<VectorSearchHit[]> {
    const config = await this.getConfig();
    if (!config) return [];
    if (config.modelId !== options.modelId || config.dimensions !== options.dimensions) {
      throw new VectorIndexConfigMismatchError(config, {
        modelId: options.modelId,
        dimensions: options.dimensions,
      });
    }

    const res = await this.pool.query<{
      chunk_id: string;
      document_id: string;
      vector_data: number[];
      metadata: ChunkMetadata;
    }>('SELECT chunk_id, document_id, vector_data, metadata FROM knowledge_vectors');

    const minSim = options.minSimilarity ?? 0.25;
    const hits: VectorSearchHit[] = [];
    for (const row of res.rows) {
      if (!isChunkMetadataAuthorized(row.metadata, options.authContext)) continue;
      if (!matchesVectorFilters(row.metadata, options.filters)) continue;
      const sim = cosineSimilarity(options.queryVector, row.vector_data.map(Number));
      if (sim >= minSim) {
        hits.push({
          chunkId: row.chunk_id,
          documentId: row.document_id,
          similarity: Number(sim.toFixed(4)),
          metadata: row.metadata,
        });
      }
    }
    return hits.sort((a, b) => b.similarity - a.similarity).slice(0, options.topK);
  }
}
