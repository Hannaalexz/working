import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyRfpOrRfq } from '../src/lib/documentMetadata.ts';
import { prepareSolutionWithAi } from '../src/server/aiGateway.ts';
import type { FilteredProduct, InventoryItem } from '../src/types/enterprise.ts';

const DEMO_CATALOG: FilteredProduct[] = [
  {
    id: 'p_lap_1',
    sku: 'LAP-PRO-14',
    name: 'Business Laptop Pro 14',
    brand: 'Lenovo',
    model: 'Pro14',
    category: 'Computers & Laptops',
    productType: 'Hardware',
    lifecycleStatus: 'Active',
    sellingPrice: 85000,
    maxDiscountPct: 10,
    warrantyMonths: 36,
    supplierName: 'Demo Supplier',
    specsSummary: 'Core i7, 16GB RAM, 512GB NVMe SSD, USB-C, HDMI, Wi-Fi 6',
    active: true,
  },
  {
    id: 'p_mon_1',
    sku: 'MON-27-IPS',
    name: '27-inch Full HD IPS Monitor',
    brand: 'Dell',
    model: 'P2722H',
    category: 'Monitors & Displays',
    productType: 'Hardware',
    lifecycleStatus: 'Active',
    sellingPrice: 22000,
    maxDiscountPct: 8,
    warrantyMonths: 36,
    supplierName: 'Demo Supplier',
    specsSummary: '27-inch IPS display, HDMI, DisplayPort, USB hub',
    active: true,
  },
  {
    id: 'p_prt_1',
    sku: 'PRT-MFP-45',
    name: 'Office Multifunction Laser Printer',
    brand: 'HP',
    model: 'M428fdw',
    category: 'Multifunction Printer',
    productType: 'Hardware',
    lifecycleStatus: 'Active',
    sellingPrice: 48000,
    maxDiscountPct: 10,
    warrantyMonths: 12,
    supplierName: 'Demo Supplier',
    specsSummary: '40 ppm duplex laser printer, scanner, copier, Wi-Fi & Ethernet',
    active: true,
  },
  {
    id: 'p_ups_1',
    sku: 'UPS-2200-RM',
    name: 'Smart-UPS 2200VA Line-Interactive',
    brand: 'APC',
    model: 'SMT2200',
    category: 'Power Protection & UPS',
    productType: 'Hardware',
    lifecycleStatus: 'Active',
    sellingPrice: 64000,
    maxDiscountPct: 10,
    warrantyMonths: 24,
    supplierName: 'Demo Supplier',
    specsSummary: '2200VA / 1980W backup power protection, pure sine wave',
    powerOutputWatts: 1980,
    active: true,
  } as FilteredProduct,
  {
    id: 'p_acc_1',
    sku: 'ACC-KBM-WL',
    name: 'Wireless Keyboard and Mouse Combo',
    brand: 'Logitech',
    model: 'MK540',
    category: 'Accessories & Peripherals',
    productType: 'Accessory',
    lifecycleStatus: 'Active',
    sellingPrice: 4500,
    maxDiscountPct: 12,
    warrantyMonths: 12,
    supplierName: 'Demo Supplier',
    specsSummary: 'Full-size wireless keyboard and optical mouse for office desks',
    active: true,
  },
];

const DEMO_INVENTORY: InventoryItem[] = DEMO_CATALOG.map((p, idx) => ({
  id: `inv_${idx}`,
  productId: p.id,
  sku: p.sku,
  branchId: 'branch_addis_hq',
  availableQty: 25,
  committedQty: 2,
  onOrderQty: 0,
  lastUpdated: '2026-12-28T00:00:00.000Z',
  updatedBy: 'test_seed',
}));

test('Workflow 1 (RFP): AI prepares catalog-grounded solution for bid document checklist with allowQuotation=false', async () => {
  const result = await prepareSolutionWithAi({
    sourceType: 'rfp',
    title: 'University Office Modernization RFP',
    requestText: 'Supply 10 laptops, 10 monitors, office multifunction printer, and UPS backup power.',
    requirements: [
      { code: 'REQ-01', title: 'Business laptops', specification: 'Minimum 16GB RAM, 512GB SSD laptops', mandatory: true },
      { code: 'REQ-02', title: 'UPS backup', specification: '2200VA backup power protection', mandatory: true },
    ],
    catalog: DEMO_CATALOG,
    inventory: DEMO_INVENTORY,
    branchId: 'branch_addis_hq',
  });

  assert.equal(result.sourceType, 'rfp');
  assert.equal(result.allowQuotation, false);
  assert.match(result.disclaimer, /no quotation/i);
  assert.equal(result.approvalStatus, 'needs-review');
  assert.equal(result.tenderPreparedSolution, undefined);
  assert.ok(result.recommendedItems.length >= 2);
  assert.ok(result.recommendedItems.every((i) => DEMO_CATALOG.some((p) => p.id === i.productId)));
  const laptop = result.recommendedItems.find((i) => i.sku === 'LAP-PRO-14');
  assert.ok(laptop && laptop.quantity === 10, 'Expected quantity hint 10 applied to laptops');
});

test('Workflow 2 (Tender): sets allowQuotation=false and produces attachable tenderPreparedSolution with noQuotation=true', async () => {
  const result = await prepareSolutionWithAi({
    sourceType: 'tender',
    title: 'Public Tender — Office IT & Printing Equipment',
    organization: 'Demo Ministry',
    reference: 'TND-2026-042',
    requestText: 'Supply office laptops, multifunction laser printer, and UPS backup power protection.',
    catalog: DEMO_CATALOG,
    inventory: DEMO_INVENTORY,
    branchId: 'branch_addis_hq',
    preparedByName: 'Sales Tester',
  });

  assert.equal(result.sourceType, 'tender');
  assert.equal(result.allowQuotation, false);
  assert.ok(result.tenderPreparedSolution);
  assert.equal(result.tenderPreparedSolution.noQuotation, true);
  assert.equal(result.tenderPreparedSolution.sourceType, 'tender');
  assert.equal(result.tenderPreparedSolution.approvalStatus, 'needs-review');
  assert.ok(result.tenderPreparedSolution.recommendedItems.length >= 2);
  assert.ok(result.compatibilityNotes.length >= 1);
});

test('Workflow 3 (Text request): plain office equipment request recommends office bundle & allows quotation', async () => {
  const result = await prepareSolutionWithAi({
    sourceType: 'text-request',
    requestText: 'My customer wants office use equipment for 5 staff, what should I sell?',
    catalog: DEMO_CATALOG,
    inventory: DEMO_INVENTORY,
    branchId: 'branch_addis_hq',
  });

  assert.equal(result.sourceType, 'text-request');
  assert.equal(result.allowQuotation, true);
  assert.ok(result.recommendedItems.length >= 3);
  assert.ok(result.recommendedItems.every((i) => DEMO_CATALOG.some((p) => p.sku === i.sku)));
});

test('Strict grounding: drops hallucinated SKUs returned by AI model', async () => {
  const result = await prepareSolutionWithAi({
    sourceType: 'text-request',
    requestText: 'Customer needs office printer and wireless keyboard.',
    catalog: DEMO_CATALOG,
    inventory: DEMO_INVENTORY,
    branchId: 'branch_addis_hq',
    aiClientOverride: {
      interactions: {
        create: async () => ({
          id: 'mock_1',
          output_text: JSON.stringify({
            title: 'Office Printing Bundle',
            summary: 'Recommended catalog bundle',
            items: [
              { sku: 'FAKE-HALLUCINATED-999', quantity: 2, groupName: 'Main Equipment', reason: 'Made up' },
              { sku: 'PRT-MFP-45', quantity: 1, groupName: 'Main Equipment', reason: 'Real catalog printer' },
              { sku: 'ACC-KBM-WL', quantity: 3, groupName: 'Accessories and Consumables', reason: 'Real accessory' },
            ],
            requirements: [
              { code: 'REQ-01', title: 'Office printer', specification: 'Laser multifunction printer', mandatory: true },
            ],
            missingInfo: ['Confirm monthly print volume'],
          }),
        }),
      },
    },
  });

  assert.equal(result.analysisMode, 'gemini-live');
  assert.equal(result.recommendedItems.length, 2);
  assert.ok(!result.recommendedItems.some((i) => i.sku === 'FAKE-HALLUCINATED-999'));
  assert.deepEqual(
    result.recommendedItems.map((i) => i.sku),
    ['PRT-MFP-45', 'ACC-KBM-WL'],
  );
  assert.deepEqual(result.missingInfo, ['Confirm monthly print volume']);
});

test('classifyRfpOrRfq routes RFP documents to RFP Documents and RFQ documents to RFQ Documents', () => {
  const rfpByFile = classifyRfpOrRfq(
    'Scope of supply with mandatory compliance checklist. Not an official quotation.',
    'amu-demo-rfp-office-ict.txt',
  );
  assert.equal(rfpByFile.category, 'Customer RFP');
  assert.equal(rfpByFile.targetMenu, 'RFP Documents');
  assert.equal(rfpByFile.confidence, 'high');

  const rfpByBody = classifyRfpOrRfq(
    'Request for Proposal: Technical proposal submission and bid evaluation criteria for campus network.',
    'scan-2027-01.pdf',
  );
  assert.equal(rfpByBody.category, 'Customer RFP');
  assert.equal(rfpByBody.targetMenu, 'RFP Documents');

  const rfqByFile = classifyRfpOrRfq(
    'Requested line items: 4 printers and 8 ink packs. Delivery within 10 days.',
    'amu-demo-rfq-branch-print.txt',
  );
  assert.equal(rfqByFile.category, 'Customer RFQ');
  assert.equal(rfqByFile.targetMenu, 'RFQ Documents');

  const rfqByBody = classifyRfpOrRfq(
    'Request for Quotation: Provide unit price and proforma pricing schedule with quote validity of 15 days.',
    'customer-doc.pdf',
  );
  assert.equal(rfqByBody.category, 'Customer RFQ');
  assert.equal(rfqByBody.targetMenu, 'RFQ Documents');
});
