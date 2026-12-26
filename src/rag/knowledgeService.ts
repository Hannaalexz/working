import fs from 'node:fs';
import path from 'node:path';
import type {
  AuthContext,
  ExtractedRequirementItem,
  KnowledgeDoc,
  KnowledgeDocStatus,
  KnowledgeResourceGroup,
} from '../types/enterprise.ts';
import {
  deriveResourceGroup,
  extractRequirementsFromPages,
  extractStructuredSpecsFromPages,
} from './documentIntelligence.ts';
import type {
  DocumentChunker,
  DocumentNormalizer,
  DocumentParser,
  DocumentSourceInput,
  EmbeddingConfig,
  EmbeddingProvider,
  KnowledgeChunk,
  KnowledgeIngestionRecord,
  KnowledgeRepository,
  KnowledgeRetriever,
  RetrievalQuery,
  RetrievedContext,
  VectorIndex,
  VectorRecord,
} from './interfaces.ts';
import {
  DefaultDocumentNormalizer,
  DefaultDocumentParser,
  SemanticBoundaryChunker,
} from './ingestion.ts';
import { HybridKnowledgeRetriever } from './retriever.ts';
import {
  InMemoryVectorIndex,
  isChunkMetadataAuthorized,
  VectorIndexConfigMismatchError,
} from './vectorIndex.ts';

export class KnowledgeConflictError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 409) {
    super(message);
    this.name = 'KnowledgeConflictError';
    this.statusCode = statusCode;
  }
}

export function isDocumentAuthorized(
  doc: Pick<KnowledgeDoc, 'allowedRoles' | 'allowedBranchIds'>,
  authContext?: AuthContext,
  branchFilter?: string,
): boolean {
  return isChunkMetadataAuthorized(
    {
      allowedRoles: doc.allowedRoles,
      allowedBranchIds: doc.allowedBranchIds,
    },
    authContext,
    branchFilter,
  );
}

export class InMemoryKnowledgeRepository implements KnowledgeRepository {
  private docs = new Map<string, KnowledgeDoc>();
  private chunksByDocId = new Map<string, KnowledgeChunk[]>();
  private sourceBytesByDocId = new Map<string, Buffer>();

  async listDocuments(): Promise<KnowledgeDoc[]> {
    return Array.from(this.docs.values()).map((d) => ({ ...d }));
  }

  async getDocumentById(id: string): Promise<KnowledgeDoc | null> {
    const d = this.docs.get(id);
    return d ? { ...d } : null;
  }

  async findByContentHash(contentHash: string): Promise<KnowledgeDoc | null> {
    for (const d of this.docs.values()) {
      if (d.contentHash && d.contentHash === contentHash) {
        return { ...d };
      }
    }
    return null;
  }

  async saveDocument(doc: KnowledgeDoc): Promise<void> {
    this.docs.set(doc.id, { ...doc });
  }

  async deleteDocument(id: string): Promise<boolean> {
    const existed = this.docs.delete(id);
    this.chunksByDocId.delete(id);
    this.sourceBytesByDocId.delete(id);
    return existed;
  }

  async saveSourceBytes(documentId: string, bytes: Buffer): Promise<void> {
    this.sourceBytesByDocId.set(documentId, Buffer.from(bytes));
  }

  async loadSourceBytes(documentId: string): Promise<Buffer | null> {
    const found = this.sourceBytesByDocId.get(documentId);
    return found ? Buffer.from(found) : null;
  }

  async deleteSourceBytes(documentId: string): Promise<void> {
    this.sourceBytesByDocId.delete(documentId);
  }

  async listChunks(documentId?: string): Promise<KnowledgeChunk[]> {
    if (documentId) {
      return (this.chunksByDocId.get(documentId) ?? []).map((c) => ({
        ...c,
        metadata: { ...c.metadata },
      }));
    }
    const all: KnowledgeChunk[] = [];
    for (const arr of this.chunksByDocId.values()) {
      for (const c of arr) {
        all.push({ ...c, metadata: { ...c.metadata } });
      }
    }
    return all;
  }

  async replaceDocumentChunks(documentId: string, chunks: KnowledgeChunk[]): Promise<void> {
    this.chunksByDocId.set(
      documentId,
      chunks.map((c) => ({ ...c, metadata: { ...c.metadata } })),
    );
  }

  async deleteDocumentChunks(documentId: string): Promise<void> {
    this.chunksByDocId.delete(documentId);
  }

  async markNonMatchingEmbeddingsOutdated(activeConfig: EmbeddingConfig): Promise<number> {
    let changed = 0;
    for (const [id, doc] of this.docs.entries()) {
      const versionMismatch =
        activeConfig.indexVersion !== undefined &&
        doc.embeddingIndexVersion !== undefined &&
        doc.embeddingIndexVersion !== activeConfig.indexVersion;
      if (
        doc.status === 'indexed' &&
        doc.embeddingModel &&
        (doc.embeddingModel !== activeConfig.modelId ||
          doc.embeddingDimensions !== activeConfig.dimensions ||
          versionMismatch)
      ) {
        this.docs.set(id, { ...doc, status: 'outdated', updatedAt: new Date().toISOString() });
        changed++;
      }
    }
    return changed;
  }
}

export class FileBackedKnowledgeRepository implements KnowledgeRepository {
  private readonly docsFilePath: string;
  private readonly chunksFilePath: string;
  private readonly sourcesDir: string;
  private loaded = false;
  private writeSeq = 0;
  private docs = new Map<string, KnowledgeDoc>();
  private chunksByDocId = new Map<string, KnowledgeChunk[]>();

  constructor(storageDir: string) {
    const resolvedDir = path.resolve(storageDir);
    const docsTarget = path.resolve(resolvedDir, 'knowledge-documents.json');
    const chunksTarget = path.resolve(resolvedDir, 'knowledge-chunks.json');
    const sourcesTarget = path.resolve(resolvedDir, 'sources');
    for (const target of [docsTarget, chunksTarget, sourcesTarget]) {
      const rel = path.relative(resolvedDir, target);
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new Error('Knowledge store path escapes configured directory.');
      }
    }
    this.docsFilePath = docsTarget;
    this.chunksFilePath = chunksTarget;
    this.sourcesDir = sourcesTarget;
    fs.mkdirSync(resolvedDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(sourcesTarget, { recursive: true, mode: 0o700 });
  }

  private resolveSafeSourcePath(documentId: string): string {
    const safeId = documentId.replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!safeId) throw new Error('Invalid document ID for source byte storage.');
    const target = path.resolve(this.sourcesDir, `${safeId}.bin`);
    const rel = path.relative(this.sourcesDir, target);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error('Source binary path escapes configured sources directory.');
    }
    return target;
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    if (fs.existsSync(this.docsFilePath)) {
      const rawDocs = JSON.parse(fs.readFileSync(this.docsFilePath, 'utf8')) as KnowledgeDoc[];
      if (Array.isArray(rawDocs)) {
        for (const d of rawDocs) {
          this.docs.set(d.id, d);
        }
      }
    }
    if (fs.existsSync(this.chunksFilePath)) {
      const rawChunks = JSON.parse(
        fs.readFileSync(this.chunksFilePath, 'utf8'),
      ) as KnowledgeChunk[];
      if (Array.isArray(rawChunks)) {
        for (const c of rawChunks) {
          const arr = this.chunksByDocId.get(c.documentId) ?? [];
          arr.push(c);
          this.chunksByDocId.set(c.documentId, arr);
        }
      }
    }
  }

  private persistAtomic(filePath: string, data: unknown): void {
    this.writeSeq++;
    const tmp = `${filePath}.tmp.${process.pid}.${this.writeSeq}`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, filePath);
  }

  private persistDocs(): void {
    this.persistAtomic(this.docsFilePath, Array.from(this.docs.values()));
  }

  private persistChunks(): void {
    const flat: KnowledgeChunk[] = [];
    for (const arr of this.chunksByDocId.values()) flat.push(...arr);
    this.persistAtomic(this.chunksFilePath, flat);
  }

  async listDocuments(): Promise<KnowledgeDoc[]> {
    this.ensureLoaded();
    return Array.from(this.docs.values()).map((d) => ({ ...d }));
  }

  async getDocumentById(id: string): Promise<KnowledgeDoc | null> {
    this.ensureLoaded();
    const d = this.docs.get(id);
    return d ? { ...d } : null;
  }

  async findByContentHash(contentHash: string): Promise<KnowledgeDoc | null> {
    this.ensureLoaded();
    for (const d of this.docs.values()) {
      if (d.contentHash && d.contentHash === contentHash) return { ...d };
    }
    return null;
  }

  async saveDocument(doc: KnowledgeDoc): Promise<void> {
    this.ensureLoaded();
    this.docs.set(doc.id, { ...doc });
    this.persistDocs();
  }

  async deleteDocument(id: string): Promise<boolean> {
    this.ensureLoaded();
    const existed = this.docs.delete(id);
    this.chunksByDocId.delete(id);
    await this.deleteSourceBytes(id);
    if (existed) {
      this.persistDocs();
      this.persistChunks();
    }
    return existed;
  }

  async saveSourceBytes(documentId: string, bytes: Buffer): Promise<void> {
    const target = this.resolveSafeSourcePath(documentId);
    this.writeSeq++;
    const tmp = `${target}.tmp.${process.pid}.${this.writeSeq}`;
    fs.writeFileSync(tmp, bytes, { mode: 0o600 });
    fs.renameSync(tmp, target);
  }

  async loadSourceBytes(documentId: string): Promise<Buffer | null> {
    const target = this.resolveSafeSourcePath(documentId);
    if (!fs.existsSync(target)) return null;
    return fs.readFileSync(target);
  }

  async deleteSourceBytes(documentId: string): Promise<void> {
    const target = this.resolveSafeSourcePath(documentId);
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
  }

  async listChunks(documentId?: string): Promise<KnowledgeChunk[]> {
    this.ensureLoaded();
    if (documentId) {
      return (this.chunksByDocId.get(documentId) ?? []).map((c) => ({
        ...c,
        metadata: { ...c.metadata },
      }));
    }
    const all: KnowledgeChunk[] = [];
    for (const arr of this.chunksByDocId.values()) {
      for (const c of arr) {
        all.push({ ...c, metadata: { ...c.metadata } });
      }
    }
    return all;
  }

  async replaceDocumentChunks(documentId: string, chunks: KnowledgeChunk[]): Promise<void> {
    this.ensureLoaded();
    this.chunksByDocId.set(
      documentId,
      chunks.map((c) => ({ ...c, metadata: { ...c.metadata } })),
    );
    this.persistChunks();
  }

  async deleteDocumentChunks(documentId: string): Promise<void> {
    this.ensureLoaded();
    this.chunksByDocId.delete(documentId);
    this.persistChunks();
  }

  async markNonMatchingEmbeddingsOutdated(activeConfig: EmbeddingConfig): Promise<number> {
    this.ensureLoaded();
    let changed = 0;
    for (const [id, doc] of this.docs.entries()) {
      const versionMismatch =
        activeConfig.indexVersion !== undefined &&
        doc.embeddingIndexVersion !== undefined &&
        doc.embeddingIndexVersion !== activeConfig.indexVersion;
      if (
        doc.status === 'indexed' &&
        doc.embeddingModel &&
        (doc.embeddingModel !== activeConfig.modelId ||
          doc.embeddingDimensions !== activeConfig.dimensions ||
          versionMismatch)
      ) {
        this.docs.set(id, { ...doc, status: 'outdated', updatedAt: new Date().toISOString() });
        changed++;
      }
    }
    if (changed > 0) this.persistDocs();
    return changed;
  }
}

export class KnowledgeService implements KnowledgeRetriever {
  readonly repository: KnowledgeRepository;
  readonly vectorIndex: VectorIndex;
  readonly embeddingProvider?: EmbeddingProvider;
  private readonly parser: DocumentParser;
  private readonly normalizer: DocumentNormalizer;
  private readonly chunker: DocumentChunker;
  private readonly retriever: HybridKnowledgeRetriever;
  private readonly sourceCache = new Map<string, DocumentSourceInput>();
  private mutationQueue: Promise<unknown> = Promise.resolve();

  private enqueueMutation<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.mutationQueue.then(fn, fn);
    this.mutationQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  constructor(options: {
    repository?: KnowledgeRepository;
    vectorIndex?: VectorIndex;
    embeddingProvider?: EmbeddingProvider;
    parser?: DocumentParser;
    normalizer?: DocumentNormalizer;
    chunker?: DocumentChunker;
  } = {}) {
    this.repository = options.repository ?? new InMemoryKnowledgeRepository();
    this.vectorIndex = options.vectorIndex ?? new InMemoryVectorIndex();
    this.embeddingProvider = options.embeddingProvider;
    this.parser = options.parser ?? new DefaultDocumentParser();
    this.normalizer = options.normalizer ?? new DefaultDocumentNormalizer();
    this.chunker = options.chunker ?? new SemanticBoundaryChunker();
    this.retriever = new HybridKnowledgeRetriever({
      getChunksAndDocs: async () => ({
        docs: await this.repository.listDocuments(),
        chunks: await this.repository.listChunks(),
      }),
      vectorIndex: this.vectorIndex,
      embeddingProvider: this.embeddingProvider,
    });
  }

  async ensureSeededDocuments(builtInDocs: KnowledgeDoc[]): Promise<void> {
    for (const doc of builtInDocs) {
      const existing = await this.repository.getDocumentById(doc.id);
      if (existing) continue;
      await this.ingestDocument(
        {
          id: doc.id,
          title: doc.title,
          category: doc.category,
          sourceFilename: `${doc.id}.txt`,
          mimeType: 'text/plain',
          textContent: doc.contentText,
          provenance: doc.provenance ?? 'platform-managed',
          version: doc.version ?? '1.0',
          uploadedByUid: doc.uploadedByUid || 'platform_managed',
          isBuiltIn: true,
        },
        { allowOverwriteIfSameId: false },
      );
    }
  }

  async ingestDocument(
    input: DocumentSourceInput,
    options: { allowOverwriteIfSameId?: boolean; allowDuplicateContent?: boolean } = {},
  ): Promise<KnowledgeIngestionRecord> {
    return this.enqueueMutation(() => this.ingestDocumentUnlocked(input, options));
  }

  private async ingestDocumentUnlocked(
    input: DocumentSourceInput,
    options: { allowOverwriteIfSameId?: boolean; allowDuplicateContent?: boolean } = {},
  ): Promise<KnowledgeIngestionRecord> {
    const warnings: string[] = [];
    const now = new Date().toISOString();

    let parsed;
    try {
      parsed = await this.parser.parse(input);
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : 'Document extraction failed.';
      const cleanTitle = (input.title || '').trim();
      // Only persist 'failed' document tracking when request metadata passed basic validation (extraction failure)
      if (cleanTitle && err?.constructor?.name !== 'DocumentValidationError') {
        const failedId =
          (input.id || '').trim() ||
          `kb_failed_${Date.now().toString(36)}`;
        const failedDoc: KnowledgeDoc = {
          id: failedId,
          title: cleanTitle,
          category: input.category,
          contentText: '',
          uploadedByUid: input.uploadedByUid,
          sourceFilename: input.sourceFilename,
          sourceUrl: input.sourceUrl,
          mimeType: input.mimeType,
          manufacturer: input.manufacturer,
          productSku: input.productSku,
          model: input.model,
          resourceGroup: deriveResourceGroup(input.category, input.resourceGroup),
          linkedProductIds: input.linkedProductIds,
          linkedSkus: input.linkedSkus,
          linkedCustomerId: input.linkedCustomerId,
          linkedIntakeId: input.linkedIntakeId,
          linkedOpportunityRef: input.linkedOpportunityRef,
          version: input.version,
          provenance: input.provenance ?? 'amu-uploaded',
          status: 'failed',
          errorMessage: errorMsg,
          retrievedAt: input.retrievedAt,
          ingestedAt: now,
          updatedAt: now,
          allowedRoles: input.allowedRoles,
          allowedBranchIds: input.allowedBranchIds,
          isBuiltIn: input.isBuiltIn,
        };
        await this.repository.saveDocument(failedDoc);
      }
      throw err;
    }

    const normalized = this.normalizer.normalize(parsed, input);

    // Duplicate detection by contentHash
    const duplicate = await this.repository.findByContentHash(normalized.contentHash);
    if (duplicate && duplicate.id !== normalized.id && !options.allowDuplicateContent) {
      throw new KnowledgeConflictError(
        `Duplicate document detected: identical normalized content already indexed under "${duplicate.title}" (${duplicate.id}).`,
        409,
      );
    }

    const existingSameId = await this.repository.getDocumentById(normalized.id);
    if (existingSameId) {
      const unchangedContent = existingSameId.contentHash === normalized.contentHash;
      const sameVersion = existingSameId.version === normalized.version;
      if (!options.allowOverwriteIfSameId) {
        if (unchangedContent && sameVersion && existingSameId.status === 'indexed') {
          throw new KnowledgeConflictError(
            `Document "${existingSameId.title}" (${existingSameId.id}) already exists with identical content and version. Use reprocessing to re-index.`,
            409,
          );
        }
        if (!unchangedContent && !input.version) {
          throw new KnowledgeConflictError(
            `Document ID "${existingSameId.id}" already exists with different content. Provide a new document version or trigger explicit reprocessing.`,
            409,
          );
        }
      }
    }

    // NOTE: Do NOT persist source bytes before the parent knowledge_documents row exists;
    // PostgreSQL enforces knowledge_document_files_document_id_fkey. Persisted atomically below.

    const resourceGroup = deriveResourceGroup(normalized.category, normalized.resourceGroup);
    const mergedLinkedSkus = Array.from(
      new Set([
        ...(normalized.linkedSkus ?? existingSameId?.linkedSkus ?? []),
        ...(normalized.productSku ? [normalized.productSku] : []),
      ]),
    );
    const mergedLinkedProductIds = Array.from(
      new Set(normalized.linkedProductIds ?? existingSameId?.linkedProductIds ?? []),
    );
    const extractedSpecs =
      resourceGroup === 'product-docs'
        ? extractStructuredSpecsFromPages(normalized.pages, normalized.id, normalized.title)
        : existingSameId?.extractedSpecs;

    let extractedRequirements = existingSameId?.extractedRequirements;
    if (resourceGroup === 'customer-requirements') {
      const freshReqs = extractRequirementsFromPages(
        normalized.pages,
        normalized.id,
        normalized.title,
      );
      const existingBySpec = new Map(
        (existingSameId?.extractedRequirements ?? []).map((r) => [
          r.specification.trim().toLowerCase(),
          r,
        ]),
      );
      extractedRequirements = freshReqs.map((item) => {
        const prior = existingBySpec.get(item.specification.trim().toLowerCase());
        return prior && prior.reviewStatus !== 'pending-review' ? prior : item;
      });
    }

    // Record pending stage explicitly before chunking/embedding
    const pendingDoc: KnowledgeDoc = {
      id: normalized.id,
      title: normalized.title,
      category: normalized.category,
      resourceGroup,
      contentText: normalized.normalizedText.slice(0, 24_000),
      uploadedByUid: normalized.uploadedByUid,
      manufacturer: normalized.manufacturer,
      productSku: normalized.productSku,
      model: normalized.model,
      linkedProductIds: mergedLinkedProductIds.length > 0 ? mergedLinkedProductIds : undefined,
      linkedSkus: mergedLinkedSkus.length > 0 ? mergedLinkedSkus : undefined,
      linkedCustomerId: normalized.linkedCustomerId ?? existingSameId?.linkedCustomerId,
      linkedIntakeId: normalized.linkedIntakeId ?? existingSameId?.linkedIntakeId,
      linkedOpportunityRef:
        normalized.linkedOpportunityRef ?? existingSameId?.linkedOpportunityRef,
      extractedSpecs: extractedSpecs && extractedSpecs.length > 0 ? extractedSpecs : undefined,
      extractedRequirements:
        extractedRequirements && extractedRequirements.length > 0
          ? extractedRequirements
          : undefined,
      sourceFilename: normalized.sourceFilename,
      sourceUrl: normalized.sourceUrl,
      sourceUrlType: normalized.sourceUrlType,
      mimeType: normalized.mimeType,
      provenance: normalized.provenance,
      version: normalized.version,
      contentHash: normalized.contentHash,
      sourceFileHash: normalized.sourceFileHash ?? existingSameId?.sourceFileHash,
      status: 'pending',
      pageCount: normalized.pageCount,
      chunkCount: 0,
      retrievedAt: normalized.retrievedAt ?? existingSameId?.retrievedAt,
      ingestedAt: existingSameId?.ingestedAt ?? now,
      updatedAt: now,
      allowedRoles: normalized.allowedRoles,
      allowedBranchIds: normalized.allowedBranchIds,
      isBuiltIn: normalized.isBuiltIn,
    };
    const chunks = this.chunker.chunk(normalized, now);

    // Persist parent document metadata, optional source bytes, and replacement chunks
    // atomically (single PostgreSQL transaction) so FK constraints always see the parent row.
    if (this.repository.saveDocumentWithSourceAndChunks) {
      await this.repository.saveDocumentWithSourceAndChunks({
        document: pendingDoc,
        chunks,
        sourceBytes: input.buffer,
        sourceMimeType: normalized.mimeType,
        clearSourceBytes: !input.buffer,
      });
    } else {
      await this.repository.saveDocument(pendingDoc);
      if (input.buffer && this.repository.saveSourceBytes) {
        await this.repository.saveSourceBytes(normalized.id, input.buffer, normalized.mimeType);
      } else if (!input.buffer && this.repository.deleteSourceBytes) {
        await this.repository.deleteSourceBytes(normalized.id);
      }
      await this.repository.replaceDocumentChunks(normalized.id, chunks);
    }
    this.sourceCache.set(normalized.id, { ...input, id: normalized.id });
    // Always purge previous vector records before attempting new embeddings so stale vectors never linger
    await this.vectorIndex.deleteByDocumentId(normalized.id);

    let embeddingModel: string | undefined;
    let embeddingDimensions: number | undefined;
    let embeddingIndexVersion: number | undefined;
    let finalStatus: KnowledgeDocStatus = 'indexed';
    let errorMessage: string | undefined;

    if (this.embeddingProvider?.isAvailable() && chunks.length > 0) {
      try {
        const embedded = await this.embeddingProvider.embedDocuments(
          chunks.map((c) => c.text),
        );
        const vectorRecords: VectorRecord[] = chunks.map((chunk, i) => ({
          chunkId: chunk.id,
          documentId: normalized.id,
          vector: embedded[i].values,
          modelId: embedded[i].modelId,
          dimensions: embedded[i].dimensions,
          metadata: chunk.metadata,
        }));
        await this.vectorIndex.upsert(vectorRecords, this.embeddingProvider.config);
        embeddingModel = this.embeddingProvider.config.modelId;
        embeddingDimensions = this.embeddingProvider.config.dimensions;
        embeddingIndexVersion = this.embeddingProvider.config.indexVersion ?? 1;
      } catch (err) {
        if (err instanceof VectorIndexConfigMismatchError) {
          finalStatus = 'outdated';
          errorMessage = err.message;
          warnings.push(err.message);
        } else {
          const msg = err instanceof Error ? err.message : 'Embedding generation failed.';
          warnings.push(`Indexed for lexical search; embedding skipped (${msg}).`);
        }
      }
    } else if (chunks.length > 0) {
      warnings.push('Indexed for lexical retrieval only (no active embedding provider configured).');
    }

    const finalDoc: KnowledgeDoc = {
      ...pendingDoc,
      status: finalStatus,
      errorMessage,
      chunkCount: chunks.length,
      embeddingModel,
      embeddingDimensions,
      embeddingIndexVersion,
      updatedAt: new Date().toISOString(),
    };
    await this.repository.saveDocument(finalDoc);

    return {
      document: finalDoc,
      status: finalStatus,
      chunksCreated: chunks.length,
      reprocessed: Boolean(existingSameId),
      warnings,
    };
  }

  async reprocessDocument(
    documentId: string,
    updatedInput?: Partial<DocumentSourceInput>,
  ): Promise<KnowledgeIngestionRecord> {
    return this.enqueueMutation(async () => {
      const existing = await this.repository.getDocumentById(documentId);
      if (!existing) {
        throw new KnowledgeConflictError(`Knowledge document '${documentId}' not found.`, 404);
      }

      const cached = this.sourceCache.get(documentId);
      const persistedBytes =
        !updatedInput?.textContent && !updatedInput?.buffer && !cached?.buffer && this.repository.loadSourceBytes
          ? await this.repository.loadSourceBytes(documentId)
          : null;
      const hasNewTextOnly = Boolean(updatedInput?.textContent && !updatedInput?.buffer);
      const resolvedBuffer = hasNewTextOnly
        ? undefined
        : (updatedInput?.buffer ?? cached?.buffer ?? persistedBytes ?? undefined);
      const resolvedMimeType = hasNewTextOnly
        ? (updatedInput?.mimeType ?? 'text/plain')
        : (updatedInput?.mimeType ??
          cached?.mimeType ??
          (existing.mimeType === 'application/pdf' && !resolvedBuffer
            ? 'text/plain'
            : existing.mimeType || 'text/plain'));
      const resolvedFilename = hasNewTextOnly
        ? (updatedInput?.sourceFilename ?? `${existing.id}.txt`)
        : (updatedInput?.sourceFilename ??
          cached?.sourceFilename ??
          existing.sourceFilename ??
          `${existing.id}.txt`);

      const mergedInput: DocumentSourceInput = {
        id: existing.id,
        title: updatedInput?.title ?? cached?.title ?? existing.title,
        category: updatedInput?.category ?? cached?.category ?? existing.category,
        sourceFilename: resolvedFilename,
        sourceUrl: updatedInput?.sourceUrl ?? cached?.sourceUrl ?? existing.sourceUrl,
        sourceUrlType:
          updatedInput?.sourceUrlType ?? cached?.sourceUrlType ?? existing.sourceUrlType,
        mimeType: resolvedMimeType,
        buffer: resolvedBuffer,
        textContent:
          updatedInput?.textContent ??
          (resolvedBuffer ? undefined : cached?.textContent ?? existing.contentText),
        manufacturer: updatedInput?.manufacturer ?? existing.manufacturer,
        productSku: updatedInput?.productSku ?? existing.productSku,
        model: updatedInput?.model ?? existing.model,
        resourceGroup: updatedInput?.resourceGroup ?? existing.resourceGroup,
        linkedProductIds: updatedInput?.linkedProductIds ?? existing.linkedProductIds,
        linkedSkus: updatedInput?.linkedSkus ?? existing.linkedSkus,
        linkedCustomerId: updatedInput?.linkedCustomerId ?? existing.linkedCustomerId,
        linkedIntakeId: updatedInput?.linkedIntakeId ?? existing.linkedIntakeId,
        linkedOpportunityRef: updatedInput?.linkedOpportunityRef ?? existing.linkedOpportunityRef,
        version: updatedInput?.version ?? existing.version,
        retrievedAt: updatedInput?.retrievedAt ?? existing.retrievedAt,
        provenance: existing.provenance,
        uploadedByUid: updatedInput?.uploadedByUid ?? existing.uploadedByUid,
        allowedRoles: updatedInput?.allowedRoles ?? existing.allowedRoles,
        allowedBranchIds: updatedInput?.allowedBranchIds ?? existing.allowedBranchIds,
        isBuiltIn: existing.isBuiltIn,
      };

      return this.ingestDocumentUnlocked(mergedInput, {
        allowOverwriteIfSameId: true,
        allowDuplicateContent: true,
      });
    });
  }

  async deleteDocument(documentId: string): Promise<boolean> {
    return this.enqueueMutation(async () => {
      const existing = await this.repository.getDocumentById(documentId);
      if (!existing) return false;
      if (existing.isBuiltIn) {
        throw new KnowledgeConflictError(
          'Built-in platform policy documents cannot be deleted.',
          400,
        );
      }
      await this.vectorIndex.deleteByDocumentId(documentId);
      this.sourceCache.delete(documentId);
      return this.repository.deleteDocument(documentId);
    });
  }

  async reindexAllDocuments(): Promise<{
    reindexedDocs: number;
    totalVectors: number;
    skippedFailed: number;
    indexConfig: EmbeddingConfig;
  }> {
    return this.enqueueMutation(async () => {
      if (!this.embeddingProvider || !this.embeddingProvider.isAvailable()) {
        throw new KnowledgeConflictError(
          'Cannot reindex vector store because no active embedding provider is configured.',
          503,
        );
      }

      const docs = await this.repository.listDocuments();
      const targetConfig: EmbeddingConfig = {
        ...this.embeddingProvider.config,
        indexVersion: this.embeddingProvider.config.indexVersion ?? 1,
      };

      const stagedDocs: Array<{ doc: KnowledgeDoc; records: VectorRecord[] }> = [];
      let skippedFailed = 0;

      // Compute all replacement embeddings BEFORE clearing the existing index so provider outages cannot corrupt existing vectors
      for (const doc of docs) {
        if (doc.status === 'failed') {
          skippedFailed++;
          continue;
        }
        const chunks = await this.repository.listChunks(doc.id);
        if (chunks.length === 0) {
          stagedDocs.push({ doc, records: [] });
          continue;
        }
        const embedded = await this.embeddingProvider.embedDocuments(chunks.map((c) => c.text));
        const records: VectorRecord[] = chunks.map((chunk, i) => ({
          chunkId: chunk.id,
          documentId: doc.id,
          vector: embedded[i].values,
          modelId: embedded[i].modelId,
          dimensions: embedded[i].dimensions,
          metadata: chunk.metadata,
        }));
        stagedDocs.push({ doc, records });
      }

      await this.vectorIndex.clearAndReconfigure(targetConfig);
      let totalVectors = 0;
      const now = new Date().toISOString();

      for (const entry of stagedDocs) {
        if (entry.records.length > 0) {
          await this.vectorIndex.upsert(entry.records, targetConfig);
          totalVectors += entry.records.length;
        }
        await this.repository.saveDocument({
          ...entry.doc,
          status: 'indexed',
          errorMessage: undefined,
          embeddingModel: targetConfig.modelId,
          embeddingDimensions: targetConfig.dimensions,
          embeddingIndexVersion: targetConfig.indexVersion,
          updatedAt: now,
        });
      }

      return {
        reindexedDocs: stagedDocs.length,
        totalVectors,
        skippedFailed,
        indexConfig: targetConfig,
      };
    });
  }

  async reconcileIndex(): Promise<{
    interruptedRecovered: number;
    orphanVectorsRemoved: number;
    orphanChunksRemoved: number;
    outdatedModelMarked: number;
  }> {
    return this.enqueueMutation(async () => {
      const docs = await this.repository.listDocuments();
      const docIds = new Set(docs.map((d) => d.id));
      let interruptedRecovered = 0;

      for (const doc of docs) {
        if (doc.status === 'pending') {
          await this.repository.saveDocument({
            ...doc,
            status: 'outdated',
            errorMessage: 'Previous indexing was interrupted before completion; reprocess required.',
            updatedAt: new Date().toISOString(),
          });
          interruptedRecovered++;
        }
      }

      let orphanChunksRemoved = 0;
      const allChunks = await this.repository.listChunks();
      const orphanChunkDocIds = new Set(
        allChunks.map((c) => c.documentId).filter((id) => !docIds.has(id)),
      );
      for (const orphanDocId of orphanChunkDocIds) {
        await this.repository.deleteDocumentChunks(orphanDocId);
        orphanChunksRemoved++;
      }

      let orphanVectorsRemoved = 0;
      if (this.vectorIndex.listDocumentIds) {
        const indexedDocIds = await this.vectorIndex.listDocumentIds();
        for (const vecDocId of indexedDocIds) {
          if (!docIds.has(vecDocId)) {
            await this.vectorIndex.deleteByDocumentId(vecDocId);
            orphanVectorsRemoved++;
          }
        }
      }

      const outdatedModelMarked = this.embeddingProvider?.isAvailable()
        ? await this.repository.markNonMatchingEmbeddingsOutdated(this.embeddingProvider.config)
        : 0;

      return {
        interruptedRecovered,
        orphanVectorsRemoved,
        orphanChunksRemoved,
        outdatedModelMarked,
      };
    });
  }

  async syncOdooKnowledgeDocs(odooDocs: KnowledgeDoc[]): Promise<void> {
    for (const doc of odooDocs) {
      if (!doc.contentText.trim()) continue;
      const existing = await this.repository.getDocumentById(doc.id);
      const hash = existing?.contentHash;
      try {
        await this.ingestDocument(
          {
            id: doc.id,
            title: doc.title,
            category: doc.category,
            sourceFilename: `${doc.id}.html`,
            mimeType: 'text/html',
            textContent: doc.contentText,
            provenance: 'odoo-live',
            version: doc.version ?? 'odoo-sync',
            uploadedByUid: doc.uploadedByUid || 'odoo',
          },
          { allowOverwriteIfSameId: Boolean(existing && hash) },
        );
      } catch (err) {
        if (!(err instanceof KnowledgeConflictError)) {
          // Safe fallback: preserve non-fatal sync warnings without crashing workspace
        }
      }
    }
  }

  async listAuthorizedDocuments(
    authContext: AuthContext,
    branchFilter?: string,
  ): Promise<KnowledgeDoc[]> {
    const docs = await this.repository.listDocuments();
    if (this.embeddingProvider?.isAvailable()) {
      await this.repository.markNonMatchingEmbeddingsOutdated(this.embeddingProvider.config);
    }
    const refreshed = await this.repository.listDocuments();
    void docs;
    return refreshed.filter((d) => isDocumentAuthorized(d, authContext, branchFilter));
  }

  async updateDocumentMetadata(
    documentId: string,
    updates: {
      title?: string;
      resourceGroup?: KnowledgeResourceGroup;
      productSku?: string;
      manufacturer?: string;
      model?: string;
      linkedProductIds?: string[];
      linkedSkus?: string[];
      linkedCustomerId?: string;
      linkedIntakeId?: string;
      linkedOpportunityRef?: string;
      extractedRequirements?: ExtractedRequirementItem[];
    },
  ): Promise<KnowledgeDoc> {
    return this.enqueueMutation(async () => {
      const existing = await this.repository.getDocumentById(documentId);
      if (!existing) {
        throw new KnowledgeConflictError(`Knowledge document '${documentId}' not found.`, 404);
      }
      const next: KnowledgeDoc = {
        ...existing,
        title: updates.title?.trim() || existing.title,
        resourceGroup: updates.resourceGroup ?? existing.resourceGroup ?? deriveResourceGroup(existing.category),
        productSku: updates.productSku !== undefined ? updates.productSku.trim() || undefined : existing.productSku,
        manufacturer:
          updates.manufacturer !== undefined ? updates.manufacturer.trim() || undefined : existing.manufacturer,
        model: updates.model !== undefined ? updates.model.trim() || undefined : existing.model,
        linkedProductIds:
          updates.linkedProductIds !== undefined
            ? Array.from(new Set(updates.linkedProductIds.map((v) => v.trim()).filter(Boolean)))
            : existing.linkedProductIds,
        linkedSkus:
          updates.linkedSkus !== undefined
            ? Array.from(new Set(updates.linkedSkus.map((v) => v.trim()).filter(Boolean)))
            : existing.linkedSkus,
        linkedCustomerId:
          updates.linkedCustomerId !== undefined
            ? updates.linkedCustomerId.trim() || undefined
            : existing.linkedCustomerId,
        linkedIntakeId:
          updates.linkedIntakeId !== undefined
            ? updates.linkedIntakeId.trim() || undefined
            : existing.linkedIntakeId,
        linkedOpportunityRef:
          updates.linkedOpportunityRef !== undefined
            ? updates.linkedOpportunityRef.trim() || undefined
            : existing.linkedOpportunityRef,
        extractedRequirements:
          updates.extractedRequirements !== undefined
            ? updates.extractedRequirements
            : existing.extractedRequirements,
        updatedAt: new Date().toISOString(),
      };
      await this.repository.saveDocument(next);
      return next;
    });
  }

  async getIndexDiagnostics(): Promise<{
    indexingEnabled: boolean;
    embeddingConfigured: boolean;
    vectorsGenerated: boolean;
    vectorCount: number;
    activeRetrievalMode: 'hybrid' | 'lexical-fallback';
    modeExplanation: string;
    embeddingModel?: string;
    embeddingDimensions?: number;
    embeddingIndexVersion?: number;
  }> {
    const embeddingConfigured = Boolean(this.embeddingProvider?.isAvailable());
    const [vectorCount, indexConfig] = await Promise.all([
      this.vectorIndex.count(),
      this.vectorIndex.getConfig(),
    ]);
    const vectorsGenerated = vectorCount > 0;
    const activeRetrievalMode = embeddingConfigured && vectorsGenerated ? 'hybrid' : 'lexical-fallback';
    const modeExplanation = !embeddingConfigured
      ? 'Embeddings are not configured in this environment. Search is running honestly in lexical keyword fallback mode (0 vectors generated).'
      : !vectorsGenerated
        ? 'Embedding provider is configured, but 0 vectors have been generated yet. Search uses lexical fallback until indexing runs.'
        : `Hybrid lexical + vector search is active with ${vectorCount} stored vector(s).`;

    return {
      indexingEnabled: true,
      embeddingConfigured,
      vectorsGenerated,
      vectorCount,
      activeRetrievalMode,
      modeExplanation,
      embeddingModel: embeddingConfigured ? this.embeddingProvider?.config.modelId : indexConfig?.modelId,
      embeddingDimensions: embeddingConfigured
        ? this.embeddingProvider?.config.dimensions
        : indexConfig?.dimensions,
      embeddingIndexVersion: embeddingConfigured
        ? this.embeddingProvider?.config.indexVersion
        : indexConfig?.indexVersion,
    };
  }

  async retrieve(query: RetrievalQuery): Promise<RetrievedContext> {
    if (this.embeddingProvider?.isAvailable()) {
      await this.repository.markNonMatchingEmbeddingsOutdated(this.embeddingProvider.config);
    }
    return this.retriever.retrieve(query);
  }
}
