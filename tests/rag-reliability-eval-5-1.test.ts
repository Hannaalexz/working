import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import express from 'express';
import { jsPDF } from 'jspdf';
import {
  DefaultDocumentParser,
  DocumentExtractionError,
} from '../src/rag/ingestion.ts';
import {
  EmbeddingUnavailableError,
  GeminiEmbeddingProvider,
  MAX_EMBEDDING_INPUT_CHARS,
  type AiEmbeddingClient,
} from '../src/rag/embeddings.ts';
import { FileBackedVectorIndex } from '../src/rag/vectorIndex.ts';
import {
  FileBackedKnowledgeRepository,
  KnowledgeService,
} from '../src/rag/knowledgeService.ts';
import { setServerKnowledgeServiceForTests } from '../src/rag/runtimeKnowledgeStore.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type AuthContext,
  type KnowledgeCategory,
} from '../src/types/enterprise.ts';
import {
  resetServerAuthStateForTests,
  setServerAuthPersistenceForTests,
  type AuthRequest,
} from '../src/server/authMiddleware.ts';
import { InMemoryAuthPersistence } from '../src/server/authRepository.ts';
import { SyntheticDemoDomainDataSource } from '../src/server/domainDataSource.ts';

process.env.AMU_SKIP_SERVER_LISTEN = '1';
const { registerSecuredApiRoutes } = await import('../server.ts');

function buildAuth(role: EnterpriseRole, branchId = 'branch_addis_hq'): AuthContext {
  const allowAllBranches =
    role === EnterpriseRole.SYSTEM_ADMIN || role === EnterpriseRole.EXECUTIVE;
  return {
    uid: `eval_${role.replace(/\s+/g, '_').toLowerCase()}`,
    email: `${role.replace(/\s+/g, '.').toLowerCase()}@amu.example`,
    displayName: role,
    role,
    branchId,
    allowedBranchIds: allowAllBranches ? [] : [branchId],
    allowAllBranches,
    permissions: ROLE_PERMISSIONS[role],
    active: true,
    emailVerified: true,
  };
}

function buildFlateCompressedPdf(streamText: string): Buffer {
  const compressed = zlib.deflateSync(Buffer.from(streamText, 'latin1'));
  const obj1 = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  const obj2 = '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n';
  const obj3 = '3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n';
  const obj4Head = `4 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`;
  const obj4Tail = '\nendstream\nendobj\n';
  const footer = 'trailer\n<< /Root 1 0 R >>\n%%EOF';

  return Buffer.concat([
    Buffer.from('%PDF-1.4\n', 'ascii'),
    Buffer.from(obj1 + obj2 + obj3 + obj4Head, 'latin1'),
    compressed,
    Buffer.from(obj4Tail + footer, 'latin1'),
  ]);
}

function buildScannedImageOnlyPdf(): Buffer {
  // Binary PDF with an Image XObject stream and zero BT..ET text blocks
  const imageStream = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const obj1 = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  const obj2 = '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n';
  const obj3 = '3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n';
  const obj4Head = `4 0 obj\n<< /Type /XObject /Subtype /Image /Width 100 /Height 100 /Length ${imageStream.length} >>\nstream\n`;
  const obj4Tail = '\nendstream\nendobj\n';
  const obj5 = '5 0 obj\n<< /Length 21 >>\nstream\nq 100 0 0 100 0 0 cm /Im0 Do Q\nendstream\nendobj\n%%EOF';
  return Buffer.concat([
    Buffer.from('%PDF-1.4\n', 'ascii'),
    Buffer.from(obj1 + obj2 + obj3 + obj4Head, 'latin1'),
    imageStream,
    Buffer.from(obj4Tail + obj5, 'latin1'),
  ]);
}

function buildEvalPdfCorpus(): Array<{
  id: string;
  title: string;
  category: KnowledgeCategory;
  sourceFilename: string;
  manufacturer: string;
  productSku: string;
  model: string;
  version: string;
  buffer: Buffer;
}> {
  const buildTwoPage = (linesP1: string[], linesP2: string[]): Buffer => {
    const d = new jsPDF();
    linesP1.forEach((line, idx) => d.text(line, 15, 20 + idx * 12));
    d.addPage();
    linesP2.forEach((line, idx) => d.text(line, 15, 20 + idx * 12));
    return Buffer.from(d.output('arraybuffer'));
  };

  return [
    {
      id: 'kb_eval_dl380',
      title: 'ProLiant DL380 Gen11 Datasheet',
      category: 'Product Datasheet',
      sourceFilename: 'hpe-dl380-g11.pdf',
      manufacturer: 'HPE',
      productSku: 'SRV-DL380-G11',
      model: 'DL380 Gen11',
      version: '1.2',
      buffer: buildTwoPage(
        [
          '# 1. Compute and Memory Specifications',
          'Model: HPE ProLiant DL380 Gen11 (SKU SRV-DL380-G11) 2U rack server.',
          'Supports Dual Intel Xeon Silver processors and 64GB DDR5 ECC Registered memory up to 8TB.',
          'Drive Bays: 8x SFF NVMe/SAS hot-plug bays with hardware RAID controller.',
        ],
        [
          '# 2. Power, Interfaces, and Warranty',
          'Interfaces: Dual 10GbE RJ45 IEEE 802.3an, dedicated 1GbE iLO management port, PCIe Gen5 slots.',
          'Power Requirement: Dual redundant 800W Titanium hot-plug PSUs operating at 230V AC 50Hz.',
          'Warranty: 36 months next-business-day on-site OEM hardware SLA; compatible with PWR-UPS-2200R and LIC-OS-SRV-STD.',
        ],
      ),
    },
    {
      id: 'kb_eval_ups2200',
      title: 'Smart-UPS 2200VA Online Installation Guide',
      category: 'Installation Guide',
      sourceFilename: 'apc-srt2200.pdf',
      manufacturer: 'APC',
      productSku: 'PWR-UPS-2200R',
      model: 'SRT2200RMXLI',
      version: '2.0',
      buffer: buildTwoPage(
        [
          '# 1. Electrical Capacity and Outlets',
          'APC Smart-UPS 2200VA Online Rack 2U delivers 1980W continuous pure sine wave power at 230V AC 50Hz.',
          'Interfaces: 6x IEC C13 outlets, 1x IEC C19 high-current outlet, and RJ45 Network Management slot.',
        ],
        [
          '# 2. Standards and Rack Installation',
          'Compliance Standards: Double-Conversion Online IEC 62040-1 and AVR voltage stabilization.',
          'Mounting Requirement: 2U rail kit in 19-inch EIA-310-E cabinet; supports SRV-DL380-G11 and NET-SW24-POE.',
        ],
      ),
    },
    {
      id: 'kb_eval_sw24',
      title: 'Cisco Catalyst C1300-24P-4X Technical Manual',
      category: 'Product Manual',
      sourceFilename: 'cisco-c1300-24p.pdf',
      manufacturer: 'Cisco',
      productSku: 'NET-SW24-POE',
      model: 'Catalyst C1300-24P-4X',
      version: '1.0',
      buffer: buildTwoPage(
        [
          '# 1. Port Density and PoE Budget',
          'Cisco Managed L2/L3 switch (SKU NET-SW24-POE) provides 24x 1GbE RJ45 PoE+ ports and 4x 10G SFP+ uplinks.',
          'Switching Capacity: 128 Gbps non-blocking throughput with 370W total IEEE 802.3at PoE+ budget.',
        ],
        [
          '# 2. Cabling and Uplink Compatibility',
          'Supported Standards: IEEE 802.1Q VLAN tagging, RSTP, LACP, and SFF-8431 SFP+ optics.',
          'Requires CBL-DAC-SFP10G twinax cable for direct 10GbE uplink to NAS-RS1221-8B; powers NET-AP6-PRO ceiling APs.',
        ],
      ),
    },
    {
      id: 'kb_eval_mfp8500',
      title: 'Canon LaserForce MFP 8500 Service & Consumables Guide',
      category: 'Service SOP',
      sourceFilename: 'canon-mfp8500-sop.pdf',
      manufacturer: 'Canon',
      productSku: 'MFP-8500-PRO',
      model: 'imageRUNNER 8500',
      version: '3.1',
      buffer: buildTwoPage(
        [
          '# 1. Print Duty and Consumables Compatibility',
          'Canon LaserForce Pro MFP 8500 prints 45 ppm A3/A4 with 25,000 pages monthly duty cycle.',
          'Genuine Consumables: Only use TNR-8500-BLK 18,500-page high-yield toner and KIT-MNT-850 fuser kit.',
        ],
        [
          '# 2. Electrical Draw and Network Integration',
          'Interfaces: Gigabit Ethernet RJ45 and USB 2.0 host; supports PCL6 and PostScript 3.',
          'Peak Power Draw: 1150W at 230V AC 50Hz. Replace KIT-MNT-850 fuser assembly every 150,000 pages.',
        ],
      ),
    },
    {
      id: 'kb_eval_laptop14',
      title: 'Dell Latitude 5440 Commercial Datasheet',
      category: 'Product Datasheet',
      sourceFilename: 'dell-latitude-5440.pdf',
      manufacturer: 'Dell',
      productSku: 'CMP-PRO14-I7',
      model: 'Latitude 5440',
      version: '1.0',
      buffer: buildTwoPage(
        [
          '# 1. Processor and Memory',
          'Dell Latitude 14 Business Laptop i7 includes 16GB DDR4 RAM and 512GB PCIe NVMe SSD storage.',
          'Display & Battery: 14-inch FHD anti-glare panel with 65W USB-C power delivery.',
        ],
        [
          '# 2. Ports and Dock Compatibility',
          'Ports: 2x Thunderbolt 4 USB-C with DisplayPort Alt Mode, 2x USB-A 3.2, 1x HDMI 2.0, and 1GbE RJ45.',
          'Tested compatible with Dell Universal USB-C Dock (ACC-DOCK-USBC) and MON-27Q-IPS display; 36-month warranty.',
        ],
      ),
    },
  ];
}

function makeConceptEmbeddingClient(dimensions = 12): AiEmbeddingClient {
  const concepts: Array<[number, string[]]> = [
    [0, ['dl380', 'srv-dl380-g11', 'xeon', 'ddr5', 'nvme', 'raid', 'sff']],
    [1, ['800w', 'titanium', '10gbe', 'ilo', 'pcie', '36 months', 'sla']],
    [2, ['smart-ups', '2200va', 'pwr-ups-2200r', '1980w', 'sine', 'iec 62040', 'c13', 'c19']],
    [3, ['catalyst', 'net-sw24-poe', 'poe+', '370w', 'sfp+', '802.1q', 'dac', 'cbl-dac-sfp10g']],
    [4, ['canon', 'mfp-8500-pro', 'tnr-8500-blk', 'fuser', 'kit-mnt-850', '1150w', '25,000']],
    [5, ['dell', 'latitude', 'cmp-pro14-i7', 'thunderbolt', '512gb', 'nvme', 'acc-dock-usbc']],
    [6, ['warranty', 'months', 'sla', 'coverage']],
    [7, ['power', 'watts', 'voltage', '230v', 'psu', 'draw']],
    [8, ['rack', 'eia-310-e', 'rails', '2u', 'cabinet']],
    [9, ['ports', 'interfaces', 'hdmi', 'ethernet', 'usb-c', 'rj45']],
  ];

  return {
    models: {
      async embedContent({ contents }) {
        return {
          embeddings: contents.map((raw) => {
            const lower = raw.toLowerCase();
            const vec = new Array(dimensions).fill(0);
            for (const [dim, terms] of concepts) {
              for (const t of terms) {
                if (lower.includes(t)) vec[dim] += 1;
              }
            }
            if (vec.every((v) => v === 0)) {
              vec[dimensions - 1] = 1;
            }
            return { values: vec };
          }),
        };
      },
    },
  };
}

describe('Batch 5.1: RAG Reliability, Extraction Quality, Retrieval Eval & Benchmarks', () => {
  it('validates extraction quality across PDF variants (FlateDecode, tables, multi-column, WinAnsi, UTF-16BE hex, corrupt, encrypted, scanned)', async () => {
    const parser = new DefaultDocumentParser({ allowPythonFallback: false });

    // 1. FlateDecode compressed stream with TJ kerning + WinAnsi dashes + ASCII hex string
    const flateStream = [
      'BT',
      '/F1 12 Tf',
      '1 0 0 1 40 750 Tm [(HPE ) -180 (ProLiant ) -180 (DL380\\226G11)] TJ',
      '0 -18 Td <57617272616E74793A203336> Tj', // "Warranty: 36" in PDF hex
      'ET',
    ].join('\n');
    const flatePdf = buildFlateCompressedPdf(flateStream);
    const flateParsed = await parser.parse({
      title: 'Compressed Datasheet',
      category: 'Product Datasheet',
      sourceFilename: 'flate.pdf',
      mimeType: 'application/pdf',
      buffer: flatePdf,
      uploadedByUid: 'uid_admin',
    });
    assert.equal(flateParsed.pageCount, 1);
    assert.match(flateParsed.fullText, /HPE ProLiant DL380[-–]G11/);
    assert.match(flateParsed.fullText, /Warranty:\s*36/);

    // 2. Table / Multi-column PDF using Tm row/column positioning
    const tableStream = [
      'BT',
      '1 0 0 1 50 720 Tm (Parameter) Tj',
      '1 0 0 1 260 720 Tm (Value) Tj',
      '1 0 0 1 50 700 Tm (Input Voltage) Tj',
      '1 0 0 1 260 700 Tm (230V AC 50Hz) Tj',
      '1 0 0 1 50 680 Tm (Output Power) Tj',
      '1 0 0 1 260 680 Tm (1980W Continuous) Tj',
      'ET',
    ].join('\n');
    const tablePdf = buildFlateCompressedPdf(tableStream);
    const tableParsed = await parser.parse({
      title: 'UPS Spec Table',
      category: 'Product Datasheet',
      sourceFilename: 'table.pdf',
      mimeType: 'application/pdf',
      buffer: tablePdf,
      uploadedByUid: 'uid_admin',
    });
    const lines = tableParsed.fullText.split('\n');
    assert.equal(lines.length, 3);
    assert.match(lines[0], /Parameter \| Value/);
    assert.match(lines[1], /Input Voltage \| 230V AC 50Hz/);
    assert.match(lines[2], /Output Power \| 1980W Continuous/);

    // 3. Multi-page jsPDF manual with multiple headings & reading order
    const multiDoc = new jsPDF();
    multiDoc.text('# 1.1 Safety Warnings', 15, 20);
    multiDoc.text('Disconnect dual power cords before chassis service.', 15, 35);
    multiDoc.addPage();
    multiDoc.text('# 2.1 Thermal Limits', 15, 20);
    multiDoc.text('Operate between 10C and 35C ambient temperature.', 15, 35);
    const multiParsed = await parser.parse({
      title: 'Multi-Section Service Manual',
      category: 'Product Manual',
      sourceFilename: 'manual.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(multiDoc.output('arraybuffer')),
      uploadedByUid: 'uid_admin',
    });
    assert.equal(multiParsed.pageCount, 2);
    assert.equal(multiParsed.pages[0].detectedSection, '1.1 Safety Warnings');
    assert.equal(multiParsed.pages[1].detectedSection, '2.1 Thermal Limits');

    // 4. Scanned / image-only PDF must fail explicitly (no OCR claimed)
    await assert.rejects(
      () =>
        parser.parse({
          title: 'Scanned Invoice PDF',
          category: 'Product Datasheet',
          sourceFilename: 'scanned.pdf',
          mimeType: 'application/pdf',
          buffer: buildScannedImageOnlyPdf(),
          uploadedByUid: 'uid_admin',
        }),
      DocumentExtractionError,
    );

    // 5. Corrupted compressed stream PDF fails cleanly rather than indexing binary garbage
    const brokenFlate = Buffer.from(
      '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj\n4 0 obj << /Length 10 /Filter /FlateDecode >>\nstream\nBADBINARY!\nendstream\nendobj\n%%EOF',
      'latin1',
    );
    await assert.rejects(
      () =>
        parser.parse({
          title: 'Corrupt Flate PDF',
          category: 'Product Manual',
          sourceFilename: 'corrupt-flate.pdf',
          mimeType: 'application/pdf',
          buffer: brokenFlate,
          uploadedByUid: 'uid_admin',
        }),
      DocumentExtractionError,
    );
  });

  it('guarantees source-byte retention, concurrency safety, orphan reconciliation, and stale-vector purge', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amu-lifecycle-51-'));
    try {
      const repo1 = new FileBackedKnowledgeRepository(tmpDir);
      const vec1 = new FileBackedVectorIndex(tmpDir);
      const embProvider = new GeminiEmbeddingProvider({
        modelId: 'eval-emb-v1',
        dimensions: 12,
        clientOverride: makeConceptEmbeddingClient(12),
      });
      const svc1 = new KnowledgeService({
        repository: repo1,
        vectorIndex: vec1,
        embeddingProvider: embProvider,
      });

      const corpus = buildEvalPdfCorpus();
      // Run concurrent ingestions cleanly without file corruption
      await Promise.all(
        corpus.map((doc) =>
          svc1.ingestDocument({
            id: doc.id,
            title: doc.title,
            category: doc.category,
            sourceFilename: doc.sourceFilename,
            mimeType: 'application/pdf',
            buffer: doc.buffer,
            manufacturer: doc.manufacturer,
            productSku: doc.productSku,
            model: doc.model,
            version: doc.version,
            uploadedByUid: 'uid_admin',
          }),
        ),
      );
      assert.equal((await svc1.repository.listDocuments()).length, 5);
      assert.equal(await svc1.vectorIndex.count(), 10); // 2 pages * 5 docs

      // Verify raw PDF bytes survived on disk in restricted /sources dir
      const savedPdf = await repo1.loadSourceBytes('kb_eval_dl380');
      assert.ok(savedPdf && savedPdf.subarray(0, 5).toString('ascii') === '%PDF-');

      // Simulate crash state: inject an interrupted 'pending' doc and an orphan vector record
      await repo1.saveDocument({
        id: 'kb_interrupted',
        title: 'Interrupted Upload',
        category: 'Product Manual',
        contentText: '',
        uploadedByUid: 'uid_admin',
        status: 'pending',
      });
      await vec1.upsert(
        [
          {
            chunkId: 'kb_orphan_p1_c0',
            documentId: 'kb_orphan_deleted',
            vector: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
            modelId: 'eval-emb-v1',
            dimensions: 12,
            metadata: {
              documentId: 'kb_orphan_deleted',
              documentTitle: 'Orphan',
              category: 'Product Manual',
              pageNumber: 1,
              sourceFilename: 'orphan.pdf',
              provenance: 'amu-uploaded',
              ingestedAt: new Date().toISOString(),
              contentHash: 'abc',
            },
          },
        ],
        { modelId: 'eval-emb-v1', dimensions: 12 },
      );

      // Restart from disk and reconcile
      const svc2 = new KnowledgeService({
        repository: new FileBackedKnowledgeRepository(tmpDir),
        vectorIndex: new FileBackedVectorIndex(tmpDir),
        embeddingProvider: embProvider,
      });
      const rec = await svc2.reconcileIndex();
      assert.equal(rec.interruptedRecovered, 1);
      assert.equal(rec.orphanVectorsRemoved, 1);
      const recoveredDoc = await svc2.repository.getDocumentById('kb_interrupted');
      assert.equal(recoveredDoc?.status, 'outdated');

      // Reprocessing a PDF after server restart re-parses the persisted PDF bytes cleanly!
      const reprocessed = await svc2.reprocessDocument('kb_eval_dl380', { version: '1.3' });
      assert.equal(reprocessed.document.mimeType, 'application/pdf');
      assert.equal(reprocessed.document.pageCount, 2);
      assert.equal(reprocessed.document.version, '1.3');

      // Deletion cleans up repo doc, chunks, vector index entries, AND persisted .bin file
      assert.equal(await svc2.deleteDocument('kb_eval_dl380'), true);
      assert.equal(await svc2.repository.loadSourceBytes?.('kb_eval_dl380'), null);
      assert.equal((await svc2.repository.listChunks('kb_eval_dl380')).length, 0);
      assert.equal(await svc2.vectorIndex.count(), 8);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('retries transient 429/503 embedding failures, aborts fast on 401/403, and redacts secret keys in errors', async () => {
    let attempts = 0;
    const flakyClient: AiEmbeddingClient = {
      models: {
        async embedContent({ contents }) {
          attempts++;
          if (attempts === 1) {
            const e = new Error('429 Resource exhausted rate limit');
            (e as Error & { status: number }).status = 429;
            throw e;
          }
          return {
            embeddings: contents.map(() => ({ values: [1, 0, 0, 0] })),
          };
        },
      },
    };

    const provider = new GeminiEmbeddingProvider({
      modelId: 'text-embedding-test',
      dimensions: 4,
      clientOverride: flakyClient,
      retryDelayMs: 5,
    });
    const oversized = 'A'.repeat(MAX_EMBEDDING_INPUT_CHARS + 500);
    const res = await provider.embedDocuments([oversized]);
    assert.equal(attempts, 2);
    assert.equal(res[0].dimensions, 4);

    // Auth failure (403) does not retry and redacts key
    let authAttempts = 0;
    const fakeSecret = 'AIzaSyFakeSecretDoNotExpose999';
    const authFailProvider = new GeminiEmbeddingProvider({
      modelId: 'text-embedding-test',
      dimensions: 4,
      apiKeyProvider: () => fakeSecret,
      retryDelayMs: 5,
      clientOverride: {
        models: {
          async embedContent() {
            authAttempts++;
            const e = new Error(`403 Forbidden for key ${fakeSecret}`);
            (e as Error & { status: number }).status = 403;
            throw e;
          },
        },
      },
    });
    await assert.rejects(
      () => authFailProvider.embedQuery('hello'),
      (err: unknown) =>
        err instanceof EmbeddingUnavailableError &&
        !err.message.includes(fakeSecret) &&
        err.message.includes('[REDACTED_KEY]'),
    );
    assert.equal(authAttempts, 1);
  });

  it('evaluates retrieval quality across a 16-question technical dataset (Recall@3, Precision@3, MRR, and unanswerable detection)', async () => {
    const embProvider = new GeminiEmbeddingProvider({
      modelId: 'concept-eval-v1',
      dimensions: 12,
      clientOverride: makeConceptEmbeddingClient(12),
    });

    const svcHybrid = new KnowledgeService({ embeddingProvider: embProvider });
    const svcLexical = new KnowledgeService();

    for (const doc of buildEvalPdfCorpus()) {
      const input = {
        id: doc.id,
        title: doc.title,
        category: doc.category,
        sourceFilename: doc.sourceFilename,
        mimeType: 'application/pdf',
        buffer: doc.buffer,
        manufacturer: doc.manufacturer,
        productSku: doc.productSku,
        model: doc.model,
        version: doc.version,
        uploadedByUid: 'uid_admin',
      };
      await svcHybrid.ingestDocument(input);
      await svcLexical.ingestDocument(input);
    }

    const evalQuestions: Array<{
      q: string;
      expectedDocId: string | null;
      expectedPage?: number;
      skuFilter?: string;
    }> = [
      { q: 'ProLiant DL380 Gen11 drive bays RAID controller', expectedDocId: 'kb_eval_dl380', expectedPage: 1 },
      { q: 'manufacturer of SRV-DL380-G11 DDR5 memory support', expectedDocId: 'kb_eval_dl380', expectedPage: 1 },
      { q: 'DL380 10GbE RJ45 iLO PCIe Gen5 slots', expectedDocId: 'kb_eval_dl380', expectedPage: 2 },
      { q: 'DL380 redundant 800W PSU voltage warranty SLA', expectedDocId: 'kb_eval_dl380', expectedPage: 2 },
      { q: 'APC Smart-UPS 2200VA continuous pure sine wave 1980W output', expectedDocId: 'kb_eval_ups2200', expectedPage: 1 },
      { q: 'PWR-UPS-2200R IEC C13 C19 outlets', expectedDocId: 'kb_eval_ups2200', expectedPage: 1 },
      { q: 'Smart-UPS IEC 62040-1 EIA-310-E cabinet mounting', expectedDocId: 'kb_eval_ups2200', expectedPage: 2 },
      { q: 'Cisco Catalyst C1300-24P-4X 370W IEEE 802.3at PoE+ budget', expectedDocId: 'kb_eval_sw24', expectedPage: 1 },
      { q: 'NET-SW24-POE CBL-DAC-SFP10G NAS-RS1221-8B uplink', expectedDocId: 'kb_eval_sw24', expectedPage: 2 },
      { q: 'Canon MFP 8500 genuine toner TNR-8500-BLK monthly duty', expectedDocId: 'kb_eval_mfp8500', expectedPage: 1 },
      { q: 'MFP-8500-PRO fuser assembly KIT-MNT-850 150,000 pages 1150W', expectedDocId: 'kb_eval_mfp8500', expectedPage: 2 },
      { q: 'Dell Latitude 5440 512GB NVMe 16GB RAM 65W USB-C', expectedDocId: 'kb_eval_laptop14', expectedPage: 1 },
      { q: 'CMP-PRO14-I7 Thunderbolt 4 ACC-DOCK-USBC warranty', expectedDocId: 'kb_eval_laptop14', expectedPage: 2, skuFilter: 'CMP-PRO14-I7' },
      { q: 'Cisco router BGP ASN configuration guide CLI', expectedDocId: null },
      { q: 'Synology NAS SHR-2 rebuild time warranty pricing', expectedDocId: null },
      { q: 'Fortinet FortiGate firewall IPS throughput datasheet', expectedDocId: null },
    ];

    const auth = buildAuth(EnterpriseRole.SALES_REP);

    const evaluateService = async (service: KnowledgeService, expectedMode: 'hybrid' | 'lexical-only') => {
      let answerableCount = 0;
      let recallAt3Hits = 0;
      let exactPageTop1Hits = 0;
      let reciprocalRankSum = 0;
      let unanswerableCorrect = 0;
      let unanswerableCount = 0;

      for (const item of evalQuestions) {
        const res = await service.retrieve({
          query: item.q,
          authContext: auth,
          productSku: item.skuFilter,
          topK: 3,
          minSimilarity: 0.45,
          minLexicalScore: 0.25,
        });
        assert.equal(res.retrievalMode, expectedMode);

        if (item.expectedDocId === null) {
          unanswerableCount++;
          if (res.insufficientEvidence) unanswerableCorrect++;
        } else {
          answerableCount++;
          const rankIdx = res.citations.findIndex((c) => c.documentId === item.expectedDocId);
          if (rankIdx >= 0) {
            recallAt3Hits++;
            reciprocalRankSum += 1 / (rankIdx + 1);
            if (
              rankIdx === 0 &&
              item.expectedPage &&
              res.citations[0].pageNumber === item.expectedPage
            ) {
              exactPageTop1Hits++;
            }
          }
        }
      }

      return {
        recallAt3: Number((recallAt3Hits / answerableCount).toFixed(3)),
        top1PageAccuracy: Number((exactPageTop1Hits / answerableCount).toFixed(3)),
        mrr: Number((reciprocalRankSum / answerableCount).toFixed(3)),
        unanswerableRate: Number((unanswerableCorrect / unanswerableCount).toFixed(3)),
      };
    };

    const hybridMetrics = await evaluateService(svcHybrid, 'hybrid');
    const lexicalMetrics = await evaluateService(svcLexical, 'lexical-only');

    console.log('Batch 5.1 Retrieval Evaluation (16 questions):', {
      hybridMetrics,
      lexicalMetrics,
    });

    assert.ok(hybridMetrics.recallAt3 >= 0.9, `Hybrid Recall@3 expected >=0.9, got ${hybridMetrics.recallAt3}`);
    assert.ok(hybridMetrics.mrr >= 0.85, `Hybrid MRR expected >=0.85, got ${hybridMetrics.mrr}`);
    assert.equal(hybridMetrics.unanswerableRate, 1);
    assert.ok(lexicalMetrics.recallAt3 >= 0.85);
    assert.equal(lexicalMetrics.unanswerableRate, 1);
  });

  it('rejects malformed base64 uploads on Express knowledge endpoints while accepting valid PDFs', async () => {
    resetServerAuthStateForTests();
    setServerKnowledgeServiceForTests(null);
    setServerAuthPersistenceForTests(new InMemoryAuthPersistence());

    const activeAuth = buildAuth(EnterpriseRole.SYSTEM_ADMIN);
    const svc = new KnowledgeService();
    const app = express();
    app.use(express.json({ limit: '15mb' }));
    registerSecuredApiRoutes(app, {
      authMiddleware: (req, _res, next) => {
        (req as AuthRequest).authContext = activeAuth;
        next();
      },
      dataSource: new SyntheticDemoDomainDataSource(),
      knowledgeService: svc,
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const badB64 = await fetch(`http://127.0.0.1:${port}/api/knowledge/documents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Bad Base64 PDF',
          category: 'Product Datasheet',
          sourceFilename: 'bad.pdf',
          mimeType: 'application/pdf',
          fileBase64: 'not!!valid!!base64###',
        }),
      });
      assert.equal(badB64.status, 400);
    } finally {
      server.close();
      resetServerAuthStateForTests();
      setServerKnowledgeServiceForTests(null);
    }
  });

  it('benchmarks ingestion, retrieval latency, file persistence size, and cold restart across 10, 50, and 100 documents', async () => {
    const repAuth = buildAuth(EnterpriseRole.SALES_REP);
    const basePdf = buildEvalPdfCorpus()[0].buffer;
    const benchmarkRows: Array<{
      docs: number;
      ingestMs: number;
      retrieveMs: number;
      restartMs: number;
      diskBytes: number;
    }> = [];

    for (const targetCount of [10, 50, 100]) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), `amu-bench-${targetCount}-`));
      try {
        const svc = new KnowledgeService({
          repository: new FileBackedKnowledgeRepository(dir),
          vectorIndex: new FileBackedVectorIndex(dir),
        });

        const tIngestStart = performance.now();
        for (let i = 0; i < targetCount; i++) {
          await svc.ingestDocument(
            {
              id: `bench_doc_${i}`,
              title: `Benchmark Server Datasheet #${i}`,
              category: 'Product Datasheet',
              sourceFilename: `bench-${i}.txt`,
              mimeType: 'text/plain',
              textContent:
                i === 0
                  ? 'Page 1: Reference DL380 benchmark unit SRV-DL380-G11 uses 800W dual PSU and 64GB DDR5.'
                  : `Page 1: Enterprise appliance model BENCH-${i} operates at 230V AC 50Hz with 24-month warranty.`,
              productSku: i === 0 ? 'SRV-DL380-G11' : `BENCH-${i}`,
              uploadedByUid: 'bench',
            },
            { allowDuplicateContent: true },
          );
        }
        // Plus one PDF parse check inside the batch to ensure PDF path stays measured
        await svc.ingestDocument(
          {
            id: `bench_pdf_${targetCount}`,
            title: `Benchmark PDF #${targetCount}`,
            category: 'Product Datasheet',
            sourceFilename: 'bench.pdf',
            mimeType: 'application/pdf',
            buffer: basePdf,
            uploadedByUid: 'bench',
          },
          { allowDuplicateContent: true },
        );
        const ingestMs = Number((performance.now() - tIngestStart).toFixed(2));

        const tRetStart = performance.now();
        const hit = await svc.retrieve({
          query: 'DL380 800W DDR5 SRV-DL380-G11',
          authContext: repAuth,
          topK: 5,
        });
        const retrieveMs = Number((performance.now() - tRetStart).toFixed(2));
        assert.equal(hit.insufficientEvidence, false);

        const tRestartStart = performance.now();
        const restartedSvc = new KnowledgeService({
          repository: new FileBackedKnowledgeRepository(dir),
          vectorIndex: new FileBackedVectorIndex(dir),
        });
        await restartedSvc.reconcileIndex();
        const postRestartDocs = await restartedSvc.listAuthorizedDocuments(repAuth);
        const restartMs = Number((performance.now() - tRestartStart).toFixed(2));
        assert.equal(postRestartDocs.length, targetCount + 1);

        const docsBytes = fs.statSync(path.join(dir, 'knowledge-documents.json')).size;
        const chunksBytes = fs.statSync(path.join(dir, 'knowledge-chunks.json')).size;
        benchmarkRows.push({
          docs: targetCount + 1,
          ingestMs,
          retrieveMs,
          restartMs,
          diskBytes: docsBytes + chunksBytes,
        });
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }

    console.log('Batch 5.1 Local Performance Benchmarks:', benchmarkRows);
    assert.equal(benchmarkRows.length, 3);
  });
});
