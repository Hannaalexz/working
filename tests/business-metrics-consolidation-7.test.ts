import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import express from 'express';
import {
  BUSINESS_METRIC_DEFINITIONS,
  computeEnterpriseMetricsSummary,
  getMetricDefinitionsByCategory,
} from '../src/engines/businessMetrics.ts';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  buildRequireAuth,
  resetServerAuthStateForTests,
  setServerUserAssignment,
  type VerifiedTokenClaims,
} from '../src/server/authMiddleware.ts';
import { defaultDomainDataSource } from '../src/server/domainDataSource.ts';
import { EnterpriseRole, ROLE_PERMISSIONS } from '../src/types/enterprise.ts';

process.env.AMU_SKIP_SERVER_LISTEN = '1';
const { registerAuthAndWorkspaceRoutes, registerSecuredApiRoutes } = await import('../server.ts');

test('Batch 7 — canonical metric definitions cover Sales, Customers, Inventory, and Products completely', () => {
  for (const cat of ['Sales', 'Customers', 'Inventory', 'Products'] as const) {
    const defs = getMetricDefinitionsByCategory(cat);
    assert.ok(defs.length >= 3, `Expected at least 3 definitions for ${cat}`);
    for (const def of defs) {
      assert.ok(def.businessMeaning.trim().length > 10);
      assert.ok(def.sourceFields.length > 0);
      assert.ok(def.calculation.trim().length > 5);
      assert.ok(def.timePeriod.trim().length > 3);
      assert.ok(def.missingDataBehavior.trim().length > 5);
    }
  }
  assert.equal(getMetricDefinitionsByCategory().length, BUSINESS_METRIC_DEFINITIONS.length);
});

test('Batch 7 — computeEnterpriseMetricsSummary computes accurate deterministic metrics and enforces cost redaction', async () => {
  const rawDataset = await defaultDomainDataSource.loadDomainDataset({
    uid: 'uid_test_admin',
    email: BOOTSTRAP_ADMIN_EMAIL,
    emailVerified: true,
    displayName: 'Test Admin',
    role: EnterpriseRole.SYSTEM_ADMIN,
    branchId: 'branch_addis_hq',
    allowedBranchIds: ['branch_addis_hq', 'branch_adama', 'branch_hawassa', 'branch_bahirdar'],
    allowAllBranches: true,
    active: true,
    permissions: ROLE_PERMISSIONS[EnterpriseRole.SYSTEM_ADMIN],
  });

  const fullSummary = computeEnterpriseMetricsSummary(
    rawDataset,
    ROLE_PERMISSIONS[EnterpriseRole.FINANCE_OFFICER],
    '2026-12-12',
  );

  assert.equal(fullSummary.provenance.isSynthetic, true);
  assert.equal(fullSummary.sales.orderCount, rawDataset.salesOrders.length);
  assert.ok(fullSummary.sales.revenue > 0);
  assert.ok(fullSummary.sales.averageOrderValue !== null);
  assert.equal(fullSummary.sales.trendStatus, 'sufficient');
  assert.ok(fullSummary.sales.revenueTrend.length >= 2);
  // Ensure chronological order of YYYY-MM buckets without fabricated gaps
  for (let i = 1; i < fullSummary.sales.revenueTrend.length; i++) {
    assert.ok(
      fullSummary.sales.revenueTrend[i - 1].period < fullSummary.sales.revenueTrend[i].period,
      'Revenue trend periods must be strictly ascending',
    );
  }
  assert.ok(fullSummary.customers.repeatCustomers >= 1);
  assert.ok(fullSummary.inventory.stockValuation !== null && fullSummary.inventory.stockValuation > 0);
  assert.equal(fullSummary.inventory.costsRedacted, false);
  assert.ok(fullSummary.products.bestSellingProducts.length > 0);

  // Role without viewCostsAndMargins must have cost valuations nullified
  const redactedSummary = computeEnterpriseMetricsSummary(
    rawDataset,
    ROLE_PERMISSIONS[EnterpriseRole.SALES_REP],
    '2026-12-12',
  );
  assert.equal(redactedSummary.inventory.costsRedacted, true);
  assert.equal(redactedSummary.inventory.stockValuation, null);
  assert.equal(redactedSummary.inventory.excessCapital, null);
});

test('Batch 7 — computeEnterpriseMetricsSummary handles empty/single-month/undated records without fabricating trends', () => {
  const emptySummary = computeEnterpriseMetricsSummary(
    {
      products: [],
      inventory: [],
      customers: [],
      quotations: [],
      salesOrders: [],
      assets: [],
      serviceRecords: [],
    },
    ROLE_PERMISSIONS[EnterpriseRole.AUDITOR],
    '2026-12-12',
  );

  assert.equal(emptySummary.sales.revenue, 0);
  assert.equal(emptySummary.sales.averageOrderValue, null);
  assert.equal(emptySummary.sales.quotationConversionPct, null);
  assert.equal(emptySummary.sales.revenueTrend.length, 0);
  assert.equal(emptySummary.sales.trendStatus, 'insufficient-history');
  assert.equal(emptySummary.customers.averagePurchaseFrequencyDays, null);

  const singleMonthSummary = computeEnterpriseMetricsSummary(
    {
      products: [],
      inventory: [],
      customers: [],
      quotations: [],
      salesOrders: [
        {
          id: 'so_1',
          orderNumber: 'SO-1',
          customerId: 'c_1',
          customerName: 'Alpha Co',
          branchId: 'branch_addis_hq',
          productId: 'p_1',
          sku: 'SKU-1',
          quantity: 1,
          totalAmount: 1500,
          orderDate: '2026-12-01',
          createdByUid: 'u1',
        },
        {
          id: 'so_2',
          orderNumber: 'SO-2',
          customerId: 'c_1',
          customerName: 'Alpha Co',
          branchId: 'branch_addis_hq',
          productId: 'p_1',
          sku: 'SKU-1',
          quantity: 1,
          totalAmount: 500,
          orderDate: 'bad-date',
          createdByUid: 'u1',
        },
      ],
      assets: [],
      serviceRecords: [],
    },
    ROLE_PERMISSIONS[EnterpriseRole.AUDITOR],
    '2026-12-12',
  );

  assert.equal(singleMonthSummary.sales.revenue, 2000);
  assert.equal(singleMonthSummary.sales.revenueTrend.length, 1);
  assert.equal(singleMonthSummary.sales.trendStatus, 'insufficient-history');
  assert.ok(
    singleMonthSummary.provenance.missingDataWarnings.some((w) => w.includes('lack valid ISO orderDate')),
  );
  assert.ok(
    singleMonthSummary.provenance.missingDataWarnings.some((w) => w.includes('Fewer than 2 distinct months')),
  );
});

test('Batch 7 — GET /api/analytics/summary enforces auth, branch isolation, and cost redaction', async () => {
  resetServerAuthStateForTests();

  const tokenMap = new Map<string, VerifiedTokenClaims>([
    [
      'token-sales-adama',
      { uid: 'uid_sales_adama', email: 'adama.sales@amu.example', email_verified: true, name: 'Adama Sales' },
    ],
    [
      'token-finance',
      { uid: 'uid_fin', email: 'fin@amu.example', email_verified: true, name: 'Finance Officer' },
    ],
  ]);

  setServerUserAssignment({
    uid: 'uid_sales_adama',
    email: 'adama.sales@amu.example',
    role: EnterpriseRole.SALES_REP,
    branchId: 'branch_adama',
    allowedBranchIds: ['branch_adama'],
    actorUid: 'uid_admin',
  });
  setServerUserAssignment({
    uid: 'uid_fin',
    email: 'fin@amu.example',
    role: EnterpriseRole.FINANCE_OFFICER,
    actorUid: 'uid_admin',
  });

  const testRequireAuth = buildRequireAuth(async (token) => {
    const claims = tokenMap.get(token);
    if (!claims) throw new Error('Invalid test token');
    return claims;
  });

  const app = express();
  app.use(express.json());
  registerAuthAndWorkspaceRoutes(app, {
    authMiddleware: testRequireAuth,
    dataSource: defaultDomainDataSource,
  });
  registerSecuredApiRoutes(app, {
    authMiddleware: testRequireAuth,
    dataSource: defaultDomainDataSource,
  });

  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Unauthenticated rejected
    const unauthRes = await fetch(`${baseUrl}/api/analytics/summary`);
    assert.equal(unauthRes.status, 401);

    // Branch-scoped Sales Rep denied cross-branch request
    const deniedRes = await fetch(`${baseUrl}/api/analytics/summary?branchId=branch_bahirdar`, {
      headers: { Authorization: 'Bearer token-sales-adama' },
    });
    assert.equal(deniedRes.status, 403);

    // Allowed branch succeeds with cost redaction intact
    const salesRes = await fetch(`${baseUrl}/api/analytics/summary?branchId=branch_adama`, {
      headers: { Authorization: 'Bearer token-sales-adama' },
    });
    assert.equal(salesRes.status, 200);
    const salesBody = (await salesRes.json()) as {
      branchScope: string;
      summary: ReturnType<typeof computeEnterpriseMetricsSummary>;
    };
    assert.equal(salesBody.branchScope, 'branch_adama');
    assert.equal(salesBody.summary.inventory.costsRedacted, true);
    assert.equal(salesBody.summary.inventory.stockValuation, null);

    // Finance Officer gets valuation & full branch access
    const finRes = await fetch(`${baseUrl}/api/analytics/summary`, {
      headers: { Authorization: 'Bearer token-finance' },
    });
    assert.equal(finRes.status, 200);
    const finBody = (await finRes.json()) as {
      summary: ReturnType<typeof computeEnterpriseMetricsSummary>;
    };
    assert.equal(finBody.summary.inventory.costsRedacted, false);
    assert.ok((finBody.summary.inventory.stockValuation ?? 0) > 0);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});

test('Batch 7 — static source audit confirms AMU branding and unified light shell', () => {
  const root = process.cwd();
  const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('AMU Sales Intelligence Platform'));
  assert.ok(!/meridian/i.test(indexHtml), 'index.html must not contain legacy Meridian branding');

  const appTsx = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  assert.ok(!appTsx.includes('bg-slate-950'), 'App shell must not use dark slate-950 background');
  assert.ok(
    !appTsx.includes('aside className="hidden lg:flex lg:flex-col w-64 bg-slate-900'),
    'Sidebar must use light surface',
  );

  const metricsTs = fs.readFileSync(path.join(root, 'src/engines/businessMetrics.ts'), 'utf8');
  assert.ok(!/\bALTA\b/.test(metricsTs));
  assert.ok(!/meridian/i.test(metricsTs));
});
