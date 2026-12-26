import type {
  AuthContext,
  DocumentProductAssociation,
  EnterpriseRole,
  KnowledgeCategory,
  KnowledgeDoc,
  KnowledgeDocProvenance,
  KnowledgeDocStatus,
  KnowledgeDocumentScope,
  KnowledgeResourceGroup,
  KnowledgeSourceUrlType,
} from '../types/enterprise.ts';

export interface DocumentSourceInput {
  id?: string;
  title: string;
  category: KnowledgeCategory;
  resourceGroup?: KnowledgeResourceGroup;
  documentScope?: KnowledgeDocumentScope;
  applicableCategories?: string[];
  modelNumbers?: string[];
  applicabilityNotes?: string;
  sourceFilename: string;
  sourceUrl?: string;
  sourceUrlType?: KnowledgeSourceUrlType;
  mimeType: string;
  buffer?: Buffer;
  textContent?: string;
  manufacturer?: string;
  productSku?: string;
  linkedProductIds?: string[];
  linkedSkus?: string[];
  productAssociations?: DocumentProductAssociation[];
  linkedCustomerId?: string;
  linkedIntakeId?: string;
  linkedOpportunityRef?: string;
  model?: string;
  version?: string;
  replaceDocumentId?: string;
  replaceNote?: string;
  retrievedAt?: string;
  provenance?: KnowledgeDocProvenance;
  uploadedByUid: string;
  allowedRoles?: EnterpriseRole[];
  allowedBranchIds?: string[];
  isBuiltIn?: boolean;
}

export interface DocumentSource {
  readonly sourceId: string;
  loadSources(): Promise<DocumentSourceInput[]>;
}

export interface ParsedPage {
  pageNumber: number;
  text: string;
  detectedSection?: string;
}

export interface ParsedDocument {
  title: string;
  sourceFilename: string;
  mimeType: string;
  pages: ParsedPage[];
  fullText: string;
  pageCount: number;
  extractionMethod: 'pdf-pdfjs' | 'pdf-native' | 'pdf-pypdf2' | 'text-plain' | 'html-stripped';
}

export interface DocumentParser {
  supports(mimeType: string, filename: string): boolean;
  parse(input: DocumentSourceInput): Promise<ParsedDocument>;
}

export interface NormalizedDocument {
  id: string;
  title: string;
  category: KnowledgeCategory;
  resourceGroup?: KnowledgeResourceGroup;
  documentScope?: KnowledgeDocumentScope;
  applicableCategories?: string[];
  modelNumbers?: string[];
  applicabilityNotes?: string;
  sourceFilename: string;
  sourceUrl?: string;
  sourceUrlType?: KnowledgeSourceUrlType;
  mimeType: string;
  pages: ParsedPage[];
  normalizedText: string;
  pageCount: number;
  contentHash: string;
  sourceFileHash?: string;
  manufacturer?: string;
  productSku?: string;
  linkedProductIds?: string[];
  linkedSkus?: string[];
  productAssociations?: DocumentProductAssociation[];
  linkedCustomerId?: string;
  linkedIntakeId?: string;
  linkedOpportunityRef?: string;
  model?: string;
  version?: string;
  retrievedAt?: string;
  provenance: KnowledgeDocProvenance;
  uploadedByUid: string;
  allowedRoles?: EnterpriseRole[];
  allowedBranchIds?: string[];
  isBuiltIn?: boolean;
}

export interface DocumentNormalizer {
  normalize(parsed: ParsedDocument, input: DocumentSourceInput): NormalizedDocument;
}

export interface ChunkMetadata {
  documentId: string;
  documentTitle: string;
  manufacturer?: string;
  productSku?: string;
  model?: string;
  modelNumbers?: string[];
  category: KnowledgeCategory;
  documentScope?: KnowledgeDocumentScope;
  applicableCategories?: string[];
  pageNumber: number;
  section?: string;
  sourceFilename: string;
  sourceUrl?: string;
  sourceUrlType?: KnowledgeSourceUrlType;
  provenance: KnowledgeDocProvenance;
  version?: string;
  retrievedAt?: string;
  ingestedAt: string;
  contentHash: string;
  sourceFileHash?: string;
  allowedRoles?: EnterpriseRole[];
  allowedBranchIds?: string[];
}

export interface KnowledgeChunk {
  id: string;
  documentId: string;
  chunkIndex: number;
  text: string;
  metadata: ChunkMetadata;
}

export interface DocumentChunker {
  chunk(document: NormalizedDocument, ingestedAt: string): KnowledgeChunk[];
}

export interface EmbeddingConfig {
  modelId: string;
  dimensions: number;
  indexVersion?: number;
}

export interface EmbeddingVectorResult {
  values: number[];
  modelId: string;
  dimensions: number;
}

export interface EmbeddingProvider {
  readonly config: EmbeddingConfig;
  isAvailable(): boolean;
  embedDocuments(texts: string[]): Promise<EmbeddingVectorResult[]>;
  embedQuery(text: string): Promise<EmbeddingVectorResult>;
}

export interface VectorRecord {
  chunkId: string;
  documentId: string;
  vector: number[];
  modelId: string;
  dimensions: number;
  metadata: ChunkMetadata;
}

export interface VectorSearchFilters {
  category?: KnowledgeCategory;
  documentScope?: KnowledgeDocumentScope;
  manufacturer?: string;
  productSku?: string;
  model?: string;
  documentIds?: string[];
}

export interface VectorSearchOptions {
  queryVector: number[];
  modelId: string;
  dimensions: number;
  topK: number;
  minSimilarity?: number;
  filters?: VectorSearchFilters;
  authContext?: AuthContext;
}

export interface VectorSearchHit {
  chunkId: string;
  documentId: string;
  similarity: number;
  metadata: ChunkMetadata;
}

export interface VectorIndex {
  getConfig(): Promise<EmbeddingConfig | null>;
  upsert(records: VectorRecord[], config: EmbeddingConfig): Promise<void>;
  deleteByDocumentId(documentId: string): Promise<void>;
  clearAndReconfigure(config: EmbeddingConfig): Promise<void>;
  search(options: VectorSearchOptions): Promise<VectorSearchHit[]>;
  count(): Promise<number>;
  listDocumentIds?(): Promise<string[]>;
}

export type CitationAssociationStatus =
  | 'verified-product'
  | 'suggested-product'
  | 'category-reference'
  | 'supplier-reference'
  | 'general-reference';

export interface CitationReference {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  category: KnowledgeCategory;
  documentScope?: KnowledgeDocumentScope;
  applicableCategories?: string[];
  linkedProductIds?: string[];
  associationStatus?: CitationAssociationStatus;
  pageNumber: number;
  section?: string;
  sourceFilename?: string;
  sourceUrl?: string;
  sourceUrlType?: KnowledgeSourceUrlType;
  provenance: KnowledgeDocProvenance;
  productSku?: string;
  manufacturer?: string;
  model?: string;
  version?: string;
  retrievedAt?: string;
  score: number;
  retrievalMethod: 'hybrid' | 'lexical' | 'vector';
  excerpt: string;
}

export type InsufficientEvidenceReason =
  | 'NO_AUTHORIZED_CHUNKS'
  | 'EMPTY_QUERY'
  | 'PRODUCT_MODEL_MISMATCH'
  | 'NO_MATCH_ABOVE_THRESHOLD'
  | 'LOW_QUERY_COVERAGE';

export interface RetrievalThresholdConfig {
  minSimilarity: number;
  minLexicalScore: number;
  minHybridScore: number;
  minVectorOnlySimilarity: number;
  minCoverageRatioForMultiTerm: number;
}

export interface RetrievedChunkResult {
  chunk: KnowledgeChunk;
  lexicalScore: number;
  vectorScore: number | null;
  combinedScore: number;
  citation: CitationReference;
}

export interface RetrievedContext {
  query: string;
  retrievalMode: 'hybrid' | 'lexical-only';
  embeddingConfigured: boolean;
  embeddingModel?: string;
  embeddingDimensions?: number;
  totalCandidateChunks: number;
  rejectedCandidateCount?: number;
  results: RetrievedChunkResult[];
  citations: CitationReference[];
  insufficientEvidence: boolean;
  insufficientEvidenceReason?: InsufficientEvidenceReason;
  thresholdsUsed?: RetrievalThresholdConfig;
  notices: string[];
}

export interface RetrievalQuery {
  query: string;
  authContext: AuthContext;
  branchFilter?: string;
  category?: KnowledgeCategory;
  manufacturer?: string;
  productSku?: string;
  linkedProductId?: string;
  documentScope?: KnowledgeDocumentScope;
  includeArchived?: boolean;
  model?: string;
  topK?: number;
  minSimilarity?: number;
  minLexicalScore?: number;
  minHybridScore?: number;
  minVectorOnlySimilarity?: number;
  minCoverageRatio?: number;
}

export interface KnowledgeRetriever {
  retrieve(query: RetrievalQuery): Promise<RetrievedContext>;
}

export interface KnowledgeIngestionRecord {
  document: KnowledgeDoc;
  status: KnowledgeDocStatus;
  chunksCreated: number;
  vectorsCreated?: number;
  duplicateOfDocumentId?: string;
  reprocessed?: boolean;
  warnings: string[];
}

export interface KnowledgeRepository {
  listDocuments(): Promise<KnowledgeDoc[]>;
  getDocumentById(id: string): Promise<KnowledgeDoc | null>;
  findByContentHash(contentHash: string): Promise<KnowledgeDoc | null>;
  saveDocument(doc: KnowledgeDoc): Promise<void>;
  deleteDocument(id: string): Promise<boolean>;
  listChunks(documentId?: string): Promise<KnowledgeChunk[]>;
  replaceDocumentChunks(documentId: string, chunks: KnowledgeChunk[]): Promise<void>;
  deleteDocumentChunks(documentId: string): Promise<void>;
  markNonMatchingEmbeddingsOutdated(activeConfig: EmbeddingConfig): Promise<number>;
  saveSourceBytes?(documentId: string, bytes: Buffer, mimeType?: string): Promise<void>;
  loadSourceBytes?(documentId: string): Promise<Buffer | null>;
  deleteSourceBytes?(documentId: string): Promise<void>;
  saveDocumentWithSourceAndChunks?(params: {
    document: KnowledgeDoc;
    chunks: KnowledgeChunk[];
    sourceBytes?: Buffer;
    sourceMimeType?: string;
    clearSourceBytes?: boolean;
  }): Promise<void>;
}
