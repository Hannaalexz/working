import fs from 'node:fs';
import path from 'node:path';
import type {
  AuthContext,
  DocumentEmbeddingStatus,
  DocumentExtractionStatus,
  DocumentIndexingStatus,
  DocumentMetadataSuggestions,
  DocumentProductAssociation,
  DocumentVersionEntry,
  ExtractedRequirementItem,
  FilteredProduct,
  KnowledgeCategory,
  KnowledgeDoc,
  KnowledgeDocStatus,
  KnowledgeDocumentScope,
  KnowledgeResourceGroup,
} from '../types/enterprise.ts';
import {
  buildDeterministicMetadataSuggestions,
  derivePlainProcessingStatus,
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

function resolveVerifiedProductLinks(
  linkedProductIds: string[] | undefined,
  productAssociations: DocumentProductAssociation[] | undefined,
  existing?: KnowledgeDoc | null,
): {
  verifiedProductIds: string[];
  mergedAssociations?: DocumentProductAssociation[];
} {
  const assocList =
    productAssociations !== undefined ? productAssociations : existing?.productAssociations;

  const nonVerifiedIds = new Set<string>();
  const verifiedFromAssoc = new Set<string>();
  if (assocList) {
    for (const assoc of assocList) {
      const pid = assoc.productId.trim();
      if (!pid) continue;
      if (assoc.verificationStatus === 'verified') {
        verifiedFromAssoc.add(pid);
      } else {
        nonVerifiedIds.add(pid);
      }
    }
  }

  const baseIds =
    linkedProductIds !== undefined ? linkedProductIds : existing?.linkedProductIds ?? [];
  const mergedSet = new Set<string>();
  for (const id of baseIds) {
    const clean = id.trim();
    if (clean && !nonVerifiedIds.has(clean)) {
      mergedSet.add(clean);
    }
  }
  for (const id of verifiedFromAssoc) {
    mergedSet.add(id);
  }

  return {
    verifiedProductIds: Array.from(mergedSet),
    mergedAssociations: assocList && assocList.length > 0 ? assocList.map((a) => ({ ...a })) : undefined,
  };
}

function inferDocumentScope(
  explicit: KnowledgeDocumentScope | undefined,
  category: KnowledgeCategory,
  manufacturer: string | undefined,
  productSku: string | undefined,
  verifiedProductIds: string[],
): KnowledgeDocumentScope {
  if (explicit) return explicit;
  if (verifiedProductIds.length === 1) return 'specific-product';
  if (verifiedProductIds.length > 1) return 'multiple-products';
  if (productSku && productSku.trim()) return 'specific-product';
  if ((category === 'Product Catalogue' || category === 'Warranty Policy') && manufacturer?.trim()) {
    return 'supplier-portfolio';
  }
  return 'general-reference';
}

function buildVersionEntryFromDoc(
  doc: KnowledgeDoc,
  replacedAt: string,
  replacedByUid?: string,
  note?: string,
): DocumentVersionEntry {
  return {
    version: doc.version || '1.0',
    replacedAt,
    replacedByUid,
    sourceFilename: doc.sourceFilename,
    contentHash: doc.contentHash,
    sourceFileHash: doc.sourceFileHash,
    pageCount: doc.pageCount,
    note,
  };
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
          resourceGroup: doc.resourceGroup,
          manufacturer: doc.manufacturer,
          productSku: doc.productSku,
          model: doc.model,
          linkedProductIds: doc.linkedProductIds,
          linkedSkus: doc.linkedSkus,
          linkedCustomerId: doc.linkedCustomerId,
          linkedOpportunityRef: doc.linkedOpportunityRef,
          sourceFilename: doc.sourceFilename || `${doc.id}.txt`,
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

    const replaceTargetId = input.replaceDocumentId?.trim();
    const replaceTarget = replaceTargetId
      ? await this.repository.getDocumentById(replaceTargetId)
      : null;
    if (replaceTargetId && !replaceTarget) {
      throw new KnowledgeConflictError(
        `Document to replace '${replaceTargetId}' not found.`,
        404,
      );
    }

    const effectiveInput: DocumentSourceInput = replaceTarget
      ? { ...input, id: replaceTarget.id }
      : input;
    const effectiveOptions = replaceTarget
      ? { ...options, allowOverwriteIfSameId: true, allowDuplicateContent: true }
      : options;

    let parsed;
    try {
      parsed = await this.parser.parse(effectiveInput);
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : 'Document extraction failed.';
      const cleanTitle = (effectiveInput.title || '').trim();
      const isNeedsOcr = /OCR|scanned|image-only/i.test(errorMsg);
      // Only persist 'failed' document tracking when request metadata passed basic validation (extraction failure)
      if (cleanTitle && err?.constructor?.name !== 'DocumentValidationError') {
        const failedId =
          (effectiveInput.id || '').trim() ||
          `kb_failed_${Date.now().toString(36)}`;
        const failedDoc: KnowledgeDoc = {
          id: failedId,
          title: cleanTitle,
          category: effectiveInput.category,
          contentText: '',
          uploadedByUid: effectiveInput.uploadedByUid,
          sourceFilename: effectiveInput.sourceFilename,
          sourceUrl: effectiveInput.sourceUrl,
          mimeType: effectiveInput.mimeType,
          manufacturer: effectiveInput.manufacturer,
          productSku: effectiveInput.productSku,
          model: effectiveInput.model,
          modelNumbers: effectiveInput.modelNumbers,
          resourceGroup: deriveResourceGroup(effectiveInput.category, effectiveInput.resourceGroup),
          documentScope: inferDocumentScope(
            effectiveInput.documentScope,
            effectiveInput.category,
            effectiveInput.manufacturer,
            effectiveInput.productSku,
            effectiveInput.linkedProductIds ?? [],
          ),
          applicableCategories: effectiveInput.applicableCategories,
          applicabilityNotes: effectiveInput.applicabilityNotes,
          linkedProductIds: effectiveInput.linkedProductIds,
          linkedSkus: effectiveInput.linkedSkus,
          productAssociations: effectiveInput.productAssociations,
          linkedCustomerId: effectiveInput.linkedCustomerId,
          linkedIntakeId: effectiveInput.linkedIntakeId,
          linkedOpportunityRef: effectiveInput.linkedOpportunityRef,
          version: effectiveInput.version,
          provenance: effectiveInput.provenance ?? 'amu-uploaded',
          status: 'failed',
          extractionStatus: isNeedsOcr ? 'needs-ocr' : 'failed',
          embeddingStatus: this.embeddingProvider?.isAvailable() ? 'pending' : 'not-configured',
          indexingStatus: 'failed',
          errorMessage: errorMsg,
          lastProcessedAt: now,
          retrievedAt: effectiveInput.retrievedAt,
          ingestedAt: now,
          updatedAt: now,
          allowedRoles: effectiveInput.allowedRoles,
          allowedBranchIds: effectiveInput.allowedBranchIds,
          isBuiltIn: effectiveInput.isBuiltIn,
        };
        await this.repository.saveDocument(failedDoc);
      }
      throw err;
    }

    const normalized = this.normalizer.normalize(parsed, effectiveInput);

    // Duplicate detection by contentHash (and raw sourceFileHash)
    const duplicate = await this.repository.findByContentHash(normalized.contentHash);
    if (duplicate && duplicate.id !== normalized.id && !effectiveOptions.allowDuplicateContent) {
      throw new KnowledgeConflictError(
        `Duplicate document detected: identical normalized content already indexed under "${duplicate.title}" (${duplicate.id}).`,
        409,
      );
    }
    if (normalized.sourceFileHash && !effectiveOptions.allowDuplicateContent) {
      const allDocs = await this.repository.listDocuments();
      const rawDup = allDocs.find(
        (d) => d.id !== normalized.id && d.sourceFileHash === normalized.sourceFileHash,
      );
      if (rawDup) {
        throw new KnowledgeConflictError(
          `Duplicate file detected: identical raw file already stored under "${rawDup.title}" (${rawDup.id}).`,
          409,
        );
      }
    }

    const existingSameId = replaceTarget ?? (await this.repository.getDocumentById(normalized.id));
    if (existingSameId) {
      const unchangedContent = existingSameId.contentHash === normalized.contentHash;
      const sameVersion = existingSameId.version === normalized.version;
      if (!effectiveOptions.allowOverwriteIfSameId) {
        if (unchangedContent && sameVersion && existingSameId.status === 'indexed') {
          throw new KnowledgeConflictError(
            `Document "${existingSameId.title}" (${existingSameId.id}) already exists with identical content and version. Use reprocessing to re-index.`,
            409,
          );
        }
        if (!unchangedContent && !effectiveInput.version) {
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
    const isCustomerReq = resourceGroup === 'customer-requirements';
    const isProductDoc = resourceGroup === 'product-docs';
    const { verifiedProductIds, mergedAssociations } = isProductDoc
      ? resolveVerifiedProductLinks(
          normalized.linkedProductIds,
          normalized.productAssociations,
          existingSameId,
        )
      : { verifiedProductIds: [] as string[], mergedAssociations: undefined };
    const mergedLinkedSkus = isProductDoc
      ? Array.from(
          new Set([
            ...(normalized.linkedSkus ?? existingSameId?.linkedSkus ?? []),
            ...(normalized.productSku ? [normalized.productSku] : []),
          ]),
        )
      : [];
    const documentScope = isCustomerReq
      ? undefined
      : inferDocumentScope(
          normalized.documentScope ?? existingSameId?.documentScope,
          normalized.category,
          isProductDoc ? normalized.manufacturer : undefined,
          isProductDoc ? normalized.productSku : undefined,
          verifiedProductIds,
        );
    const aiMetadataSuggestions = isProductDoc
      ? buildDeterministicMetadataSuggestions({
          pages: normalized.pages,
          title: normalized.title,
          sourceFilename: normalized.sourceFilename,
          manufacturer: normalized.manufacturer,
        })
      : undefined;
    const mergedModelNumbers = isProductDoc
      ? Array.from(
          new Set([
            ...(normalized.modelNumbers ?? existingSameId?.modelNumbers ?? []),
            ...(normalized.model ? [normalized.model] : []),
            ...(aiMetadataSuggestions?.suggestedModelNumbers ?? []),
          ]),
        )
      : [];
    const mergedApplicableCategories = isCustomerReq
      ? undefined
      : (normalized.applicableCategories ?? existingSameId?.applicableCategories);
    const versionHistory: DocumentVersionEntry[] = replaceTarget
      ? [
          ...(replaceTarget.versionHistory ?? []),
          buildVersionEntryFromDoc(
            replaceTarget,
            now,
            effectiveInput.uploadedByUid,
            effectiveInput.replaceNote,
          ),
        ]
      : [...(existingSameId?.versionHistory ?? [])];

    const extractedSpecs = isProductDoc
      ? extractStructuredSpecsFromPages(normalized.pages, normalized.id, normalized.title)
      : undefined;

    let extractedRequirements = isCustomerReq ? existingSameId?.extractedRequirements : undefined;
    if (isCustomerReq) {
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

    const extractionStatus: DocumentExtractionStatus = 'extracted';

    // Record pending stage explicitly before chunking/embedding
    const pendingDoc: KnowledgeDoc = {
      id: normalized.id,
      title: normalized.title,
      category: normalized.category,
      resourceGroup,
      documentScope,
      applicableCategories:
        mergedApplicableCategories && mergedApplicableCategories.length > 0
          ? mergedApplicableCategories
          : undefined,
      modelNumbers: mergedModelNumbers.length > 0 ? mergedModelNumbers : undefined,
      applicabilityNotes: normalized.applicabilityNotes ?? existingSameId?.applicabilityNotes,
      contentText: normalized.normalizedText.slice(0, 24_000),
      uploadedByUid: normalized.uploadedByUid,
      manufacturer: isProductDoc ? normalized.manufacturer : undefined,
      productSku: isProductDoc ? normalized.productSku : undefined,
      model: isProductDoc ? normalized.model : undefined,
      linkedProductIds: verifiedProductIds.length > 0 ? verifiedProductIds : undefined,
      linkedSkus: mergedLinkedSkus.length > 0 ? mergedLinkedSkus : undefined,
      productAssociations: mergedAssociations,
      linkedCustomerId: isCustomerReq
        ? (normalized.linkedCustomerId ?? existingSameId?.linkedCustomerId)
        : undefined,
      linkedIntakeId: isCustomerReq
        ? (normalized.linkedIntakeId ?? existingSameId?.linkedIntakeId)
        : undefined,
      linkedOpportunityRef: isCustomerReq
        ? (normalized.linkedOpportunityRef ?? existingSameId?.linkedOpportunityRef)
        : undefined,
      extractedSpecs: extractedSpecs && extractedSpecs.length > 0 ? extractedSpecs : undefined,
      extractedRequirements:
        extractedRequirements && extractedRequirements.length > 0
          ? extractedRequirements
          : undefined,
      aiMetadataSuggestions,
      sourceFilename: normalized.sourceFilename,
      sourceUrl: normalized.sourceUrl,
      sourceUrlType: normalized.sourceUrlType,
      mimeType: normalized.mimeType,
      provenance: normalized.provenance,
      version: normalized.version,
      versionHistory: versionHistory.length > 0 ? versionHistory : undefined,
      contentHash: normalized.contentHash,
      sourceFileHash: normalized.sourceFileHash ?? existingSameId?.sourceFileHash,
      status: 'pending',
      extractionStatus,
      embeddingStatus: this.embeddingProvider?.isAvailable() ? 'pending' : 'not-configured',
      indexingStatus: 'indexing',
      pageCount: normalized.pageCount,
      chunkCount: 0,
      lastProcessedAt: now,
      isArchived: existingSameId?.isArchived ?? false,
      archivedAt: existingSameId?.archivedAt,
      archivedByUid: existingSameId?.archivedByUid,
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
        sourceBytes: effectiveInput.buffer,
        sourceMimeType: normalized.mimeType,
        clearSourceBytes: !effectiveInput.buffer,
      });
    } else {
      await this.repository.saveDocument(pendingDoc);
      if (effectiveInput.buffer && this.repository.saveSourceBytes) {
        await this.repository.saveSourceBytes(
          normalized.id,
          effectiveInput.buffer,
          normalized.mimeType,
        );
      } else if (!effectiveInput.buffer && this.repository.deleteSourceBytes) {
        await this.repository.deleteSourceBytes(normalized.id);
      }
      await this.repository.replaceDocumentChunks(normalized.id, chunks);
    }
    this.sourceCache.set(normalized.id, { ...effectiveInput, id: normalized.id });
    // Always purge previous vector records before attempting new embeddings so stale vectors never linger
    await this.vectorIndex.deleteByDocumentId(normalized.id);

    let embeddingModel: string | undefined;
    let embeddingDimensions: number | undefined;
    let embeddingIndexVersion: number | undefined;
    let finalStatus: KnowledgeDocStatus = 'indexed';
    let embeddingStatus: DocumentEmbeddingStatus = 'not-configured';
    let embeddingError: string | undefined;
    let indexingStatus: DocumentIndexingStatus = 'keyword-only';
    let vectorsCreated = 0;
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
        vectorsCreated = vectorRecords.length;
        embeddingModel = this.embeddingProvider.config.modelId;
        embeddingDimensions = this.embeddingProvider.config.dimensions;
        embeddingIndexVersion = this.embeddingProvider.config.indexVersion ?? 1;
        embeddingStatus = 'indexed';
        indexingStatus = 'hybrid-indexed';
      } catch (err) {
        if (err instanceof VectorIndexConfigMismatchError) {
          finalStatus = 'outdated';
          embeddingStatus = 'failed';
          embeddingError = err.message;
          indexingStatus = 'outdated';
          errorMessage = err.message;
          warnings.push(err.message);
        } else {
          const msg = err instanceof Error ? err.message : 'Embedding generation failed.';
          embeddingStatus = 'failed';
          embeddingError = msg;
          indexingStatus = 'keyword-only';
          warnings.push(`Indexed for lexical search; embedding skipped (${msg}).`);
        }
      }
    } else if (chunks.length > 0) {
      embeddingStatus = 'not-configured';
      indexingStatus = 'keyword-only';
      warnings.push('Indexed for lexical retrieval only (no active embedding provider configured).');
    }

    const finalDoc: KnowledgeDoc = {
      ...pendingDoc,
      status: finalStatus,
      extractionStatus,
      embeddingStatus,
      embeddingError,
      indexingStatus,
      errorMessage,
      chunkCount: chunks.length,
      embeddingModel,
      embeddingDimensions,
      embeddingIndexVersion,
      lastProcessedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await this.repository.saveDocument(finalDoc);

    return {
      document: finalDoc,
      status: finalStatus,
      chunksCreated: chunks.length,
      vectorsCreated,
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
        modelNumbers: updatedInput?.modelNumbers ?? existing.modelNumbers,
        resourceGroup: updatedInput?.resourceGroup ?? existing.resourceGroup,
        documentScope: updatedInput?.documentScope ?? existing.documentScope,
        applicableCategories: updatedInput?.applicableCategories ?? existing.applicableCategories,
        applicabilityNotes: updatedInput?.applicabilityNotes ?? existing.applicabilityNotes,
        linkedProductIds: updatedInput?.linkedProductIds ?? existing.linkedProductIds,
        linkedSkus: updatedInput?.linkedSkus ?? existing.linkedSkus,
        productAssociations: updatedInput?.productAssociations ?? existing.productAssociations,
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

  async getDocumentDetail(documentId: string): Promise<{
    document: KnowledgeDoc;
    pages: Array<{ pageNumber: number; section?: string; text: string; chunkCount: number }>;
    chunks: KnowledgeChunk[];
    plainStatus: ReturnType<typeof derivePlainProcessingStatus>;
    versionHistory: DocumentVersionEntry[];
  } | null> {
    const document = await this.repository.getDocumentById(documentId);
    if (!document) return null;
    const chunks = (await this.repository.listChunks(documentId)).sort(
      (a, b) => a.chunkIndex - b.chunkIndex,
    );
    const pageMap = new Map<
      number,
      { pageNumber: number; section?: string; parts: string[]; chunkCount: number }
    >();
    for (const ch of chunks) {
      const pageNum = ch.metadata.pageNumber || 1;
      const entry = pageMap.get(pageNum);
      if (entry) {
        entry.parts.push(ch.text);
        entry.chunkCount += 1;
        if (!entry.section && ch.metadata.section) entry.section = ch.metadata.section;
      } else {
        pageMap.set(pageNum, {
          pageNumber: pageNum,
          section: ch.metadata.section,
          parts: [ch.text],
          chunkCount: 1,
        });
      }
    }
    const pages = Array.from(pageMap.values())
      .sort((a, b) => a.pageNumber - b.pageNumber)
      .map((p) => ({
        pageNumber: p.pageNumber,
        section: p.section,
        text: p.parts.join('\n\n'),
        chunkCount: p.chunkCount,
      }));
    if (pages.length === 0 && document.contentText.trim()) {
      pages.push({
        pageNumber: 1,
        section: undefined,
        text: document.contentText,
        chunkCount: 0,
      });
    }
    return {
      document,
      pages,
      chunks,
      plainStatus: derivePlainProcessingStatus(document),
      versionHistory: document.versionHistory ?? [],
    };
  }

  async retryDocumentEmbedding(documentId: string): Promise<{
    document: KnowledgeDoc;
    embeddingStatus: DocumentEmbeddingStatus;
    vectorsCreated: number;
    embeddingError?: string;
    warnings: string[];
  }> {
    return this.enqueueMutation(async () => {
      const existing = await this.repository.getDocumentById(documentId);
      if (!existing) {
        throw new KnowledgeConflictError(`Knowledge document '${documentId}' not found.`, 404);
      }
      const warnings: string[] = [];
      const chunks = await this.repository.listChunks(documentId);
      if (!this.embeddingProvider || !this.embeddingProvider.isAvailable()) {
        const msg = 'No active embedding provider is configured.';
        warnings.push(msg);
        const updated: KnowledgeDoc = {
          ...existing,
          embeddingStatus: 'not-configured',
          embeddingError: undefined,
          indexingStatus: chunks.length > 0 ? 'keyword-only' : 'pending',
          updatedAt: new Date().toISOString(),
        };
        await this.repository.saveDocument(updated);
        return {
          document: updated,
          embeddingStatus: 'not-configured',
          vectorsCreated: 0,
          warnings,
        };
      }
      if (chunks.length === 0) {
        const msg = 'Document has no extracted chunks to embed. Reprocess the document first.';
        warnings.push(msg);
        return {
          document: existing,
          embeddingStatus: 'failed',
          vectorsCreated: 0,
          embeddingError: msg,
          warnings,
        };
      }

      await this.vectorIndex.deleteByDocumentId(documentId);
      const now = new Date().toISOString();
      try {
        const embedded = await this.embeddingProvider.embedDocuments(chunks.map((c) => c.text));
        const vectorRecords: VectorRecord[] = chunks.map((chunk, i) => ({
          chunkId: chunk.id,
          documentId,
          vector: embedded[i].values,
          modelId: embedded[i].modelId,
          dimensions: embedded[i].dimensions,
          metadata: chunk.metadata,
        }));
        await this.vectorIndex.upsert(vectorRecords, this.embeddingProvider.config);
        const updated: KnowledgeDoc = {
          ...existing,
          status: 'indexed',
          extractionStatus: existing.extractionStatus ?? 'extracted',
          embeddingStatus: 'indexed',
          embeddingError: undefined,
          indexingStatus: 'hybrid-indexed',
          errorMessage: undefined,
          embeddingModel: this.embeddingProvider.config.modelId,
          embeddingDimensions: this.embeddingProvider.config.dimensions,
          embeddingIndexVersion: this.embeddingProvider.config.indexVersion ?? 1,
          lastProcessedAt: now,
          updatedAt: now,
        };
        await this.repository.saveDocument(updated);
        return {
          document: updated,
          embeddingStatus: 'indexed',
          vectorsCreated: vectorRecords.length,
          warnings,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Embedding retry failed.';
        warnings.push(msg);
        const updated: KnowledgeDoc = {
          ...existing,
          embeddingStatus: 'failed',
          embeddingError: msg,
          indexingStatus: err instanceof VectorIndexConfigMismatchError ? 'outdated' : 'keyword-only',
          errorMessage: err instanceof VectorIndexConfigMismatchError ? msg : existing.errorMessage,
          lastProcessedAt: now,
          updatedAt: now,
        };
        await this.repository.saveDocument(updated);
        return {
          document: updated,
          embeddingStatus: 'failed',
          vectorsCreated: 0,
          embeddingError: msg,
          warnings,
        };
      }
    });
  }

  async archiveDocument(documentId: string, actorUid?: string): Promise<KnowledgeDoc> {
    return this.enqueueMutation(async () => {
      const existing = await this.repository.getDocumentById(documentId);
      if (!existing) {
        throw new KnowledgeConflictError(`Knowledge document '${documentId}' not found.`, 404);
      }
      const now = new Date().toISOString();
      const updated: KnowledgeDoc = {
        ...existing,
        isArchived: true,
        archivedAt: now,
        archivedByUid: actorUid,
        updatedAt: now,
      };
      await this.repository.saveDocument(updated);
      return updated;
    });
  }

  async restoreDocument(documentId: string): Promise<KnowledgeDoc> {
    return this.enqueueMutation(async () => {
      const existing = await this.repository.getDocumentById(documentId);
      if (!existing) {
        throw new KnowledgeConflictError(`Knowledge document '${documentId}' not found.`, 404);
      }
      const now = new Date().toISOString();
      const updated: KnowledgeDoc = {
        ...existing,
        isArchived: false,
        archivedAt: undefined,
        archivedByUid: undefined,
        updatedAt: now,
      };
      await this.repository.saveDocument(updated);
      return updated;
    });
  }

  async suggestMetadataForDocument(
    documentId: string,
    catalogProducts: FilteredProduct[] = [],
  ): Promise<{ document: KnowledgeDoc; suggestions: DocumentMetadataSuggestions }> {
    return this.enqueueMutation(async () => {
      const detail = await this.getDocumentDetail(documentId);
      if (!detail) {
        throw new KnowledgeConflictError(`Knowledge document '${documentId}' not found.`, 404);
      }
      if (deriveResourceGroup(detail.document.category, detail.document.resourceGroup) === 'customer-requirements') {
        throw new KnowledgeConflictError(
          'Product metadata suggestions are only available for product datasheets and technical documents.',
          400,
        );
      }
      const pages = detail.pages.map((p) => ({
        pageNumber: p.pageNumber,
        text: p.text,
        detectedSection: p.section,
      }));
      const suggestions = buildDeterministicMetadataSuggestions({
        pages,
        title: detail.document.title,
        sourceFilename: detail.document.sourceFilename ?? `${detail.document.id}.txt`,
        manufacturer: detail.document.manufacturer,
        catalogProducts,
      });
      const updated: KnowledgeDoc = {
        ...detail.document,
        aiMetadataSuggestions: suggestions,
        updatedAt: new Date().toISOString(),
      };
      await this.repository.saveDocument(updated);
      return { document: updated, suggestions };
    });
  }

  async updateDocumentMetadata(
    documentId: string,
    updates: {
      title?: string;
      category?: KnowledgeCategory;
      resourceGroup?: KnowledgeResourceGroup;
      documentScope?: KnowledgeDocumentScope;
      applicableCategories?: string[];
      modelNumbers?: string[];
      applicabilityNotes?: string;
      productSku?: string;
      manufacturer?: string;
      model?: string;
      linkedProductIds?: string[];
      linkedSkus?: string[];
      productAssociations?: DocumentProductAssociation[];
      linkedCustomerId?: string;
      linkedIntakeId?: string;
      linkedOpportunityRef?: string;
      extractedRequirements?: ExtractedRequirementItem[];
      aiMetadataSuggestions?: DocumentMetadataSuggestions;
    },
  ): Promise<KnowledgeDoc> {
    return this.enqueueMutation(async () => {
      const existing = await this.repository.getDocumentById(documentId);
      if (!existing) {
        throw new KnowledgeConflictError(`Knowledge document '${documentId}' not found.`, 404);
      }
      const existingGroup = deriveResourceGroup(existing.category, existing.resourceGroup);
      const nextCategory = updates.category ?? existing.category;
      const nextGroup = deriveResourceGroup(nextCategory);
      if (updates.category && nextGroup !== existingGroup) {
        throw new KnowledgeConflictError(
          `Cannot change document type across sections (${existingGroup} to ${nextGroup}).`,
          400,
        );
      }
      const isCustomerReq = existingGroup === 'customer-requirements';
      const isProductDoc = existingGroup === 'product-docs';

      const { verifiedProductIds, mergedAssociations } = isProductDoc
        ? resolveVerifiedProductLinks(
            updates.linkedProductIds,
            updates.productAssociations,
            existing,
          )
        : { verifiedProductIds: [] as string[], mergedAssociations: undefined };
      const nextManufacturer = isProductDoc
        ? updates.manufacturer !== undefined
          ? updates.manufacturer.trim() || undefined
          : existing.manufacturer
        : undefined;
      const nextProductSku = isProductDoc
        ? updates.productSku !== undefined
          ? updates.productSku.trim() || undefined
          : existing.productSku
        : undefined;
      const next: KnowledgeDoc = {
        ...existing,
        title: updates.title?.trim() || existing.title,
        category: nextCategory,
        resourceGroup: existingGroup,
        documentScope: isCustomerReq
          ? undefined
          : inferDocumentScope(
              updates.documentScope ?? existing.documentScope,
              nextCategory,
              nextManufacturer,
              nextProductSku,
              verifiedProductIds,
            ),
        applicableCategories: isCustomerReq
          ? undefined
          : updates.applicableCategories !== undefined
            ? Array.from(new Set(updates.applicableCategories.map((v) => v.trim()).filter(Boolean)))
            : existing.applicableCategories,
        modelNumbers: isProductDoc
          ? updates.modelNumbers !== undefined
            ? Array.from(new Set(updates.modelNumbers.map((v) => v.trim()).filter(Boolean)))
            : existing.modelNumbers
          : undefined,
        applicabilityNotes:
          updates.applicabilityNotes !== undefined
            ? updates.applicabilityNotes.trim() || undefined
            : existing.applicabilityNotes,
        productSku: nextProductSku,
        manufacturer: nextManufacturer,
        model: isProductDoc
          ? updates.model !== undefined
            ? updates.model.trim() || undefined
            : existing.model
          : undefined,
        linkedProductIds: isProductDoc && verifiedProductIds.length > 0 ? verifiedProductIds : undefined,
        linkedSkus: isProductDoc
          ? updates.linkedSkus !== undefined
            ? Array.from(new Set(updates.linkedSkus.map((v) => v.trim()).filter(Boolean)))
            : existing.linkedSkus
          : undefined,
        productAssociations: isProductDoc ? mergedAssociations : undefined,
        linkedCustomerId: isCustomerReq
          ? updates.linkedCustomerId !== undefined
            ? updates.linkedCustomerId.trim() || undefined
            : existing.linkedCustomerId
          : undefined,
        linkedIntakeId: isCustomerReq
          ? updates.linkedIntakeId !== undefined
            ? updates.linkedIntakeId.trim() || undefined
            : existing.linkedIntakeId
          : undefined,
        linkedOpportunityRef: isCustomerReq
          ? updates.linkedOpportunityRef !== undefined
            ? updates.linkedOpportunityRef.trim() || undefined
            : existing.linkedOpportunityRef
          : undefined,
        extractedRequirements: isCustomerReq
          ? updates.extractedRequirements !== undefined
            ? updates.extractedRequirements
            : existing.extractedRequirements
          : undefined,
        aiMetadataSuggestions: isProductDoc
          ? updates.aiMetadataSuggestions !== undefined
            ? updates.aiMetadataSuggestions
            : existing.aiMetadataSuggestions
          : undefined,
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
    documentsStored: number;
    documentsExtracted: number;
    documentsArchived: number;
    chunksStored: number;
    failedOrPendingCount: number;
    embeddingErrorSummary?: string;
    activeRetrievalMode: 'hybrid' | 'lexical-fallback';
    modeExplanation: string;
    embeddingModel?: string;
    embeddingDimensions?: number;
    embeddingIndexVersion?: number;
  }> {
    const embeddingConfigured = Boolean(this.embeddingProvider?.isAvailable());
    const [vectorCount, indexConfig, docs, chunks] = await Promise.all([
      this.vectorIndex.count(),
      this.vectorIndex.getConfig(),
      this.repository.listDocuments(),
      this.repository.listChunks(),
    ]);
    const documentsStored = docs.length;
    const documentsArchived = docs.filter((d) => Boolean(d.isArchived)).length;
    const documentsExtracted = docs.filter(
      (d) =>
        d.extractionStatus === 'extracted' ||
        (d.extractionStatus === undefined && d.status !== 'failed' && (d.chunkCount ?? 0) > 0),
    ).length;
    const failedOrPendingCount = docs.filter(
      (d) =>
        !d.isArchived &&
        (d.status === 'failed' ||
          d.status === 'pending' ||
          d.extractionStatus === 'needs-ocr' ||
          d.extractionStatus === 'failed' ||
          d.embeddingStatus === 'failed'),
    ).length;
    const firstEmbeddingError = docs.find((d) => !d.isArchived && d.embeddingError)?.embeddingError;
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
      documentsStored,
      documentsExtracted,
      documentsArchived,
      chunksStored: chunks.length,
      failedOrPendingCount,
      ...(firstEmbeddingError ? { embeddingErrorSummary: firstEmbeddingError } : {}),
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
