import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import express from 'express';
import {
  buildDemandInventoryIntelligence,
  runProductDemandForecast,
} from '../src/engines/forecasting.ts';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  buildRequireAuth,
  resetServerAuthStateForTests,
  setServerUserAssignment,
  type VerifiedTokenClaims,
} from '../src/server/authMiddleware.ts';
import { SyntheticDemoDomainDataSource } from '../src/server/domainDataSource.ts';
import { EnterpriseRole, ROLE_PERMISSIONS, type InventoryItem, type SalesOrder } from '../src/types/enterprise.ts';

process.env.AMU_SKIP_SERVER_LISTEN = '1';
const { registerSecuredApiRoutes } = await import('../server.ts');

const REFERENCE_DATE = '2026-07-20';

async function loadSyntheticDataset() {
  return new SyntheticDemoDomainDataSource().loadDomainDataset({
    uid: 'uid_demand_test',
    email: BOOTSTRAP_ADMIN_EMAIL,
    emailVerified: true,
    displayName: 'Demand Test',
    role: EnterpriseRole.SYSTEM_ADMIN,
    branchId: 'branch_addis_hq',
    allowedBranchIds: [],
    allowAllBranches: true,
    active: true,
    permissions: ROLE_PERMISSIONS[EnterpriseRole.SYSTEM_ADMIN],
  });
}

function salesOrder(
  id: string,
  product: { id: string; sku: string },
  branchId: string,
  orderDate: string,
  quantity: number,
): SalesOrder {
  return {
    id,
    orderNumber: id,
    customerId: 'test_customer',
    customerName: 'Synthetic Test Account',
    branchId,
    productId: product.id,
    sku: product.sku,
    quantity,
    totalAmount: 0,
    orderDate,
    createdByUid: 'synthetic_test',
  };
}

function monthlyOrders(
  product: { id: string; sku: string },
  branchId: string,
  quantities: number[],
  firstYear = 2026,
  firstMonth = 1,
): SalesOrder[] {
  return quantities.map((quantity, index) => {
    const date = new Date(Date.UTC(firstYear, firstMonth - 1 + index, 1))
      .toISOString()
      .slice(0, 10);
    return salesOrder(`${branchId}-${date}`, product, branchId, date, quantity);
  });
}

function inventoryItem(
  id: string,
  product: { id: string; sku: string },
  branchId: string,
  overrides: Partial<InventoryItem> = {},
): InventoryItem {
  return {
    id,
    productId: product.id,
    sku: product.sku,
    branchId,
    availableQty: 20,
    committedQty: 2,
    onOrderQty: 0,
    updatedBy: 'synthetic_test',
    ...overrides,
  };
}

test('Batch 9 — forecasts use observed monthly sales, compare a rolling backtest, and withhold short or partial history', async () => {
  const source = await loadSyntheticDataset();
  const product = source.products.find((item) => item.sku === 'MFP-8500-PRO');
  assert.ok(product);
  const orders = monthlyOrders(product, 'branch_addis_hq', [1, 2, 3, 4, 5, 6]);
  orders.push(salesOrder('future-sale', product, 'branch_addis_hq', '2026-08-01', 100));
  orders.push(salesOrder('branch_addis_hq-2026-06-01', product, 'branch_addis_hq', '2026-06-01', 99));
  const result = buildDemandInventoryIntelligence(
    { ...source, products: [product], salesOrders: orders, inventory: [] },
    30,
    REFERENCE_DATE,
  );
  const forecast = result.products[0];
  assert.equal(forecast.historyMonths, 6);
  assert.equal(forecast.monthlyHistory.length, 6);
  assert.equal(forecast.monthlyHistory[5].actual, 6);
  assert.equal(forecast.predictedTotalUnits, 5);
  assert.equal(forecast.forecastMethod, 'Trailing 3-month average scaled to the selected day horizon');
  assert.equal(forecast.backtest?.observations.length, 3);
  assert.equal(forecast.trendDirection, 'increasing');
  assert.equal(forecast.seasonality, 'not-assessed');
  assert.equal(forecast.reliability, 'limited');
  assert.ok(result.provenance?.mappingWarnings?.some((warning) => warning.includes('Future-dated')));
  assert.ok(result.provenance?.mappingWarnings?.some((warning) => warning.includes('Duplicate sales row IDs')));

  const declining = buildDemandInventoryIntelligence(
    {
      ...source,
      products: [product],
      inventory: [],
      salesOrders: monthlyOrders(product, 'branch_addis_hq', [12, 10, 8, 6, 4, 2]),
    },
    30,
    REFERENCE_DATE,
  ).products[0];
  assert.equal(declining.trendDirection, 'declining');
  assert.equal(declining.predictedTotalUnits, 4);

  const shortHistory = runProductDemandForecast(
    product,
    orders.slice(0, 3),
    [],
    30,
  );
  assert.equal(shortHistory.predictedTotalUnits, null);
  assert.equal(shortHistory.reliability, 'unavailable');
  assert.match(shortHistory.reliabilityExplanation, /at least 6/i);

  const invalidRows = buildDemandInventoryIntelligence(
    {
      ...source,
      products: [product],
      inventory: [],
      salesOrders: [
        ...monthlyOrders(product, 'branch_addis_hq', [1, 2, 3, 4, 5, 6]),
        salesOrder('invalid-sale', product, 'branch_addis_hq', 'not-a-date', 100),
      ],
    },
    30,
    REFERENCE_DATE,
  );
  assert.equal(invalidRows.products[0].predictedTotalUnits, null);
  assert.ok(invalidRows.provenance?.mappingWarnings?.some((warning) => warning.includes('invalid or missing order dates')));

  const incompleteOrders = [
    ...monthlyOrders(product, 'branch_addis_hq', [1, 2], 2026, 1),
    ...monthlyOrders(product, 'branch_addis_hq', [4, 5, 6, 7], 2026, 4),
  ];
  const incomplete = buildDemandInventoryIntelligence(
    {
      ...source,
      products: [product],
      salesOrders: incompleteOrders,
      inventory: [],
      provenance: { ...source.provenance, partialDataset: true },
    },
    30,
    REFERENCE_DATE,
  ).products[0];
  assert.deepEqual(incomplete.missingPeriods, ['2026-03']);
  assert.equal(incomplete.predictedTotalUnits, null);
  assert.match(incomplete.reliabilityExplanation, /partial/i);
});

test('Batch 9 — zero-sales and repeated seasonal patterns are handled without fabricating observations', async () => {
  const source = await loadSyntheticDataset();
  const product = source.products.find((item) => item.sku === 'MFP-8500-PRO');
  assert.ok(product);

  const zeroDemand = buildDemandInventoryIntelligence(
    {
      ...source,
      products: [product],
      inventory: [],
      salesOrders: monthlyOrders(product, 'branch_addis_hq', [0, 0, 0, 0, 0, 0]),
    },
    30,
    REFERENCE_DATE,
  ).products[0];
  assert.equal(zeroDemand.predictedTotalUnits, 0);
  assert.equal(zeroDemand.backtest?.weightedAbsolutePercentageError, null);
  assert.equal(zeroDemand.trendDirection, 'stable');

  const seasonalQuantities = Array.from({ length: 36 }, (_, index) =>
    index % 12 === 3 ? 10 : 1,
  );
  const seasonal = buildDemandInventoryIntelligence(
    {
      ...source,
      products: [product],
      inventory: [],
      salesOrders: monthlyOrders(product, 'branch_addis_hq', seasonalQuantities, 2024, 1),
    },
    30,
    '2026-12-31',
  ).products[0];
  assert.equal(seasonal.seasonality, 'possible-recurring-pattern');
  assert.equal(seasonal.historyMonths, 36);
  assert.ok(seasonal.predictedTotalUnits !== null);
});

test('Batch 9 — inventory alerts use branch-specific sales coverage, recorded policy, and observed stock', async () => {
  const source = await loadSyntheticDataset();
  const product = source.products.find((item) => item.sku === 'MFP-8500-PRO');
  assert.ok(product);
  const orders = [
    ...monthlyOrders(product, 'branch_addis_hq', [3, 4, 5, 6, 7, 8]),
    ...monthlyOrders(product, 'branch_adama', [4, 4, 4, 0], 2026, 1),
    ...monthlyOrders(product, 'branch_hawassa', [0, 0, 0, 0, 0, 1]),
  ];
  const inventory = [
    inventoryItem('zero-stock', product, 'branch_addis_hq', { availableQty: 0 }),
    inventoryItem('slow', product, 'branch_adama', { availableQty: 12 }),
    inventoryItem('high-cover', product, 'branch_hawassa', { availableQty: 20 }),
    inventoryItem('no-local-history', product, 'branch_bahirdar', { availableQty: 12 }),
    inventoryItem('below-policy', product, 'branch_addis_hq', {
      availableQty: 6,
      committedQty: 0,
      reorderPoint: 7,
      safetyStock: 2,
      maxStockLevel: 30,
    }),
  ];
  const result = buildDemandInventoryIntelligence(
    { ...source, products: [product], salesOrders: orders, inventory },
    30,
    REFERENCE_DATE,
  );
  const statusById = new Map(
    result.inventoryPositions.map((position) => [position.inventoryId, position]),
  );
  assert.equal(statusById.get('zero-stock')?.status, 'potential-shortage');
  assert.equal(statusById.get('below-policy')?.status, 'potential-shortage');
  assert.equal(statusById.get('below-policy')?.maxStockLevel, 30);
  assert.equal(statusById.get('below-policy')?.excessUnits, 0);
  assert.equal(statusById.get('slow')?.status, 'slow-moving');
  assert.equal(statusById.get('high-cover')?.status, 'high-stock-cover');
  assert.equal(statusById.get('no-local-history')?.status, 'insufficient-data');
  assert.equal(statusById.get('no-local-history')?.dailySalesVelocity, null);
});

test('Batch 9 — server endpoint enforces authorization, branch scope, validation, provenance, and financial minimization', async () => {
  resetServerAuthStateForTests();
  const tokenMap = new Map<string, VerifiedTokenClaims>([
    ['token-warehouse', { uid: 'uid_warehouse', email: 'warehouse@amu.example', email_verified: true }],
  ]);
  setServerUserAssignment({
    uid: 'uid_warehouse',
    email: 'warehouse@amu.example',
    role: EnterpriseRole.WAREHOUSE_OFFICER,
    branchId: 'branch_adama',
    allowedBranchIds: ['branch_adama'],
    actorUid: 'uid_admin',
  });
  const authMiddleware = buildRequireAuth(async (token) => {
    const claims = tokenMap.get(token);
    if (!claims) throw new Error('Invalid test token');
    return claims;
  });
  const app = express();
  app.use(express.json());
  registerSecuredApiRoutes(app, {
    authMiddleware,
    dataSource: new SyntheticDemoDomainDataSource(),
  });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const headers = { Authorization: 'Bearer token-warehouse' };

  try {
    const unauthenticated = await fetch(`${baseUrl}/api/analytics/demand-inventory`);
    assert.equal(unauthenticated.status, 401);

    const invalidHorizon = await fetch(
      `${baseUrl}/api/analytics/demand-inventory?horizonDays=12`,
      { headers },
    );
    assert.equal(invalidHorizon.status, 400);

    const forbidden = await fetch(
      `${baseUrl}/api/analytics/demand-inventory?branchId=branch_hawassa`,
      { headers },
    );
    assert.equal(forbidden.status, 403);

    const response = await fetch(
      `${baseUrl}/api/analytics/demand-inventory?horizonDays=30`,
      { headers },
    );
    assert.equal(response.status, 200);
    const payload = await response.json() as {
      provenance: { isSynthetic: boolean };
      summary: { productCount: number };
      inventoryPositions: Array<{ branchId: string; dailySalesVelocity: number | null }>;
    };
    assert.equal(payload.provenance.isSynthetic, true);
    assert.ok(payload.summary.productCount > 0);
    assert.ok(payload.inventoryPositions.every((position) => position.branchId === 'branch_adama'));
    assert.equal(JSON.stringify(payload).includes('stockValue'), false);
    assert.equal(JSON.stringify(payload).includes('costPrice'), false);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
