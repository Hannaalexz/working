import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import express, { type RequestHandler } from 'express';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type Asset,
  type AuthContext,
  type Branch,
  type Customer,
  type DiscoveredOpportunityRecord,
  type InventoryItem,
  type Product,
} from '../src/types/enterprise.ts';
import type { DomainDataSource, DomainDataset } from '../src/server/domainDataSource.ts';
import {
  computeDualWarrantyDates,
  deduplicateOpportunities,
  validateAndPlanStockImportRows,
} from '../src/server/inventoryLogic.ts';
import {
  readBatches,
  readDemoInvoices,
  readMovements,
  readSerials,
  registerCatalog,
  withLocalCatalog,
} from '../src/server/localCatalog.ts';
import { checkPublicOpportunitySources } from '../src/server/opportunityDiscovery.ts';
import { classifyBusinessIntent } from '../src/server/aiGateway.ts';
import { buildInstalledBaseIntelligence } from '../src/engines/pricingAndAssets.ts';

function makeAdminCtx(): AuthContext {
  return {
    uid: 'test_admin_1',
    email: 'admin@amu-test.local',
    emailVerified: true,
    displayName: 'Test Admin',
    role: EnterpriseRole.SYSTEM_ADMIN,
    branchId: 'dept_ict',
    allowedBranchIds: ['dept_ict', 'dept_hardware', 'dept_software'],
    allowAllBranches: true,
    active: true,
    permissions: ROLE_PERMISSIONS[EnterpriseRole.SYSTEM_ADMIN],
  };
}

const TEST_BRANCHES: Branch[] = [
  { id: 'dept_ict', name: 'Addis HQ', city: 'Addis Ababa', warehouseCode: 'ADD', managerName: 'Addis Manager' },
  { id: 'dept_hardware', name: 'Adama Branch', city: 'Adama', warehouseCode: 'ADA', managerName: 'Adama Manager' },
  { id: 'dept_software', name: 'Hawassa Branch', city: 'Hawassa', warehouseCode: 'HAW', managerName: 'Hawassa Manager' },
];

const TEST_CUSTOMERS: Customer[] = [
  {
    id: 'cust_1',
    name: 'Ethiopian Test Corp',
    segment: 'Corporate Enterprise',
    city: 'Addis Ababa',
    branchId: 'dept_ict',
    contactName: 'Abebe Bekele',
    contactEmail: 'abebe@testcorp.et',
    contactPhone: '+251111000111',
    consentEmail: true,
    consentSms: false,
    consentWhatsapp: false,
    lifetimeValue: 500000,
    purchaseFrequencyDays: 90,
    lastPurchaseDate: '2026-01-10',
    retentionTier: 'High-Value',
  },
];

function createTestHarness() {
  const dir = mkdtempSync(join(tmpdir(), 'amu-inv-test-'));
  const prevDir = process.env.AMU_WORKSPACE_DIR;
  process.env.AMU_WORKSPACE_DIR = dir;

  const baseDataset: DomainDataset = {
    provenance: {
      source: 'synthetic-demo',
      mode: 'synthetic-demo',
      isSynthetic: true,
      authoritativeForBusinessOps: false,
      label: 'Test Synthetic Source',
      note: 'Isolated test dataset',
    },
    branches: TEST_BRANCHES,
    products: [],
    inventory: [],
    purchaseOrders: [],
    customers: TEST_CUSTOMERS,
    quotations: [],
    salesOrders: [],
    replenishmentOpportunities: [],
    assets: [],
    serviceRecords: [],
    knowledgeDocs: [],
    integrations: [],
  };

  const baseSource: DomainDataSource = {
    sourceId: 'test-synthetic',
    provenance: baseDataset.provenance,
    async loadDomainDataset() {
      return structuredClone(baseDataset);
    },
  };

  const source = withLocalCatalog(baseSource);
  const ctx = makeAdminCtx();

  const app = express();
  app.use(express.json());
  const fakeAuth: RequestHandler = (req, _res, next) => {
    (req as express.Request & { authContext?: AuthContext }).authContext = ctx;
    next();
  };
  registerCatalog(app, fakeAuth, () => source);

  return {
    source,
    ctx,
    app,
    async start() {
      const server = app.listen(0, '127.0.0.1');
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const port = (server.address() as AddressInfo).port;
      const baseUrl = `http://127.0.0.1:${port}`;
      const json = async (method: string, path: string, body?: unknown) => {
        const res = await fetch(`${baseUrl}${path}`, {
          method,
          headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        const data = await res.json();
        return { status: res.status, data };
      };
      return {
        json,
        async close() {
          await new Promise<void>((resolve, reject) =>
            server.close((err) => (err ? reject(err) : resolve())),
          );
          if (prevDir === undefined) delete process.env.AMU_WORKSPACE_DIR;
          else process.env.AMU_WORKSPACE_DIR = prevDir;
          rmSync(dir, { recursive: true, force: true });
        },
      };
    },
  };
}

test('End-to-end catalogue, stock import, serials, branch isolation, dual warranty & demo invoice rules', async () => {
  const harness = createTestHarness();
  const srv = await harness.start();

  try {
    // 1. Product CSV import MUST NOT create or modify inventory quantities
    const prodImport = await srv.json('POST', '/api/catalog/products/import', {
      branchId: 'dept_ict',
      mode: 'skip-duplicates',
      rows: [
        {
          sku: 'PC-DESK-001',
          name: 'Business Desktop PC',
          brand: 'Dell',
          model: 'OptiPlex 7010',
          category: 'Computers & Laptops',
          sellingPrice: 85000,
          costPrice: 65000,
          manufacturerWarrantyMonths: 36,
          companyWarrantyMonths: 12,
          isSerialized: true,
          quantity: 99, // Must be IGNORED by product catalogue import
        },
        {
          sku: 'TON-BULK-001',
          name: 'Black Laser Toner Bulk',
          brand: 'HP',
          model: 'W1470A',
          category: 'Toner Cartridge',
          sellingPrice: 9500,
          manufacturerWarrantyMonths: 12,
          companyWarrantyMonths: 6,
          isSerialized: false,
        },
      ],
    });
    assert.equal(prodImport.status, 200);
    assert.equal(prodImport.data.importedCount, 2);
    assert.equal(prodImport.data.inventoryChanged, false);

    let dataset = await harness.source.loadDomainDataset(harness.ctx);
    assert.equal(dataset.products.length, 2, 'Catalogue products should exist even with zero stock');
    assert.equal(dataset.inventory.length, 0, 'Product CSV import must NOT create stock rows');

    // 2. Stock import MUST reject unknown SKU (never creates duplicate catalogue products)
    const unknownSkuVal = await srv.json('POST', '/api/catalog/inventory/import/validate', {
      mode: 'receipt',
      branchId: 'dept_ict',
      rows: [{ sku: 'UNKNOWN-SKU-999', branch: 'Addis HQ', quantity: 5 }],
    });
    assert.equal(unknownSkuVal.status, 200);
    assert.equal(unknownSkuVal.data.invalidRows.length, 1);
    assert.match(unknownSkuVal.data.invalidRows[0].errors[0], /Unknown SKU/i);

    const unknownSkuApply = await srv.json('POST', '/api/catalog/inventory/import/apply', {
      mode: 'receipt',
      branchId: 'dept_ict',
      rows: [{ sku: 'UNKNOWN-SKU-999', branch: 'Addis HQ', quantity: 5 }],
    });
    assert.equal(unknownSkuApply.status, 400);
    dataset = await harness.source.loadDomainDataset(harness.ctx);
    assert.equal(dataset.products.length, 2, 'Stock import must never create duplicate products');

    // 3. Stock receipt adds quantities & records serial units + original manufacturer warranty start
    const receiptApply = await srv.json('POST', '/api/catalog/inventory/import/apply', {
      mode: 'receipt',
      branchId: 'dept_ict',
      sourceFilename: 'grn_addis.csv',
      referenceCode: 'GRN-2026-001',
      rows: [
        {
          sku: 'PC-DESK-001',
          branch: 'Addis HQ',
          warehouseLocation: 'Rack A1',
          quantity: 2,
          serialNumber: 'SN-DELL-1001, SN-DELL-1002',
          manufacturerWarrantyStart: '2025-11-01',
          transactionDate: '2026-01-15',
          notes: 'Verified supplier receipt',
        },
        {
          sku: 'TON-BULK-001',
          branch: 'Addis HQ',
          quantity: 10,
          transactionDate: '2026-01-15',
        },
        {
          sku: 'TON-BULK-001',
          branch: 'Adama',
          quantity: 5,
          transactionDate: '2026-01-15',
        },
      ],
    });
    assert.equal(receiptApply.status, 200);
    assert.equal(receiptApply.data.appliedCount, 3);

    // Additional receipt ADDS to existing stock (10 + 4 = 14) for Addis HQ only
    const receipt2 = await srv.json('POST', '/api/catalog/inventory/import/apply', {
      mode: 'receipt',
      branchId: 'dept_ict',
      rows: [{ sku: 'TON-BULK-001', branch: 'Addis HQ', quantity: 4, transactionDate: '2026-01-20' }],
    });
    assert.equal(receipt2.status, 200);

    // 7. Branch-level stock is maintained independently
    dataset = await harness.source.loadDomainDataset(harness.ctx);
    const tonerAddis = dataset.inventory.find((i) => i.sku === 'TON-BULK-001' && i.branchId === 'dept_ict');
    const tonerAdama = dataset.inventory.find((i) => i.sku === 'TON-BULK-001' && i.branchId === 'dept_hardware');
    assert.equal(tonerAddis?.availableQty, 14);
    assert.equal(tonerAdama?.availableQty, 5);

    // Updating product catalogue metadata must NOT overwrite inventory quantities
    const prodReimport = await srv.json('POST', '/api/catalog/products/import', {
      branchId: 'dept_ict',
      mode: 'update-existing',
      rows: [
        {
          sku: 'TON-BULK-001',
          name: 'Black Laser Toner Bulk v2',
          brand: 'HP',
          category: 'Toner Cartridge',
          sellingPrice: 9900,
          quantity: 999,
        },
      ],
    });
    assert.equal(prodReimport.status, 200);
    assert.equal(prodReimport.data.updatedCount, 1);
    assert.equal(prodReimport.data.inventoryChanged, false);
    dataset = await harness.source.loadDomainDataset(harness.ctx);
    assert.equal(
      dataset.inventory.find((i) => i.sku === 'TON-BULK-001' && i.branchId === 'dept_ict')?.availableQty,
      14,
      'Re-importing product definition must not alter stock',
    );

    // 4. Stocktake sets physical counted quantity & computes delta (never adds counted qty!)
    const stocktakeApply = await srv.json('POST', '/api/catalog/inventory/import/apply', {
      mode: 'stocktake',
      branchId: 'dept_ict',
      rows: [{ sku: 'TON-BULK-001', branch: 'Addis HQ', countedQuantity: 11, notes: 'Cycle count' }],
    });
    assert.equal(stocktakeApply.status, 200);
    dataset = await harness.source.loadDomainDataset(harness.ctx);
    assert.equal(
      dataset.inventory.find((i) => i.sku === 'TON-BULK-001' && i.branchId === 'dept_ict')?.availableQty,
      11,
      'Stocktake must set physical counted balance to 11, not 14+11',
    );
    const stocktakeMov = readMovements(harness.source).find((m) => m.movementType === 'stocktake-adjustment');
    assert.ok(stocktakeMov);
    assert.equal(stocktakeMov.qtyBefore, 14);
    assert.equal(stocktakeMov.qtyDelta, -3);
    assert.equal(stocktakeMov.qtyAfter, 11);

    // 5 & 6. Duplicate serials rejected (existing & within batch), cross-product serial reuse rejected
    const dupSerialExisting = await srv.json('POST', '/api/catalog/inventory/import/validate', {
      mode: 'receipt',
      branchId: 'dept_ict',
      rows: [{ sku: 'PC-DESK-001', branch: 'Addis HQ', quantity: 1, serialNumber: 'SN-DELL-1001' }],
    });
    assert.equal(dupSerialExisting.data.invalidRows.length, 1);
    assert.match(dupSerialExisting.data.invalidRows[0].errors[0], /already exists/i);

    const dupSerialInBatch = await srv.json('POST', '/api/catalog/inventory/import/validate', {
      mode: 'receipt',
      branchId: 'dept_ict',
      rows: [{ sku: 'PC-DESK-001', branch: 'Addis HQ', quantity: 2, serialNumber: 'SN-NEW-1, SN-NEW-1' }],
    });
    assert.equal(dupSerialInBatch.data.invalidRows.length, 1);
    assert.match(dupSerialInBatch.data.invalidRows[0].errors[0], /Duplicate serial/i);

    const wrongProductSerial = await srv.json('POST', '/api/catalog/inventory/import/validate', {
      mode: 'receipt',
      branchId: 'dept_ict',
      rows: [{ sku: 'TON-BULK-001', branch: 'Addis HQ', quantity: 1, serialNumber: 'SN-DELL-1001' }],
    });
    assert.equal(wrongProductSerial.data.invalidRows.length, 1);
    assert.match(wrongProductSerial.data.invalidRows[0].errors[0], /already assigned to another product/i);

    // 11. Partial invoicing, multiple invoices, deduplication & dual warranty preservation
    const pcProd = dataset.products.find((p) => p.sku === 'PC-DESK-001')!;
    const tonerProd = dataset.products.find((p) => p.sku === 'TON-BULK-001')!;

    // First invoice sells 1 of the 2 serialized PCs (linked to quotationDraftId)
    const inv1 = await srv.json('POST', '/api/catalog/demo-invoices', {
      customerId: 'cust_1',
      branchId: 'dept_ict',
      quotationDraftId: 'qdraft_100',
      idempotencyKey: 'idem-inv-1',
      invoiceNumber: 'DEMO-INV-2026-0001',
      invoiceDate: '2026-06-01',
      lines: [{ productId: pcProd.id, quantity: 1, serialNumber: 'SN-DELL-1001' }],
    });
    assert.equal(inv1.status, 201);
    assert.equal(inv1.data.warrantiesCreated, 1);
    assert.equal(inv1.data.invoice.isDemo, true);

    const line1 = inv1.data.invoice.lines[0];
    // Manufacturer warranty MUST stay on original 2025-11-01 start date (NOT restart on 2026-06-01!)
    assert.equal(line1.manufacturerWarrantyStart, '2025-11-01');
    assert.equal(line1.manufacturerWarrantyExpiry, '2028-11-01');
    // Customer warranty starts on confirmed invoiceDate 2026-06-01 (12 months)
    assert.equal(line1.companyWarrantyStart, '2026-06-01');
    assert.equal(line1.companyWarrantyExpiry, '2027-06-01');
    assert.equal(line1.customerWarrantyStatus, 'Active');

    // Duplicate retry with same idempotencyKey MUST NOT duplicate invoice or warranties
    const inv1Dup = await srv.json('POST', '/api/catalog/demo-invoices', {
      customerId: 'cust_1',
      branchId: 'dept_ict',
      quotationDraftId: 'qdraft_100',
      idempotencyKey: 'idem-inv-1',
      invoiceNumber: 'DEMO-INV-2026-0001',
      invoiceDate: '2026-06-01',
      lines: [{ productId: pcProd.id, quantity: 1, serialNumber: 'SN-DELL-1001' }],
    });
    assert.equal(inv1Dup.status, 200);
    assert.equal(inv1Dup.data.duplicate, true);
    assert.equal(inv1Dup.data.warrantiesCreated, 0);

    // Selling already-sold serial on a second invoice MUST be rejected
    const resaleAttempt = await srv.json('POST', '/api/catalog/demo-invoices', {
      customerId: 'cust_1',
      branchId: 'dept_ict',
      invoiceDate: '2026-06-05',
      lines: [{ productId: pcProd.id, quantity: 1, serialNumber: 'SN-DELL-1001' }],
    });
    assert.equal(resaleAttempt.status, 409);

    // Second partial invoice for the remaining PC + 2 toners under same quotationDraftId
    const inv2 = await srv.json('POST', '/api/catalog/demo-invoices', {
      customerId: 'cust_1',
      branchId: 'dept_ict',
      quotationDraftId: 'qdraft_100',
      idempotencyKey: 'idem-inv-2',
      invoiceNumber: 'DEMO-INV-2026-0002',
      invoiceDate: '2026-06-15',
      lines: [
        { productId: pcProd.id, quantity: 1, serialNumber: 'SN-DELL-1002' },
        { productId: tonerProd.id, quantity: 2 },
      ],
    });
    assert.equal(inv2.status, 201);
    assert.equal(inv2.data.warrantiesCreated, 2);

    // Verify invoice list, batches, and serial transitions persisted cleanly
    assert.equal(readDemoInvoices(harness.source).length, 2);
    assert.equal(readBatches(harness.source).length, 3);
    const serials = readSerials(harness.source);
    assert.equal(serials.find((s) => s.serialNumber === 'SN-DELL-1001')?.status, 'sold');
    assert.equal(serials.find((s) => s.serialNumber === 'SN-DELL-1002')?.status, 'sold');
  } finally {
    await srv.close();
  }
});

test('8, 9 & 10. Dual warranty rules: manufacturer never restarts; customer stays Pending Invoice until invoiceDate', () => {
  // Missing manufacturer start date -> Unknown / Needs Verification; missing invoiceDate -> Pending Invoice
  const pending = computeDualWarrantyDates({
    invoiceDate: null,
    manufacturerWarrantyStart: null,
    manufacturerWarrantyMonths: 36,
    companyWarrantyMonths: 12,
    referenceDate: '2026-06-10',
  });
  assert.equal(pending.manufacturerWarrantyStatus, 'Unknown / Needs Verification');
  assert.equal(pending.manufacturerWarrantyStart, undefined);
  assert.equal(pending.customerWarrantyStatus, 'Pending Invoice');
  assert.equal(pending.companyWarrantyStart, undefined);

  // Confirmed invoiceDate activates customer warranty while preserving original manufacturer warranty
  const active = computeDualWarrantyDates({
    invoiceDate: '2026-06-01',
    manufacturerWarrantyStart: '2025-01-15',
    manufacturerWarrantyMonths: 36,
    companyWarrantyMonths: 12,
    referenceDate: '2026-06-10',
  });
  assert.equal(active.manufacturerWarrantyStart, '2025-01-15');
  assert.equal(active.manufacturerWarrantyExpiry, '2028-01-15');
  assert.equal(active.manufacturerWarrantyStatus, 'Active');
  assert.equal(active.companyWarrantyStart, '2026-06-01');
  assert.equal(active.companyWarrantyExpiry, '2027-06-01');
  assert.equal(active.customerWarrantyStatus, 'Active');

  // Verify pricingAndAssets intelligence preserves Pending Invoice explicitly
  const asset: Asset = {
    id: 'a_pending_1',
    assetTag: 'QT-100',
    serialNumber: 'SN-PEND-1',
    productId: 'p1',
    sku: 'PC-DESK-001',
    brand: 'Dell',
    model: 'OptiPlex 7010',
    customerId: 'cust_1',
    customerName: 'Ethiopian Test Corp',
    branchId: 'dept_ict',
    installationLocation: 'HQ',
    installationDate: '2026-06-01',
    warrantyStart: '',
    warrantyExpiry: '',
    manufacturerWarrantyMonths: 36,
    companyWarrantyMonths: 12,
    customerWarrantyStatus: 'Pending Invoice',
    status: 'Active',
    createdByUid: 'test_admin_1',
  };
  const intel = buildInstalledBaseIntelligence({
    assets: [asset],
    serviceRecords: [],
    products: [],
    customers: TEST_CUSTOMERS,
    provenance: { source: 'synthetic-demo', isSynthetic: true, label: 'Test' },
    permissions: ROLE_PERMISSIONS[EnterpriseRole.SYSTEM_ADMIN],
    referenceDate: '2026-06-10',
  });
  assert.equal(intel.assets[0].customerWarrantyStatus, 'Pending Invoice');
  assert.equal(intel.assets[0].companyWarrantyStatus, 'pending-invoice');
});

test('12. Tender source failures report honestly without crashing, and opportunities deduplicate', async () => {
  const checked = await checkPublicOpportunitySources(async (url) => {
    if (url.includes('egp.gov.et')) {
      return new Response('Please log in to view bids', { status: 403 });
    }
    if (url.includes('2merkato')) {
      throw new Error('ECONNRESET');
    }
    if (url.includes('afrotender')) {
      return new Response('<html><title>AfroTender</title></html>', { status: 200 });
    }
    return new Response('Service Unavailable', { status: 503 });
  });

  const egp = checked.find((s) => s.baseUrl.includes('egp.gov.et'));
  const merkato = checked.find((s) => s.baseUrl.includes('2merkato'));
  const afro = checked.find((s) => s.baseUrl.includes('afrotender'));
  const ethTenders = checked.find((s) => s.baseUrl.includes('ethiopiatenders'));

  assert.equal(egp?.status, 'login-required');
  assert.equal(merkato?.status, 'unavailable');
  assert.equal(afro?.status, 'working');
  assert.equal(ethTenders?.status, 'unavailable');

  const mkOpp = (overrides: Partial<DiscoveredOpportunityRecord>): DiscoveredOpportunityRecord => ({
    id: 'o1',
    sourceId: 'src_egp',
    sourceName: 'eGP Ethiopia',
    sourceType: 'public-portal',
    discoveryMode: 'live-public-page',
    isDemoFixture: false,
    sourceUrl: 'https://egp.gov.et/notice/1',
    originalLink: 'https://egp.gov.et/notice/1',
    referenceNumber: 'MoH/2026/001',
    title: 'Supply of Desktop Computers',
    procuringOrganization: 'Ministry of Health',
    country: 'Ethiopia',
    category: 'Computers & Laptops',
    opportunityType: 'Public Tender',
    deadline: '2026-09-01',
    description: 'Supply of desktop computers',
    rawSourceText: 'Supply of desktop computers',
    discoveredAt: '2026-06-01T00:00:00Z',
    ...overrides,
  });

  const deduped = deduplicateOpportunities([
    mkOpp({ id: 'o1' }),
    mkOpp({ id: 'o2', sourceUrl: 'https://tender.2merkato.com/mirror/1', originalLink: 'https://tender.2merkato.com/mirror/1' }),
    mkOpp({ id: 'o3', referenceNumber: 'MoH/2026/002', title: 'Supply of Printers' }),
  ]);
  assert.equal(deduped.length, 2);
});

test('13. AI intent classifier distinguishes catalogue, receipt, balance, stocktake, warranties & invoice workflow (read-only)', () => {
  const cases: Array<[string, string]> = [
    ['Add Dell OptiPlex 7010 to our catalogue.', 'catalogue-definition'],
    ['We received 20 Dell OptiPlex 7010 PCs.', 'stock-receipt'],
    ['We have 20 units in Addis HQ.', 'stock-balance'],
    ['Update Addis stock to 15 units after physical counting.', 'stocktake-adjustment'],
    ['Which products are expiring under manufacturer warranty?', 'manufacturer-warranty-query'],
    ['Which customers have active company warranty?', 'customer-warranty-query'],
    ['Should an approved quotation activate warranty before invoice?', 'invoice-workflow'],
  ];

  for (const [prompt, expectedIntent] of cases) {
    const result = classifyBusinessIntent(prompt);
    assert.equal(result.intent, expectedIntent, `Prompt: "${prompt}"`);
    assert.equal(result.mutatesData, false, `AI intent must remain read-only for "${prompt}"`);
  }
});

test('validateAndPlanStockImportRows validates serialized count mismatch cleanly', () => {
  const product: Product = {
    id: 'p_ser',
    sku: 'PC-SER-1',
    name: 'Serialized PC',
    brand: 'Dell',
    model: '7010',
    category: 'Computers & Laptops',
    sellingPrice: 50000,
    costPrice: 40000,
    maxDiscountPct: 5,
    warrantyMonths: 36,
    isSerialized: true,
    active: true,
    lifecycleStatus: 'Active',
    supplierName: '',
    specsSummary: '',
  };
  const inv: InventoryItem[] = [];
  const plan = validateAndPlanStockImportRows({
    mode: 'opening-balance',
    rawRows: [{ sku: 'PC-SER-1', branch: 'Addis HQ', quantity: 3, serialNumber: 'SN-1, SN-2' }],
    products: [product],
    branches: TEST_BRANCHES,
    inventory: inv,
    existingSerials: [],
    defaultBranchId: 'dept_ict',
  });
  assert.equal(plan.invalidRows.length, 1);
  assert.match(plan.invalidRows[0].errors[0], /Serial count mismatch/i);
});
