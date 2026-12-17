import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { DocumentValidationError } from '../src/rag/ingestion.ts';
import {
  FileBackedKnowledgeRepository,
  KnowledgeService,
} from '../src/rag/knowledgeService.ts';
import { FileBackedVectorIndex } from '../src/rag/vectorIndex.ts';
import { setServerKnowledgeServiceForTests } from '../src/rag/runtimeKnowledgeStore.ts';
import {
  findSupportingKnowledgeDocs,
  validateSolutionCompatibility,
} from '../src/engines/productIntelligence.ts';
import {
  resetServerAuthStateForTests,
  setServerAuthPersistenceForTests,
  type AuthRequest,
} from '../src/server/authMiddleware.ts';
import { InMemoryAuthPersistence } from '../src/server/authRepository.ts';
import { SyntheticDemoDomainDataSource } from '../src/server/domainDataSource.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type AuthContext,
  type KnowledgeCategory,
} from '../src/types/enterprise.ts';

process.env.AMU_SKIP_SERVER_LISTEN = '1';
const { registerSecuredApiRoutes } = await import('../server.ts');

const FIXTURE_DIR = path.join(process.cwd(), 'tests', 'fixtures', 'real-manufacturer-pdfs');
const RETRIEVED_DATE = '2026-12-17T12:15:00.000Z';

interface RealDocSpec {
  id: string;
  filename: string;
  title: string;
  category: KnowledgeCategory;
  manufacturer: string;
  model: string;
  productSku?: string;
  version?: string;
  sourceUrl: string;
  sourceUrlType?: 'direct-pdf' | 'manufacturer-page' | 'internal-upload';
  expectedPages: number;
}

const REAL_CORPUS: RealDocSpec[] = [
  {
    id: 'real_dell_r740',
    filename: 'dell-r740.pdf',
    title: 'Dell EMC PowerEdge R740 Spec Sheet',
    category: 'Product Datasheet',
    manufacturer: 'Dell',
    model: 'PowerEdge R740',
    version: 'September 2022',
    sourceUrl: 'https://i.dell.com/sites/csdocuments/Product_Docs/en/poweredge-r740-spec-sheet.pdf',
    expectedPages: 3,
  },
  {
    id: 'real_dell_r940',
    filename: 'dell-r940.pdf',
    title: 'Dell EMC PowerEdge R940 Spec Sheet',
    category: 'Product Datasheet',
    manufacturer: 'Dell',
    model: 'PowerEdge R940',
    version: '2019-02-14',
    sourceUrl: 'https://i.dell.com/sites/csdocuments/Product_Docs/en/poweredge-r940-spec-sheet.pdf',
    expectedPages: 2,
  },
  {
    id: 'real_dell_t150',
    filename: 'dell-t150.pdf',
    title: 'Dell EMC PowerEdge T150 Spec Sheet',
    category: 'Product Datasheet',
    manufacturer: 'Dell',
    model: 'PowerEdge T150',
    version: 'March 2022',
    sourceUrl: 'https://i.dell.com/sites/csdocuments/Product_Docs/en/poweredge-t150-spec-sheet.pdf',
    expectedPages: 3,
  },
  {
    id: 'real_hp_m507',
    filename: 'hp-m507-datasheet.pdf',
    title: 'HP LaserJet Enterprise M507 Series Data Sheet',
    category: 'Product Datasheet',
    manufacturer: 'HP',
    model: 'LaserJet Enterprise M507',
    productSku: '1PV87A',
    sourceUrl: 'https://h20195.www2.hp.com/v2/GetPDF.aspx/c06677048.pdf',
    sourceUrlType: 'direct-pdf',
    expectedPages: 6,
  },
  {
    id: 'real_lenovo_ds0201',
    filename: 'lenovo-ds0201.pdf',
    title: 'Lenovo ThinkSystem DS Series All-Flash Array Datasheet',
    category: 'Product Datasheet',
    manufacturer: 'Lenovo',
    model: 'ThinkSystem DS7200',
    version: 'DS0201 (2025-11-11)',
    sourceUrl: 'https://lenovopress.lenovo.com/ds0201.pdf',
    sourceUrlType: 'direct-pdf',
    expectedPages: 4,
  },
  {
    id: 'real_canon_ir2900',
    filename: 'canon-ir.pdf',
    title: 'Canon imageRUNNER 2900 Series Brochure',
    category: 'Product Catalogue',
    manufacturer: 'Canon',
    model: 'imageRUNNER 2900',
    version: '2023',
    sourceUrl: 'https://www.canon-europe.com/business/products/office-printers/multifunction/black-and-white/imagerunner-2900-series/',
    sourceUrlType: 'manufacturer-page',
    expectedPages: 2,
  },
];

function buildAuth(role: EnterpriseRole, branchId = 'branch_addis_hq'): AuthContext {
  const allowAllBranches =
    role === EnterpriseRole.SYSTEM_ADMIN || role === EnterpriseRole.EXECUTIVE;
  return {
    uid: `eval6a_${role.replace(/\s+/g, '_').toLowerCase()}`,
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

describe('Batch 6A: Real Manufacturer PDF Ingestion, Evaluation (28 Queries) & Security', () => {
  it('ingests all 6 genuine manufacturer PDFs via pdfjs-dist preserving metadata, sourceUrl, hashes, and ligature normalization', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amu-real-pdfs-'));
    try {
      const svc = new KnowledgeService({
        repository: new FileBackedKnowledgeRepository(tmpDir),
        vectorIndex: new FileBackedVectorIndex(tmpDir),
      });

      for (const spec of REAL_CORPUS) {
        const pdfPath = path.join(FIXTURE_DIR, spec.filename);
        const buf = fs.readFileSync(pdfPath);
        assert.equal(buf.subarray(0, 5).toString('ascii'), '%PDF-');

        const res = await svc.ingestDocument({
          id: spec.id,
          title: spec.title,
          category: spec.category,
          sourceFilename: spec.filename,
          sourceUrl: spec.sourceUrl,
          sourceUrlType: spec.sourceUrlType,
          mimeType: 'application/pdf',
          buffer: buf,
          manufacturer: spec.manufacturer,
          model: spec.model,
          productSku: spec.productSku,
          version: spec.version,
          retrievedAt: RETRIEVED_DATE,
          uploadedByUid: 'uid_admin',
        });

        assert.equal(res.status, 'indexed');
        assert.equal(res.document.pageCount, spec.expectedPages);
        assert.ok(res.chunksCreated >= spec.expectedPages);
        assert.equal(res.document.sourceUrl, spec.sourceUrl);
        assert.equal(res.document.retrievedAt, RETRIEVED_DATE);
        assert.match(res.document.contentHash ?? '', /^[a-f0-9]{64}$/);
      }

      // Check Unicode ligature normalization worked cleanly in HP M507 & Lenovo DS0201 chunks
      const hpChunks = await svc.repository.listChunks('real_hp_m507');
      const hpFull = hpChunks.map((c) => c.text).join('\n');
      assert.match(hpFull, /Redefine long-term expectations/i);
      assert.equal(hpFull.includes('\uFB01'), false);

      const lenovoChunks = await svc.repository.listChunks('real_lenovo_ds0201');
      const lenovoFull = lenovoChunks.map((c) => c.text).join('\n');
      assert.match(lenovoFull, /secure all-flash storage/i);
      assert.equal(lenovoFull.includes('\uFB02'), false);

      // Unsafe non-HTTP sourceUrl rejected cleanly
      await assert.rejects(
        () =>
          svc.ingestDocument({
            title: 'Unsafe URL Doc',
            category: 'Product Manual',
            sourceFilename: 'bad-url.txt',
            sourceUrl: 'javascript:alert(1)',
            mimeType: 'text/plain',
            textContent: 'valid body',
            uploadedByUid: 'uid_admin',
          }),
        DocumentValidationError,
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('evaluates 28 real technical questions against the 6 genuine manufacturer PDFs (Recall@3, Precision@3, MRR, Top-1 Page, Unanswerable)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amu-eval28-'));
    try {
      const svc = new KnowledgeService({
        repository: new FileBackedKnowledgeRepository(tmpDir),
        vectorIndex: new FileBackedVectorIndex(tmpDir),
      });

      for (const spec of REAL_CORPUS) {
        const buf = fs.readFileSync(path.join(FIXTURE_DIR, spec.filename));
        await svc.ingestDocument({
          id: spec.id,
          title: spec.title,
          category: spec.category,
          sourceFilename: spec.filename,
          sourceUrl: spec.sourceUrl,
          sourceUrlType: spec.sourceUrlType,
          mimeType: 'application/pdf',
          buffer: buf,
          manufacturer: spec.manufacturer,
          model: spec.model,
          productSku: spec.productSku,
          version: spec.version,
          retrievedAt: RETRIEVED_DATE,
          uploadedByUid: 'uid_admin',
        });
      }

      const evalQueries: Array<{
        id: string;
        topic: string;
        q: string;
        expectedDocId: string | null;
        expectedPage?: number;
        manufacturerFilter?: string;
      }> = [
        // Answerable (23 questions grounded in actual observed pages)
        { id: 'Q01', topic: 'Exact model & GPU/FPGA accelerators', q: 'PowerEdge R740 300W GPUs FPGAs VDI deployments', expectedDocId: 'real_dell_r740', expectedPage: 1 },
        { id: 'Q02', topic: 'R740 CPU cores & DDR4 Optane PMem', q: 'PowerEdge R740 28 cores 24 DDR4 DIMM slots Optane PMem 2933MT/s', expectedDocId: 'real_dell_r740', expectedPage: 2 },
        { id: 'Q03', topic: 'R740 Storage controllers & BOSS M.2', q: 'PERC H740P H750 BOSS HWRAID M.2 SSDs 240GB 480GB PowerEdge R740', expectedDocId: 'real_dell_r740', expectedPage: 2 },
        { id: 'Q04', topic: 'R740 Power supplies & 2U dimensions', q: 'PowerEdge R740 Titanium 750W Platinum 2400W 86.8mm Rack 2U weight 28.6kg', expectedDocId: 'real_dell_r740', expectedPage: 2 },
        { id: 'Q05', topic: 'R740 ProSupport warranty/services', q: 'ProSupport Plus SupportAssist ProDeploy Enterprise Suite PowerEdge', expectedDocId: 'real_dell_r740', expectedPage: 3 },
        { id: 'Q06', topic: 'R940 PCIe Gen 3 & 6TB memory', q: 'PowerEdge R940 6TB memory 13 PCIe Gen 3 slots 12 NVMe drives', expectedDocId: 'real_dell_r940', expectedPage: 1 },
        { id: 'Q07', topic: 'R940 4-socket CPU & 48 DIMMs', q: 'PowerEdge R940 48 DDR4 DIMM slots 48VDC 1100W 24 x 2.5 SAS/SATA', expectedDocId: 'real_dell_r940', expectedPage: 2 },
        { id: 'Q08', topic: 'T150 Tower server & Xeon E-2300', q: 'PowerEdge T150 entry-level tower server Xeon E-2300 PCIe Gen 4', expectedDocId: 'real_dell_t150', expectedPage: 1 },
        { id: 'Q09', topic: 'T150 UDIMM 128GB & 300W/400W PSU', q: 'PowerEdge T150 Four DDR4 DIMM 128 GB UDIMM 300W Bronze 400W Platinum 4U mini-tower', expectedDocId: 'real_dell_t150', expectedPage: 2 },
        { id: 'Q10', topic: 'T150 Drive bays & height/depth', q: 'PowerEdge T150 4 x 3.5-inch cabled 80 TB 360 mm 453.75 mm iDRAC9', expectedDocId: 'real_dell_t150', expectedPage: 2 },
        { id: 'Q11', topic: 'HP M507 EcoSmart & dynamic security', q: 'HP LaserJet Enterprise M507dn M507x EcoSmart black toner dynamic security chip', expectedDocId: 'real_hp_m507', expectedPage: 1 },
        { id: 'Q12', topic: 'HP M507 product numbers & print speed', q: '1PV87A 1PV88A 43 ppm 50 ppm HP LaserJet Enterprise M507dn M507x', expectedDocId: 'real_hp_m507', expectedPage: 2 },
        { id: 'Q13', topic: 'HP M507 toner compatibility (CF289X/Y)', q: 'CF289A CF289X CF289Y 10,000 pages 20,000 pages LaserJet Enterprise M507', expectedDocId: 'real_hp_m507', expectedPage: 3 },
        { id: 'Q14', topic: 'HP M507 NBD Care Pack warranty SKUs', q: 'UB6Z2E UB6Z3E UB6Z4E Next Business Day Defective Media Retention M507', expectedDocId: 'real_hp_m507', expectedPage: 3 },
        { id: 'Q15', topic: 'HP M507 Gigabit Ethernet, 802.3az & Wi-Fi', q: 'M507 1.2 GHz Gigabit Ethernet 802.3az EEE IPsec Wi-Fi direct Bluetooth AirPrint', expectedDocId: 'real_hp_m507', expectedPage: 4 },
        { id: 'Q16', topic: 'HP M507 media weight & tray capacity', q: 'M507 media weight Tray 1 60 to 200 g/m2 input capacity 2,300 sheets output 250', expectedDocId: 'real_hp_m507', expectedPage: 5 },
        { id: 'Q17', topic: 'Lenovo DS Series block storage & anti-ransomware', q: 'ThinkSystem DS Series all-flash block storage anti-ransomware Intelligent Monitoring', expectedDocId: 'real_lenovo_ds0201', expectedPage: 2 },
        { id: 'Q18', topic: 'Lenovo DS7200 raw capacity & 2U24 form factor', q: 'DS3200 DS5200 DS7200 11.0PB 2U24 120 SSDs DS240N', expectedDocId: 'real_lenovo_ds0201', expectedPage: 3 },
        { id: 'Q19', topic: 'Lenovo DS Series 100Gbps Ethernet & 64Gb FC', q: 'ThinkSystem DS Series 64Gb FC Target Ports 100Gbps Ethernet NVMe/TCP ONTAP 9.17.1', expectedDocId: 'real_lenovo_ds0201', expectedPage: 3 },
        { id: 'Q20', topic: 'Lenovo DS0201 warranty Morrisville address', q: 'ThinkSystem DS0201 Morrisville NC 27560 multipathing deduplication', expectedDocId: 'real_lenovo_ds0201', expectedPage: 4 },
        { id: 'Q21', topic: 'Canon imageRUNNER 2900 A3 mono MFP', q: 'Canon imageRUNNER 2900 series high quality A3 mono MFPs searchable PDF uniFLOW', expectedDocId: 'real_canon_ir2900', expectedPage: 2, manufacturerFilter: 'Canon' },
        { id: 'Q22', topic: 'Canon NIST SP800-193 security standard', q: 'imageRUNNER 2900 NIST SP800-193 Platform Firmware Resiliency Mopria anti-spill toner', expectedDocId: 'real_canon_ir2900', expectedPage: 2 },
        { id: 'Q23', topic: 'Manufacturer metadata filter Dell T150 vs R740', q: 'Dell 4U mini-tower 3200 MT/s E-2300', expectedDocId: 'real_dell_t150', expectedPage: 2, manufacturerFilter: 'Dell' },
        // Unanswerable out-of-corpus queries (5 questions -> MUST report insufficientEvidence=true)
        { id: 'Q24', topic: 'Unanswerable Cisco switch PoE+', q: 'Cisco Catalyst 1300-24P-4X 370W PoE+ SFP+ datasheet', expectedDocId: null },
        { id: 'Q25', topic: 'Unanswerable APC Smart-UPS runtime', q: 'APC Smart-UPS SRT2200RMXLI APCRBC141 battery recharge runtime watts', expectedDocId: null },
        { id: 'Q26', topic: 'Unanswerable FortiGate IPS throughput', q: 'Fortinet FortiGate 100F IPS firewall throughput datasheet', expectedDocId: null },
        { id: 'Q27', topic: 'Unanswerable Dell Latitude 5440 Thunderbolt', q: 'Dell Latitude 5440 Thunderbolt 4 battery laptop weight', expectedDocId: null },
        { id: 'Q28', topic: 'Unanswerable Synology RS1221+ NAS', q: 'Synology RackStation RS1221+ SHR RAID rebuild btrfs datasheet', expectedDocId: null },
      ];

      const auth = buildAuth(EnterpriseRole.SALES_REP);
      let answerableCount = 0;
      let recall3Hits = 0;
      let precisionSum = 0;
      let mrrSum = 0;
      let top1DocHits = 0;
      let top1PageHits = 0;
      let unanswerableCount = 0;
      let unanswerableCorrect = 0;
      const failedCases: Array<{ id: string; q: string; got: string[]; expected: string | null }> = [];

      for (const item of evalQueries) {
        const res = await svc.retrieve({
          query: item.q,
          authContext: auth,
          manufacturer: item.manufacturerFilter,
          topK: 3,
        });

        if (item.expectedDocId === null) {
          unanswerableCount++;
          if (res.insufficientEvidence) {
            unanswerableCorrect++;
          } else {
            failedCases.push({
              id: item.id,
              q: item.q,
              got: res.citations.map((c) => `${c.documentId}:p${c.pageNumber}(${c.score})`),
              expected: null,
            });
          }
          continue;
        }

        answerableCount++;
        const rankIdx = res.citations.findIndex((c) => c.documentId === item.expectedDocId);
        const relevantInTop3 = res.citations.filter((c) => c.documentId === item.expectedDocId).length;
        if (res.citations.length > 0) {
          precisionSum += relevantInTop3 / res.citations.length;
        }
        if (rankIdx >= 0) {
          recall3Hits++;
          mrrSum += 1 / (rankIdx + 1);
          if (rankIdx === 0) {
            top1DocHits++;
            if (item.expectedPage && res.citations[0].pageNumber === item.expectedPage) {
              top1PageHits++;
            }
          }
        } else {
          failedCases.push({
            id: item.id,
            q: item.q,
            got: res.citations.map((c) => `${c.documentId}:p${c.pageNumber}(${c.score})`),
            expected: `${item.expectedDocId}:p${item.expectedPage}`,
          });
        }
      }

      const metrics = {
        mode: 'lexical-only (live GEMINI_API_KEY unavailable)',
        totalQueries: evalQueries.length,
        answerableCount,
        unanswerableCount,
        recallAt3: Number((recall3Hits / answerableCount).toFixed(3)),
        precisionAt3: Number((precisionSum / answerableCount).toFixed(3)),
        mrr: Number((mrrSum / answerableCount).toFixed(3)),
        top1SourceAccuracy: Number((top1DocHits / answerableCount).toFixed(3)),
        top1PageAccuracy: Number((top1PageHits / answerableCount).toFixed(3)),
        unanswerableDetectionRate: Number((unanswerableCorrect / unanswerableCount).toFixed(3)),
        failedCases,
      };

      console.log('Batch 6A Real-Manufacturer PDF Evaluation (28 queries):', metrics);

      assert.ok(metrics.recallAt3 >= 0.85, `Expected Recall@3 >= 0.85, got ${metrics.recallAt3}`);
      assert.ok(metrics.mrr >= 0.80, `Expected MRR >= 0.80, got ${metrics.mrr}`);
      assert.equal(metrics.unanswerableDetectionRate, 1.0, `Expected Batch 6B entity guards to reject all unanswerable queries (including Q27), got ${metrics.unanswerableDetectionRate}`);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('connects real ingested HP M507 & Canon docs to Product Intelligence without altering deterministic compatibility rules', async () => {
    const ds = new SyntheticDemoDomainDataSource();
    const dataset = await ds.loadDomainDataset(buildAuth(EnterpriseRole.SALES_REP));
    const mfp5200 = dataset.products.find((p) => p.sku === 'MFP-5200-NET')!;
    const hpToner = dataset.products.find((p) => p.sku === 'TNR-528-HY')!; // CF289X
    const canonMfp = dataset.products.find((p) => p.sku === 'MFP-8500-PRO')!;

    const svc = new KnowledgeService();
    const hpBuf = fs.readFileSync(path.join(FIXTURE_DIR, 'hp-m507-datasheet.pdf'));
    const hpIngest = await svc.ingestDocument({
      id: 'real_hp_m507_pi',
      title: 'HP LaserJet Enterprise M507 Series Data Sheet',
      category: 'Product Datasheet',
      sourceFilename: 'hp-m507-datasheet.pdf',
      sourceUrl: 'https://www.hp.com/us-en/shop/pdp/hp-laserjet-enterprise-m507dn-printer',
      mimeType: 'application/pdf',
      buffer: hpBuf,
      manufacturer: 'HP',
      model: 'CF289X',
      productSku: 'TNR-528-HY',
      uploadedByUid: 'uid_admin',
    });

    const docs = await svc.repository.listDocuments();
    const hpRefs = findSupportingKnowledgeDocs([hpToner, mfp5200], docs);
    assert.ok(hpRefs.some((r) => r.doc.id === hpIngest.document.id));

    // Deterministic compatibility remains strictly authoritative even when docs exist
    const mismatched = validateSolutionCompatibility(
      [
        { productId: canonMfp.id, quantity: 1 },
        { productId: hpToner.id, quantity: 1 },
      ],
      dataset.products,
    );
    assert.equal(mismatched.overallStatus, 'Incompatible');
  });

  it('HTTP end-to-end real PDF upload preserves private files, enforces role/branch ACLs, reprocesses, and cleans up on delete', async () => {
    resetServerAuthStateForTests();
    setServerKnowledgeServiceForTests(null);
    setServerAuthPersistenceForTests(new InMemoryAuthPersistence());

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amu-6a-http-'));
    const svc = new KnowledgeService({
      repository: new FileBackedKnowledgeRepository(tmpDir),
      vectorIndex: new FileBackedVectorIndex(tmpDir),
    });

    let activeAuth = buildAuth(EnterpriseRole.SYSTEM_ADMIN, 'branch_addis_hq');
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
      const dellBuf = fs.readFileSync(path.join(FIXTURE_DIR, 'dell-t150.pdf'));
      const resUpload = await fetch(`http://127.0.0.1:${port}/api/knowledge/documents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Dell EMC PowerEdge T150 Spec Sheet',
          category: 'Product Datasheet',
          sourceFilename: 'dell-t150.pdf',
          sourceUrl: 'https://i.dell.com/sites/csdocuments/Product_Docs/en/poweredge-t150-spec-sheet.pdf',
          mimeType: 'application/pdf',
          fileBase64: dellBuf.toString('base64'),
          manufacturer: 'Dell',
          model: 'PowerEdge T150',
          version: 'March 2022',
          retrievedAt: RETRIEVED_DATE,
          allowedBranchIds: ['branch_adama'],
        }),
      });
      assert.equal(resUpload.status, 201);
      const uploadedJson = (await resUpload.json()) as {
        document: { id: string; pageCount: number; sourceUrl: string };
      };
      assert.equal(uploadedJson.document.pageCount, 3);
      assert.match(uploadedJson.document.sourceUrl, /^https:\/\/i\.dell\.com\//);

      // Addis HQ Sales Rep cannot list or search Adama-restricted Dell PDF
      activeAuth = buildAuth(EnterpriseRole.SALES_REP, 'branch_addis_hq');
      const addisSearch = await fetch(
        `http://127.0.0.1:${port}/api/knowledge/documents?q=PowerEdge+T150+400W+Platinum`,
      );
      const addisJson = (await addisSearch.json()) as {
        documents: unknown[];
        retrieval: { insufficientEvidence: boolean };
      };
      assert.equal(addisJson.documents.length, 0);
      assert.equal(addisJson.retrieval.insufficientEvidence, true);

      // Adama Sales Rep CAN search and get page 2 citation
      activeAuth = buildAuth(EnterpriseRole.SALES_REP, 'branch_adama');
      const adamaSearch = await fetch(
        `http://127.0.0.1:${port}/api/knowledge/documents?q=PowerEdge+T150+400W+Platinum+128+GB`,
      );
      const adamaJson = (await adamaSearch.json()) as {
        documents: Array<{ id: string }>;
        retrieval: {
          insufficientEvidence: boolean;
          citations: Array<{ pageNumber: number; sourceUrl?: string }>;
        };
      };
      assert.equal(adamaJson.documents.length, 1);
      assert.equal(adamaJson.retrieval.insufficientEvidence, false);
      assert.equal(adamaJson.retrieval.citations[0].pageNumber, 2);

      // Admin reprocess preserves sourceUrl and increments version
      activeAuth = buildAuth(EnterpriseRole.SYSTEM_ADMIN, 'branch_addis_hq');
      const repRes = await fetch(
        `http://127.0.0.1:${port}/api/knowledge/documents/${uploadedJson.document.id}/reprocess`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ version: 'March 2022-rev2' }),
        },
      );
      assert.equal(repRes.status, 200);
      const repJson = (await repRes.json()) as {
        document: { version: string; sourceUrl: string; pageCount: number };
      };
      assert.equal(repJson.document.version, 'March 2022-rev2');
      assert.equal(repJson.document.pageCount, 3);
      assert.match(repJson.document.sourceUrl, /^https:\/\/i\.dell\.com\//);

      // Admin delete cleans up documents, chunks, and raw source file
      const delRes = await fetch(
        `http://127.0.0.1:${port}/api/knowledge/documents/${uploadedJson.document.id}`,
        { method: 'DELETE' },
      );
      assert.equal(delRes.status, 200);
      assert.equal(fs.readdirSync(path.join(tmpDir, 'sources')).length, 0);
    } finally {
      server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
      resetServerAuthStateForTests();
      setServerKnowledgeServiceForTests(null);
    }
  });
});
