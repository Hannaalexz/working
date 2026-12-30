import fs from 'node:fs';
import path from 'node:path';
import type { AuthContext } from '../types/enterprise.ts';
import { normalizeDepartmentId } from '../lib/departments.ts';
import { cosineSimilarity } from './embeddings.ts';
import type {
  ChunkMetadata,
  EmbeddingConfig,
  VectorIndex,
  VectorRecord,
  VectorSearchFilters,
  VectorSearchHit,
  VectorSearchOptions,
} from './interfaces.ts';

export class VectorIndexConfigMismatchError extends Error {
  readonly statusCode = 409;

  constructor(expected: EmbeddingConfig, actual: EmbeddingConfig) {
    super(
      `Incompatible embedding configuration: index expects ${expected.modelId} (${expected.dimensions}d, v${expected.indexVersion ?? 1}), received ${actual.modelId} (${actual.dimensions}d, v${actual.indexVersion ?? 1}). Re-indexing required.`,
    );
    this.name = 'VectorIndexConfigMismatchError';
  }
}

function isEmbeddingConfigCompatible(a: EmbeddingConfig, b: EmbeddingConfig): boolean {
  if (a.modelId !== b.modelId || a.dimensions !== b.dimensions) return false;
  if (a.indexVersion !== undefined && b.indexVersion !== undefined && a.indexVersion !== b.indexVersion) {
    return false;
  }
  return true;
}

export function isChunkMetadataAuthorized(
  metadata: Pick<ChunkMetadata, 'allowedRoles' | 'allowedBranchIds'>,
  authContext?: AuthContext,
  branchFilter?: string,
): boolean {
  if (!authContext) return true;
  if (
    metadata.allowedRoles &&
    metadata.allowedRoles.length > 0 &&
    !metadata.allowedRoles.includes(authContext.role)
  ) {
    return false;
  }
  if (metadata.allowedBranchIds && metadata.allowedBranchIds.length > 0) {
    const normalizedDocDepts = metadata.allowedBranchIds.map((b) => normalizeDepartmentId(b));
    if (
      branchFilter &&
      branchFilter !== 'ALL' &&
      !normalizedDocDepts.includes(normalizeDepartmentId(branchFilter))
    ) {
      return false;
    }
    if (!authContext.allowAllBranches) {
      const userDepts = new Set(authContext.allowedBranchIds.map((b) => normalizeDepartmentId(b)));
      const hasSharedBranch = normalizedDocDepts.some((b) => userDepts.has(b));
      if (!hasSharedBranch) return false;
    }
  }
  return true;
}

export function matchesVectorFilters(
  metadata: ChunkMetadata,
  filters?: VectorSearchFilters,
): boolean {
  if (!filters) return true;
  if (filters.category && metadata.category !== filters.category) return false;
  if (
    filters.manufacturer &&
    (metadata.manufacturer || '').toLowerCase() !== filters.manufacturer.toLowerCase()
  ) {
    return false;
  }
  if (
    filters.productSku &&
    (metadata.productSku || '').toLowerCase() !== filters.productSku.toLowerCase()
  ) {
    return false;
  }
  if (
    filters.model &&
    !(metadata.model || '').toLowerCase().includes(filters.model.toLowerCase())
  ) {
    return false;
  }
  if (
    filters.documentScope &&
    metadata.documentScope &&
    metadata.documentScope !== filters.documentScope
  ) {
    return false;
  }
  if (filters.documentIds && !filters.documentIds.includes(metadata.documentId)) {
    return false;
  }
  return true;
}

export class InMemoryVectorIndex implements VectorIndex {
  private config: EmbeddingConfig | null = null;
  private recordsByChunkId = new Map<string, VectorRecord>();

  async getConfig(): Promise<EmbeddingConfig | null> {
    return this.config ? { ...this.config } : null;
  }

  async clearAndReconfigure(config: EmbeddingConfig): Promise<void> {
    this.config = { ...config };
    this.recordsByChunkId.clear();
  }

  async upsert(records: VectorRecord[], config: EmbeddingConfig): Promise<void> {
    if (this.config && !isEmbeddingConfigCompatible(this.config, config)) {
      throw new VectorIndexConfigMismatchError(this.config, config);
    }
    if (!this.config) {
      this.config = { ...config };
    }
    for (const rec of records) {
      if (rec.vector.length !== config.dimensions) {
        throw new VectorIndexConfigMismatchError(config, {
          modelId: rec.modelId,
          dimensions: rec.vector.length,
        });
      }
      this.recordsByChunkId.set(rec.chunkId, {
        ...rec,
        vector: [...rec.vector],
        metadata: { ...rec.metadata },
      });
    }
  }

  async deleteByDocumentId(documentId: string): Promise<void> {
    for (const [chunkId, rec] of this.recordsByChunkId.entries()) {
      if (rec.documentId === documentId) {
        this.recordsByChunkId.delete(chunkId);
      }
    }
  }

  async count(): Promise<number> {
    return this.recordsByChunkId.size;
  }

  async listDocumentIds(): Promise<string[]> {
    const ids = new Set<string>();
    for (const rec of this.recordsByChunkId.values()) {
      ids.add(rec.documentId);
    }
    return Array.from(ids);
  }

  exportSnapshot(): VectorRecord[] {
    return Array.from(this.recordsByChunkId.values()).map((r) => ({
      ...r,
      vector: [...r.vector],
      metadata: { ...r.metadata },
    }));
  }

  async search(options: VectorSearchOptions): Promise<VectorSearchHit[]> {
    if (!this.config || this.recordsByChunkId.size === 0) return [];
    if (
      this.config.modelId !== options.modelId ||
      this.config.dimensions !== options.dimensions
    ) {
      throw new VectorIndexConfigMismatchError(this.config, {
        modelId: options.modelId,
        dimensions: options.dimensions,
      });
    }

    const minSim = options.minSimilarity ?? 0.25;
    const hits: VectorSearchHit[] = [];

    for (const rec of this.recordsByChunkId.values()) {
      if (!isChunkMetadataAuthorized(rec.metadata, options.authContext)) continue;
      if (!matchesVectorFilters(rec.metadata, options.filters)) continue;

      const sim = cosineSimilarity(options.queryVector, rec.vector);
      if (sim >= minSim) {
        hits.push({
          chunkId: rec.chunkId,
          documentId: rec.documentId,
          similarity: Number(sim.toFixed(4)),
          metadata: { ...rec.metadata },
        });
      }
    }

    return hits.sort((a, b) => b.similarity - a.similarity).slice(0, options.topK);
  }
}

export class FileBackedVectorIndex implements VectorIndex {
  private readonly filePath: string;
  private readonly memoryMirror = new InMemoryVectorIndex();
  private loaded = false;
  private writeQueue: Promise<unknown> = Promise.resolve();
  private writeSeq = 0;

  constructor(storageDir: string, filename = 'knowledge-vectors.json') {
    const resolvedDir = path.resolve(storageDir);
    const resolvedTarget = path.resolve(resolvedDir, filename);
    const rel = path.relative(resolvedDir, resolvedTarget);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error('Vector index path escapes configured storage directory.');
    }
    this.filePath = resolvedTarget;
    fs.mkdirSync(resolvedDir, { recursive: true, mode: 0o700 });
  }

  private enqueueWrite<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(fn, fn);
    this.writeQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    if (!fs.existsSync(this.filePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as {
        config: EmbeddingConfig | null;
        records: VectorRecord[];
      };
      if (raw.config && Array.isArray(raw.records) && raw.records.length > 0) {
        await this.memoryMirror.clearAndReconfigure(raw.config);
        await this.memoryMirror.upsert(raw.records, raw.config);
      } else if (raw.config) {
        await this.memoryMirror.clearAndReconfigure(raw.config);
      }
    } catch {
      // Corrupt vector cache resets empty rather than crashing process; reconcile marks docs outdated
    }
  }

  private async persistSnapshot(): Promise<void> {
    const config = await this.memoryMirror.getConfig();
    const records = this.memoryMirror.exportSnapshot();
    this.writeSeq++;
    const tmpPath = `${this.filePath}.tmp.${process.pid}.${this.writeSeq}`;
    const payload = JSON.stringify({ config, records }, null, 2);
    fs.writeFileSync(tmpPath, payload, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
  }

  async getConfig(): Promise<EmbeddingConfig | null> {
    await this.ensureLoaded();
    return this.memoryMirror.getConfig();
  }

  async clearAndReconfigure(config: EmbeddingConfig): Promise<void> {
    return this.enqueueWrite(async () => {
      await this.ensureLoaded();
      await this.memoryMirror.clearAndReconfigure(config);
      await this.persistSnapshot();
    });
  }

  async upsert(records: VectorRecord[], config: EmbeddingConfig): Promise<void> {
    return this.enqueueWrite(async () => {
      await this.ensureLoaded();
      await this.memoryMirror.upsert(records, config);
      await this.persistSnapshot();
    });
  }

  async deleteByDocumentId(documentId: string): Promise<void> {
    return this.enqueueWrite(async () => {
      await this.ensureLoaded();
      await this.memoryMirror.deleteByDocumentId(documentId);
      await this.persistSnapshot();
    });
  }

  async count(): Promise<number> {
    await this.ensureLoaded();
    return this.memoryMirror.count();
  }

  async listDocumentIds(): Promise<string[]> {
    await this.ensureLoaded();
    return this.memoryMirror.listDocumentIds();
  }

  async search(options: VectorSearchOptions): Promise<VectorSearchHit[]> {
    await this.ensureLoaded();
    return this.memoryMirror.search(options);
  }
}
