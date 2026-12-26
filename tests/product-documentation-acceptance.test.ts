import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  DefaultDocumentParser,
  DocumentExtractionError,
} from '../src/rag/ingestion.ts';
import {
  InMemoryKnowledgeRepository,
  KnowledgeConflictError,
  KnowledgeService,
} from '../src/rag/knowledgeService.ts';
import type {
  EmbeddingConfig,
  EmbeddingProvider,
  EmbeddingVectorResult,
} from '../src/rag/interfaces.ts';
import { derivePlainProcessingStatus } from '../src/rag/documentIntelligence.ts';
import {
  evaluateMultiProductCompliance,
  findSupportingKnowledgeDocs,
} from '../src/engines/productIntelligence.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type AuthContext,
  type FilteredProduct,
} from '../src/types/enterprise.ts';

const ADMIN_AUTH: AuthContext = {
  uid: 'uid_admin_test',
  email: 'admin@amu.example',
  emailVerified: true,
  displayName: 'Test Admin',
  role: EnterpriseRole.SYSTEM_ADMIN,
  branchId: 'branch_addis_hq',
  allowedBranchIds: ['branch_addis_hq'],
  allowAllBranches: true,
  active: true,
  permissions: ROLE_PERMISSIONS[EnterpriseRole.SYSTEM_ADMIN],
};

function makeProduct(overrides: Partial<FilteredProduct>): FilteredProduct {
  return {
    id: overrides.id ?? 'prod_default',
    sku: overrides.sku ?? 'SKU-DEFAULT',
    name: overrides.name ?? 'Sample Product',
    brand: overrides.brand ?? 'Dell',
    manufacturer: overrides.manufacturer ?? overrides.brand ?? 'Dell',
    model: overrides.model ?? 'Model-X',
    category: overrides.category ?? 'Servers & Storage',
    productType: 'Hardware',
    lifecycleStatus: 'Active',
    specsSummary: overrides.specsSummary ?? 'Standard server hardware',
    warrantyMonths: overrides.warrantyMonths ?? 36,
    sellingPrice: 1000,
    maxDiscountPct: 10,
    supplierName: 'Demo Supplier',
    active: true,
    specifications: overrides.specifications,
    ...overrides,
  };
}

class MockEmbeddingProvider implements EmbeddingProvider {
  readonly config: EmbeddingConfig = {
    modelId: 'gemini-embedding-2',
    dimensions: 4,
    indexVersion: 1,
  };
  shouldFail = false;

  isAvailable(): boolean {
    return true;
  }

  async embedDocuments(texts: string[]): Promise<EmbeddingVectorResult[]> {
    if (this.shouldFail) {
      throw new Error('Simulated embedding provider outage (429 quota exceeded)');
    }
    return texts.map((t) => ({
      values: this.vectorize(t),
      modelId: this.config.modelId,
      dimensions: this.config.dimensions,
    }));
  }

  async embedQuery(text: string): Promise<EmbeddingVectorResult> {
    if (this.shouldFail) {
      throw new Error('Simulated embedding provider outage (429 quota exceeded)');
    }
    return {
      values: this.vectorize(text),
      modelId: this.config.modelId,
      dimensions: this.config.dimensions,
    };
  }

  private vectorize(text: string): number[] {
    const l = text.toLowerCase();
    return [
      l.includes('ups') || l.includes('power') ? 1 : 0.1,
      l.includes('printer') || l.includes('ppm') ? 1 : 0.1,
      l.includes('server') || l.includes('raid') ? 1 : 0.1,
      l.includes('firewall') || l.includes('vpn') ? 1 : 0.1,
    ];
  }
}

test('Scenario A: General reference document uploads with zero linked products and preserves scope', async () => {
  const svc = new KnowledgeService({ repository: new InMemoryKnowledgeRepository() });
  const result = await svc.ingestDocument({
    title: 'IEEE Power Protection Standard Guide',
    category: 'Technical Standard',
    documentScope: 'general-reference',
    sourceFilename: 'ieee-power-guide.txt',
    mimeType: 'text/plain',
    textContent:
      'Power protection guidance for data center UPS sizing. Online double-conversion topology isolates voltage fluctuations.',
    uploadedByUid: ADMIN_AUTH.uid,
  });

  assert.equal(result.document.documentScope, 'general-reference');
  assert.equal(result.document.linkedProductIds, undefined);
  assert.equal(result.document.extractionStatus, 'extracted');
  assert.equal(result.document.embeddingStatus, 'not-configured');
  assert.equal(result.document.indexingStatus, 'keyword-only');
  assert.equal(derivePlainProcessingStatus(result.document).label, 'Keyword Search Only');
  assert.ok(result.chunksCreated >= 1);
  assert.equal(result.vectorsCreated, 0);
});

test('Scenario B: Multi-product document links cleanly and keeps unverified suggestions separate', async () => {
  const prodA = makeProduct({ id: 'p_r740', sku: 'DELL-R740', name: 'PowerEdge R740', model: 'R740' });
  const prodB = makeProduct({ id: 'p_r940', sku: 'DELL-R940', name: 'PowerEdge R940', model: 'R940' });
  const prodC = makeProduct({ id: 'p_t150', sku: 'DELL-T150', name: 'PowerEdge T150', model: 'T150' });

  const svc = new KnowledgeService({ repository: new InMemoryKnowledgeRepository() });
  const ingested = await svc.ingestDocument({
    title: 'Dell PowerEdge Comparison Sheet',
    category: 'Product Datasheet',
    documentScope: 'multiple-products',
    manufacturer: 'Dell',
    sourceFilename: 'dell-compare.txt',
    mimeType: 'text/plain',
    textContent:
      'Comparison covering PowerEdge R740 (DELL-R740), PowerEdge R940 (DELL-R940), and brief mention of T150.',
    linkedProductIds: [prodA.id, prodB.id],
    productAssociations: [
      { productId: prodA.id, sku: prodA.sku, productName: prodA.name, associationType: 'applicable', verificationStatus: 'verified' },
      { productId: prodB.id, sku: prodB.sku, productName: prodB.name, associationType: 'applicable', verificationStatus: 'verified' },
      { productId: prodC.id, sku: prodC.sku, productName: prodC.name, associationType: 'mentioned', verificationStatus: 'suggested' },
    ],
    uploadedByUid: ADMIN_AUTH.uid,
  });

  // Only verified associations sync into linkedProductIds!
  assert.deepEqual(ingested.document.linkedProductIds, [prodA.id, prodB.id]);
  assert.equal(ingested.document.productAssociations?.length, 3);

  // Suggest metadata NEVER auto-links prodC
  const suggested = await svc.suggestMetadataForDocument(ingested.document.id, [prodA, prodB, prodC]);
  assert.equal(suggested.suggestions.reviewStatus, 'needs-review');
  assert.deepEqual(suggested.document.linkedProductIds, [prodA.id, prodB.id]);
  assert.ok(suggested.suggestions.candidateProductMatches.every((m) => m.status === 'suggested'));
});

test('Scenario C: Real multi-page manufacturer PDF extraction preserves page references', async () => {
  const pdfPath = path.resolve('tests/fixtures/real-manufacturer-pdfs/synology-ds923plus-en.pdf');
  assert.ok(fs.existsSync(pdfPath), 'Expected Synology fixture PDF');
  const buffer = fs.readFileSync(pdfPath);

  const svc = new KnowledgeService({
    repository: new InMemoryKnowledgeRepository(),
    parser: new DefaultDocumentParser({ allowPythonFallback: false }),
  });
  const ingested = await svc.ingestDocument({
    title: 'Synology DS923+ Official Datasheet',
    category: 'Product Datasheet',
    documentScope: 'specific-product',
    manufacturer: 'Synology',
    sourceFilename: 'synology-ds923plus-en.pdf',
    mimeType: 'application/pdf',
    buffer,
    uploadedByUid: ADMIN_AUTH.uid,
  });

  assert.ok((ingested.document.pageCount ?? 0) >= 2, 'Expected multi-page PDF');
  assert.ok(ingested.chunksCreated >= 2, 'Expected multiple chunks');
  const detail = await svc.getDocumentDetail(ingested.document.id);
  assert.ok(detail && detail.pages.length >= 2, 'Expected preserved multi-page references');
  assert.ok(
    (ingested.document.aiMetadataSuggestions?.suggestedModelNumbers.length ?? 0) >= 1,
    'Expected detected model numbers from datasheet',
  );
});

test('Scenario D: Scanned/image-only PDF fails clearly with OCR-required guidance', async () => {
  // Minimal valid PDF with an embedded image object and zero selectable text
  const scannedPdf = Buffer.from(
    '%PDF-1.4\n1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 4 0 R >> >> >>endobj\n4 0 obj<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /Length 0 >>stream\n\nendstream\nendobj\ntrailer<< /Root 1 0 R >>\n%%EOF',
    'utf8',
  );
  const svc = new KnowledgeService({
    repository: new InMemoryKnowledgeRepository(),
    parser: new DefaultDocumentParser({ allowPythonFallback: false }),
  });

  await assert.rejects(
    async () => {
      await svc.ingestDocument({
        id: 'doc_scanned_test',
        title: 'Scanned Warranty PDF',
        category: 'Warranty Policy',
        sourceFilename: 'scanned.pdf',
        mimeType: 'application/pdf',
        buffer: scannedPdf,
        uploadedByUid: ADMIN_AUTH.uid,
      });
    },
    (err: unknown) => {
      assert.ok(err instanceof DocumentExtractionError);
      assert.match(err.message, /OCR|scanned|image-only/i);
      return true;
    },
  );
  const tracked = await svc.repository.getDocumentById('doc_scanned_test');
  assert.ok(tracked);
  assert.equal(tracked.status, 'failed');
  assert.equal(derivePlainProcessingStatus(tracked).label, 'Failed — Retry Available');
});

test('Scenario E: Duplicate normalized content and duplicate raw file hash are rejected cleanly', async () => {
  const svc = new KnowledgeService({ repository: new InMemoryKnowledgeRepository() });
  const raw = Buffer.from('Unique technical datasheet for Vertiv Edge UPS 1500VA online double conversion.');
  await svc.ingestDocument({
    title: 'Vertiv Edge Original',
    category: 'Product Datasheet',
    sourceFilename: 'vertiv-v1.txt',
    mimeType: 'text/plain',
    buffer: raw,
    version: '1.0',
    uploadedByUid: ADMIN_AUTH.uid,
  });

  await assert.rejects(
    () =>
      svc.ingestDocument({
        title: 'Vertiv Edge Copy',
        category: 'Product Datasheet',
        sourceFilename: 'vertiv-copy.txt',
        mimeType: 'text/plain',
        buffer: raw,
        version: '1.1',
        uploadedByUid: ADMIN_AUTH.uid,
      }),
    (err: unknown) => {
      assert.ok(err instanceof KnowledgeConflictError);
      assert.equal(err.statusCode, 409);
      assert.match(err.message, /Vertiv Edge Original/);
      return true;
    },
  );
});

test('Scenario F: Embedding failure preserves extracted doc & chunks and supports safe retry (MOCKED embedding provider)', async () => {
  const provider = new MockEmbeddingProvider();
  provider.shouldFail = true;
  const svc = new KnowledgeService({
    repository: new InMemoryKnowledgeRepository(),
    embeddingProvider: provider,
  });

  const ingested = await svc.ingestDocument({
    title: 'HP LaserJet M507 Guide',
    category: 'Product Datasheet',
    documentScope: 'specific-product',
    sourceFilename: 'hp-m507.txt',
    mimeType: 'text/plain',
    textContent: 'HP LaserJet Enterprise M507 printer delivers 45 ppm fast duplex printing.',
    uploadedByUid: ADMIN_AUTH.uid,
  });

  // Document and chunks MUST be preserved; error MUST NOT be swallowed
  assert.equal(ingested.document.extractionStatus, 'extracted');
  assert.equal(ingested.document.embeddingStatus, 'failed');
  assert.match(ingested.document.embeddingError || '', /429 quota exceeded/);
  assert.equal(ingested.document.indexingStatus, 'keyword-only');
  assert.ok(ingested.chunksCreated >= 1);
  assert.equal(ingested.vectorsCreated, 0);
  assert.equal(derivePlainProcessingStatus(ingested.document).label, 'Keyword Search Only');

  // Keyword retrieval still works while embeddings failed
  const kwSearch = await svc.retrieve({ query: 'M507 45 ppm printer', authContext: ADMIN_AUTH });
  assert.equal(kwSearch.retrievalMode, 'lexical-only');
  assert.ok(kwSearch.results.length >= 1);

  // Retry succeeds without re-uploading once provider recovers
  provider.shouldFail = false;
  const retried = await svc.retryDocumentEmbedding(ingested.document.id);
  assert.equal(retried.embeddingStatus, 'indexed');
  assert.ok(retried.vectorsCreated >= 1);
  assert.equal(retried.document.indexingStatus, 'hybrid-indexed');
  assert.equal(retried.document.embeddingError, undefined);
  assert.equal(derivePlainProcessingStatus(retried.document).label, 'Indexed');
});

test('Scenario G: Zero vectors honestly reports keyword-only retrieval mode', async () => {
  const svc = new KnowledgeService({ repository: new InMemoryKnowledgeRepository() });
  await svc.ingestDocument({
    title: 'FortiGate 60F Datasheet',
    category: 'Product Datasheet',
    sourceFilename: 'fg60f.txt',
    mimeType: 'text/plain',
    textContent: 'FortiGate 60F firewall supports SD-WAN and IPsec VPN throughput.',
    uploadedByUid: ADMIN_AUTH.uid,
  });
  const diag = await svc.getIndexDiagnostics();
  assert.equal(diag.vectorsGenerated, false);
  assert.equal(diag.vectorCount, 0);
  assert.equal(diag.activeRetrievalMode, 'lexical-fallback');
  assert.equal(diag.documentsStored, 1);
  assert.equal(diag.documentsExtracted, 1);
  assert.ok(diag.chunksStored >= 1);
});

test('Scenario H: Replacing document retains version history', async () => {
  const svc = new KnowledgeService({ repository: new InMemoryKnowledgeRepository() });
  const v1 = await svc.ingestDocument({
    title: 'UniFi PoE Switch Spec',
    category: 'Product Datasheet',
    sourceFilename: 'unifi-v1.txt',
    mimeType: 'text/plain',
    textContent: 'UniFi Pro 24 PoE switch provides 400W PoE budget.',
    version: '1.0',
    uploadedByUid: ADMIN_AUTH.uid,
  });

  const v2 = await svc.ingestDocument({
    title: 'UniFi PoE Switch Spec',
    category: 'Product Datasheet',
    sourceFilename: 'unifi-v2.txt',
    mimeType: 'text/plain',
    textContent: 'UniFi Pro 24 PoE switch provides 450W PoE budget and 10G SFP+ uplinks.',
    version: '2.0',
    replaceDocumentId: v1.document.id,
    replaceNote: 'Updated 2026 power budget revision',
    uploadedByUid: ADMIN_AUTH.uid,
  });

  assert.equal(v2.document.id, v1.document.id);
  assert.equal(v2.document.version, '2.0');
  assert.equal(v2.document.versionHistory?.length, 1);
  assert.equal(v2.document.versionHistory?.[0].version, '1.0');
  assert.match(v2.document.versionHistory?.[0].note || '', /2026 power budget/);
});

test('Scenario I: Archiving hides document from active search & product support without destroying history', async () => {
  const prod = makeProduct({ id: 'p_ups', sku: 'UPS-2200', name: 'Vertiv 2200VA UPS', category: 'Power Protection & UPS' });
  const svc = new KnowledgeService({ repository: new InMemoryKnowledgeRepository() });
  const ingested = await svc.ingestDocument({
    title: 'Legacy UPS Manual',
    category: 'Product Manual',
    documentScope: 'specific-product',
    linkedProductIds: [prod.id],
    sourceFilename: 'legacy-ups.txt',
    mimeType: 'text/plain',
    textContent: 'Legacy UPS-2200 battery replacement procedure.',
    uploadedByUid: ADMIN_AUTH.uid,
  });

  const archived = await svc.archiveDocument(ingested.document.id, ADMIN_AUTH.uid);
  assert.equal(archived.isArchived, true);
  assert.equal(derivePlainProcessingStatus(archived).label, 'Archived');

  // Excluded from active retrieval by default
  const activeSearch = await svc.retrieve({ query: 'UPS-2200 battery', authContext: ADMIN_AUTH });
  assert.equal(activeSearch.results.length, 0);

  // Visible when includeArchived is true
  const archiveSearch = await svc.retrieve({
    query: 'UPS-2200 battery',
    authContext: ADMIN_AUTH,
    includeArchived: true,
  });
  assert.equal(archiveSearch.results.length, 1);

  // Excluded from product intelligence supporting docs
  assert.equal(findSupportingKnowledgeDocs([prod], [archived]).length, 0);

  // Restoring brings it back
  const restored = await svc.restoreDocument(ingested.document.id);
  assert.equal(restored.isArchived, false);
  assert.equal(findSupportingKnowledgeDocs([prod], [restored]).length, 1);
});

test('Scenario J: Product docs vs category/general references are distinguished in retrieval and compliance', async () => {
  const prod = makeProduct({
    id: 'p_srv',
    sku: 'SRV-R740',
    name: 'Dell PowerEdge R740',
    category: 'Servers & Storage',
    specsSummary: 'Rack server 2U',
  });
  const svc = new KnowledgeService({ repository: new InMemoryKnowledgeRepository() });

  const generalDoc = await svc.ingestDocument({
    title: 'General Data Center Cooling Guide',
    category: 'General Reference',
    documentScope: 'general-reference',
    sourceFilename: 'cooling-guide.txt',
    mimeType: 'text/plain',
    textContent: 'General cooling guidelines for enterprise server rooms with redundant airflow.',
    uploadedByUid: ADMIN_AUTH.uid,
  });
  const categoryDoc = await svc.ingestDocument({
    title: 'Server Category Deployment Standard',
    category: 'Technical Standard',
    documentScope: 'product-category',
    applicableCategories: ['Servers & Storage'],
    sourceFilename: 'server-standard.txt',
    mimeType: 'text/plain',
    textContent: 'All Servers & Storage rack servers should support redundant dual power supplies.',
    uploadedByUid: ADMIN_AUTH.uid,
  });

  // Retrieval exposes associationStatus so Ask AMU never conflates general refs with product-specific docs
  const ctx = await svc.retrieve({ query: 'cooling guidelines server', authContext: ADMIN_AUTH });
  assert.ok(ctx.citations.length >= 1);
  assert.equal(ctx.citations[0].associationStatus, 'general-reference');

  const refs = findSupportingKnowledgeDocs([prod], [generalDoc.document, categoryDoc.document]);
  assert.equal(refs.length, 1);
  assert.equal(refs[0].matchScope, 'category-reference');

  const assessment = evaluateMultiProductCompliance({
    items: [{ productId: prod.id, quantity: 1 }],
    catalog: [prod],
    requirements: [
      {
        id: 'req_1',
        requirementCode: 'REQ-01',
        title: 'Redundant dual power supplies',
        specification: 'Rack server must support redundant dual power supplies',
        category: 'power',
        mandatory: true,
      },
    ],
    knowledgeDocs: [generalDoc.document, categoryDoc.document],
  });
  assert.ok(assessment.matrixRows.length >= 1);
  const ind = assessment.matrixRows[0].individualEvaluations[0];
  if (ind) {
    assert.match(ind.explanation, /category reference/i);
  }
});
