/**
 * Reference-date regression tests.
 *
 * Verifies that forecasting, warranty lifecycle, and replenishment calculations
 * produce deterministic results when a fixed reference date is supplied, and
 * that future-dated records are excluded correctly relative to that date.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildDemandInventoryIntelligence,
  runProductDemandForecast,
} from '../src/engines/forecasting.ts';
import { buildInstalledBaseIntelligence } from '../src/engines/pricingAndAssets.ts';
import type {
  Asset,
  DataProvenance,
  FilteredProduct,
  InventoryItem,
  RolePermissions,
  SalesOrder,
} from '../src/types/enterprise.ts';

// ---------------------------------------------------------------------------
// Shared fixtures
// ---------------------------------------------------------------------------

const FIXED_DATE = '2025-06-01';

const basePermissions: RolePermissions = {
  viewCostsAndMargins: false,
  viewCustomerPii: false,
  createQuotations: false,
  approveQuotations: false,
  manageInventory: false,
  approvePurchaseOrders: false,
  manageUsersAndIntegrations: false,
  viewAuditLogs: false,
  approveOutreach: false,
  manageAssetsAndService: false,
  exportReports: false,
};

function makeProduct(id: string, sku: string): FilteredProduct {
  return {
    id,
    sku,
    name: `Product ${sku}`,
    brand: 'TestBrand',
    model: sku,
    category: 'Networking' as import('../src/types/enterprise.ts').ProductCategory,
    sellingPrice: 100,
    maxDiscountPct: 10,
    specsSummary: '',
    lifecycleStatus: 'Active',
    warrantyMonths: 12,
    supplierName: 'TestSupplier',
    active: true,
  };
}

function makeOrder(
  id: string,
  productId: string,
  sku: string,
  orderDate: string,
  quantity: number,
): SalesOrder {
  return {
    id,
    orderNumber: id,
    productId,
    sku,
    branchId: 'branch_test',
    customerId: 'cust_1',
    customerName: 'Test Customer',
    quantity,
    totalAmount: quantity * 100,
    orderDate,
    createdByUid: 'system',
  };
}

const BASE_PROVENANCE: DataProvenance = {
  source: 'synthetic-demo',
  isSynthetic: true,
  label: 'Test',
  partialDataset: false,
  authoritativeForBusinessOps: false,
  note: 'Test fixture',
};

function makeInventoryItem(productId: string, sku: string): InventoryItem {
  return {
    id: `inv_${productId}`,
    productId,
    sku,
    branchId: 'branch_test',
    availableQty: 50,
    committedQty: 0,
    onOrderQty: 0,
    updatedBy: 'system',
  };
}

// ---------------------------------------------------------------------------
// 1. buildDemandInventoryIntelligence — fixed reference date
// ---------------------------------------------------------------------------

describe('buildDemandInventoryIntelligence — reference date injection', () => {
  const product = makeProduct('prod_1', 'SKU-001');
  const inventory = [makeInventoryItem('prod_1', 'SKU-001')];

  // 8 months of history ending 2025-05-01 (all before FIXED_DATE 2025-06-01)
  const orders = Array.from({ length: 8 }, (_, i) => {
    const month = String(i + 1).padStart(2, '0');
    return makeOrder(`ord_${i}`, 'prod_1', 'SKU-001', `2024-${month}-15`, 10);
  });

  // One future-dated order that must be excluded
  const futureOrder = makeOrder('ord_future', 'prod_1', 'SKU-001', '2025-12-01', 999);

  it('excludes future-dated orders relative to the fixed reference date', () => {
    const result = buildDemandInventoryIntelligence(
      {
        provenance: BASE_PROVENANCE,
        products: [product],
        inventory,
        salesOrders: [...orders, futureOrder],
      },
      30,
      FIXED_DATE,
    );
    // The future order quantity (999) must not appear in any monthly history
    const allActuals = result.products[0].monthlyHistory
      .map((p) => p.actual)
      .filter((v): v is number => v !== null);
    assert.ok(
      allActuals.every((v) => v <= 10),
      `Future order leaked into history: ${JSON.stringify(allActuals)}`,
    );
  });

  it('produces identical results for the same fixed date on repeated calls', () => {
    const run1 = buildDemandInventoryIntelligence(
      { provenance: BASE_PROVENANCE, products: [product], inventory, salesOrders: orders },
      30,
      FIXED_DATE,
    );
    const run2 = buildDemandInventoryIntelligence(
      { provenance: BASE_PROVENANCE, products: [product], inventory, salesOrders: orders },
      30,
      FIXED_DATE,
    );
    assert.equal(run1.referenceDate, run2.referenceDate);
    assert.equal(
      run1.products[0].predictedTotalUnits,
      run2.products[0].predictedTotalUnits,
    );
  });

  it('referenceDate in output matches the supplied fixed date', () => {
    const result = buildDemandInventoryIntelligence(
      { provenance: BASE_PROVENANCE, products: [product], inventory, salesOrders: orders },
      30,
      FIXED_DATE,
    );
    assert.equal(result.referenceDate, FIXED_DATE);
  });

  it('withholds forecast when fewer than 6 complete months are available', () => {
    const fewOrders = orders.slice(0, 3); // only 3 months
    const result = buildDemandInventoryIntelligence(
      { provenance: BASE_PROVENANCE, products: [product], inventory, salesOrders: fewOrders },
      30,
      FIXED_DATE,
    );
    assert.equal(result.products[0].predictedTotalUnits, null);
    assert.equal(result.products[0].reliability, 'unavailable');
  });
});

// ---------------------------------------------------------------------------
// 2. runProductDemandForecast — injectable reference date
// ---------------------------------------------------------------------------

describe('runProductDemandForecast — reference date injection', () => {
  const product = makeProduct('prod_2', 'SKU-002');
  const orders = Array.from({ length: 8 }, (_, i) => {
    const month = String(i + 1).padStart(2, '0');
    return makeOrder(`ord2_${i}`, 'prod_2', 'SKU-002', `2024-${month}-10`, 5);
  });

  it('accepts a fixed reference date and excludes later orders', () => {
    const futureOrder = makeOrder('ord2_future', 'prod_2', 'SKU-002', '2026-01-01', 500);
    const result = runProductDemandForecast(
      product,
      [...orders, futureOrder],
      [],
      30,
      undefined,
      FIXED_DATE,
    );
    const allActuals = result.monthlyHistory
      .map((p) => p.actual)
      .filter((v): v is number => v !== null);
    assert.ok(
      allActuals.every((v) => v <= 5),
      `Future order leaked: ${JSON.stringify(allActuals)}`,
    );
  });

  it('falls back to current date when no override is supplied (smoke test)', () => {
    // Just verify it does not throw and returns a result
    const result = runProductDemandForecast(product, orders, [], 30);
    assert.ok(typeof result.trendDirection === 'string');
  });
});

// ---------------------------------------------------------------------------
// 3. buildInstalledBaseIntelligence — warranty lifecycle with fixed date
// ---------------------------------------------------------------------------

describe('buildInstalledBaseIntelligence — warranty lifecycle with fixed reference date', () => {
  function makeAsset(id: string, warrantyExpiry: string, installDate: string): Asset {
    return {
      id,
      productId: 'prod_asset',
      customerId: 'cust_1',
      customerName: 'Test Customer',
      branchId: 'branch_test',
      brand: 'Dell',
      model: 'PowerEdge R740',
      sku: 'DELL-R740',
      serialNumber: `SN-${id}`,
      assetTag: `TAG-${id}`,
      installationDate: installDate,
      installationLocation: 'Server Room A',
      warrantyStart: installDate,
      warrantyExpiry,
      status: 'Active',
      createdByUid: 'system',
    };
  }

  const provenance: DataProvenance = { source: 'synthetic-demo', isSynthetic: true, label: 'Test', partialDataset: false, authoritativeForBusinessOps: false, note: 'Test fixture' };

  it('classifies warranty as expired when expiry is before reference date', () => {
    const asset = makeAsset('a1', '2024-01-01', '2021-01-01');
    const result = buildInstalledBaseIntelligence({
      assets: [asset],
      serviceRecords: [],
      products: [],
      customers: [],
      provenance,
      permissions: basePermissions,
      referenceDate: FIXED_DATE,
    });
    assert.equal(result.assets[0].warrantyStatus, 'expired');
    assert.ok((result.assets[0].daysUntilWarrantyExpiry ?? 0) < 0);
  });

  it('classifies warranty as active when expiry is well after reference date', () => {
    const asset = makeAsset('a2', '2027-12-31', '2022-01-01');
    const result = buildInstalledBaseIntelligence({
      assets: [asset],
      serviceRecords: [],
      products: [],
      customers: [],
      provenance,
      permissions: basePermissions,
      referenceDate: FIXED_DATE,
    });
    assert.equal(result.assets[0].warrantyStatus, 'active');
    assert.ok((result.assets[0].daysUntilWarrantyExpiry ?? 0) > 90);
  });

  it('classifies warranty as approaching-expiry within 90 days of reference date', () => {
    // 45 days after FIXED_DATE 2025-06-01 → 2025-07-16
    const asset = makeAsset('a3', '2025-07-16', '2022-01-01');
    const result = buildInstalledBaseIntelligence({
      assets: [asset],
      serviceRecords: [],
      products: [],
      customers: [],
      provenance,
      permissions: basePermissions,
      referenceDate: FIXED_DATE,
      attentionDays: 90,
    });
    assert.equal(result.assets[0].warrantyStatus, 'approaching-expiry');
  });

  it('classifies warranty as unknown when expiry date is missing', () => {
    const asset: Asset = {
      id: 'a4',
      productId: 'prod_asset',
      customerId: 'cust_1',
      customerName: 'Test Customer',
      branchId: 'branch_test',
      brand: 'HP',
      model: 'ProLiant',
      sku: 'HP-DL380',
      serialNumber: 'SN-a4',
      assetTag: 'TAG-a4',
      installationDate: '2020-01-01',
      installationLocation: 'DC',
      warrantyStart: '2020-01-01',
      warrantyExpiry: '',
      status: 'Active',
      createdByUid: 'system',
    };
    const result = buildInstalledBaseIntelligence({
      assets: [asset],
      serviceRecords: [],
      products: [],
      customers: [],
      provenance,
      permissions: basePermissions,
      referenceDate: FIXED_DATE,
    });
    assert.equal(result.assets[0].warrantyStatus, 'unknown');
  });

  it('computes equipment age correctly from fixed reference date', () => {
    // Installed exactly 3 years before FIXED_DATE
    const asset = makeAsset('a5', '2030-01-01', '2022-06-01');
    const result = buildInstalledBaseIntelligence({
      assets: [asset],
      serviceRecords: [],
      products: [],
      customers: [],
      provenance,
      permissions: basePermissions,
      referenceDate: FIXED_DATE,
    });
    const age = result.assets[0].equipmentAgeYears;
    assert.ok(age !== null && age >= 2.9 && age <= 3.1, `Expected ~3 years, got ${age}`);
  });

  it('produces identical summary counts for the same fixed date on repeated calls', () => {
    const assets = [
      makeAsset('b1', '2024-01-01', '2020-01-01'), // expired
      makeAsset('b2', '2027-12-31', '2022-01-01'), // active
    ];
    const run1 = buildInstalledBaseIntelligence({
      assets,
      serviceRecords: [],
      products: [],
      customers: [],
      provenance,
      permissions: basePermissions,
      referenceDate: FIXED_DATE,
    });
    const run2 = buildInstalledBaseIntelligence({
      assets,
      serviceRecords: [],
      products: [],
      customers: [],
      provenance,
      permissions: basePermissions,
      referenceDate: FIXED_DATE,
    });
    assert.equal(run1.summary.expiredWarrantyCount, run2.summary.expiredWarrantyCount);
    assert.equal(run1.summary.activeWarrantyCount, run2.summary.activeWarrantyCount);
    assert.equal(run1.referenceDate, run2.referenceDate);
  });
});
