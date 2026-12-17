import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import express from 'express';
import {
  buildCustomerIntelligence,
  filterCustomerIntelligenceForPermissions,
} from '../src/engines/customerIntelligence.ts';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  buildRequireAuth,
  resetServerAuthStateForTests,
  setServerUserAssignment,
  type VerifiedTokenClaims,
} from '../src/server/authMiddleware.ts';
import { SyntheticDemoDomainDataSource } from '../src/server/domainDataSource.ts';
import { EnterpriseRole, ROLE_PERMISSIONS } from '../src/types/enterprise.ts';
import type { SalesOrder } from '../src/types/enterprise.ts';

process.env.AMU_SKIP_SERVER_LISTEN = '1';
const { registerAuthAndWorkspaceRoutes, registerSecuredApiRoutes } = await import('../server.ts');

async function loadSyntheticDataset() {
  return new SyntheticDemoDomainDataSource().loadDomainDataset({
    uid: 'uid_customer_intelligence_test',
    email: BOOTSTRAP_ADMIN_EMAIL,
    emailVerified: true,
    displayName: 'Customer Intelligence Test',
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
  orderNumber: string,
  customerId: string,
  product: { id: string; sku: string; name: string },
  orderDate: string,
  totalAmount: number,
): SalesOrder {
  return {
    id,
    orderNumber,
    customerId,
    customerName: 'Demo Tech Institute',
    branchId: 'branch_addis_hq',
    productId: product.id,
    sku: product.sku,
    quantity: 1,
    totalAmount,
    orderDate,
    createdByUid: 'synthetic_test',
  };
}

test('Batch 8 — customer intelligence uses distinct observed orders and explains retention/replenishment evidence', async () => {
  const source = await loadSyntheticDataset();
  const customer = source.customers.find((item) => item.id === 'cust_demo_uni');
  const printer = source.products.find((item) => item.sku === 'MFP-8500-PRO');
  const toner = source.products.find((item) => item.sku === 'TNR-8500-BLK');
  assert.ok(customer && printer && toner);

  const sourceOrders = [
    salesOrder('test-so-1-printer', 'TEST-SO-1', customer.id, printer, '2026-01-01', 100),
    salesOrder('test-so-1-toner', 'TEST-SO-1', customer.id, toner, '2026-01-01', 50),
    salesOrder('test-so-2-printer', 'TEST-SO-2', customer.id, printer, '2026-02-01', 100),
    salesOrder('test-so-2-toner', 'TEST-SO-2', customer.id, toner, '2026-02-01', 50),
    salesOrder('test-so-3-printer', 'TEST-SO-3', customer.id, printer, '2026-05-01', 100),
    salesOrder('test-so-3-toner', 'TEST-SO-3', customer.id, toner, '2026-05-01', 50),
    salesOrder('test-so-duplicate', 'TEST-SO-3', customer.id, toner, '2026-05-01', 50),
    salesOrder('test-so-future', 'TEST-SO-4', customer.id, toner, '2027-01-01', 500),
  ];
  const result = buildCustomerIntelligence(
    {
      ...source,
      customers: [customer],
      salesOrders: sourceOrders,
      assets: [],
      serviceRecords: [],
    },
    '2026-06-15',
  );

  const profile = result.profiles[0];
  assert.equal(profile.purchaseCount, 3);
  assert.equal(profile.totalObservedRevenue, 450);
  assert.equal(profile.averageOrderValue, 150);
  assert.equal(profile.retentionClassification, 'declining');
  assert.match(profile.retentionExplanation, /45 days ago/);
  assert.equal(profile.purchaseHistory.length, 3);
  assert.ok(
    result.provenance.mappingWarnings?.some((warning) => warning.includes('Duplicate sales-order lines')),
  );
  assert.ok(
    result.provenance.mappingWarnings?.some((warning) => warning.includes('Future-dated')),
  );

  const replenishment = result.replenishmentRecommendations.find(
    (recommendation) => recommendation.productSku === toner.sku,
  );
  assert.ok(replenishment);
  assert.equal(replenishment.purchaseCount, 3);
  assert.equal(replenishment.daysUntilExpected, 15);
  assert.match(replenishment.evidence, /distinct order/);
  assert.match(replenishment.compatibilityEvidence, /Catalog compatibility/);

  assert.ok(
    result.opportunities.some(
      (opportunity) =>
        opportunity.customerId === customer.id &&
        opportunity.sourceProductSku === printer.sku &&
        opportunity.suggestedProductSku === 'KIT-MNT-850',
    ),
  );
});

test('Batch 8 — insufficient, missing, and empty history never fabricate revenue or cadence', async () => {
  const source = await loadSyntheticDataset();
  const customer = source.customers.find((item) => item.id === 'cust_demo_uni');
  const printer = source.products.find((item) => item.sku === 'MFP-8500-PRO');
  assert.ok(customer && printer);

  const singleOrder = salesOrder(
    'test-single',
    'TEST-SINGLE',
    customer.id,
    printer,
    '2026-06-01',
    Number.NaN,
  );
  const singleResult = buildCustomerIntelligence(
    {
      ...source,
      customers: [customer],
      salesOrders: [singleOrder],
      assets: [],
      serviceRecords: [],
    },
    '2026-06-15',
  );
  assert.equal(singleResult.profiles[0].retentionClassification, 'insufficient-history');
  assert.equal(singleResult.profiles[0].purchaseFrequencyDays, null);
  assert.equal(singleResult.profiles[0].totalObservedRevenue, null);
  assert.equal(singleResult.summary.totalObservedRevenue, null);
  assert.equal(singleResult.replenishmentRecommendations.length, 0);

  const noHistoryResult = buildCustomerIntelligence(
    {
      ...source,
      customers: [customer],
      salesOrders: [],
      assets: [],
      serviceRecords: [],
    },
    '2026-06-15',
  );
  assert.equal(noHistoryResult.profiles[0].totalObservedRevenue, 0);
  assert.equal(noHistoryResult.profiles[0].averageOrderValue, null);
  assert.equal(noHistoryResult.profiles[0].retentionClassification, 'insufficient-history');

  const emptyResult = buildCustomerIntelligence(
    {
      ...source,
      customers: [],
      salesOrders: [],
      assets: [],
      serviceRecords: [],
    },
    '2026-06-15',
  );
  assert.equal(emptyResult.summary.customerCount, 0);
  assert.equal(emptyResult.summary.repeatCustomerRatePct, null);
  assert.equal(emptyResult.summary.totalObservedRevenue, 0);
  assert.deepEqual(emptyResult.profiles, []);
});

test('Batch 8 — role filtering removes customer PII and financial details while preserving non-sensitive history', async () => {
  const source = await loadSyntheticDataset();
  const customer = source.customers.find((item) => item.id === 'cust_demo_uni');
  const printer = source.products.find((item) => item.sku === 'MFP-8500-PRO');
  assert.ok(customer && printer);
  const result = buildCustomerIntelligence(
    {
      ...source,
      customers: [customer],
      salesOrders: [
        salesOrder('test-redaction', 'TEST-REDACTION', customer.id, printer, '2026-06-01', 100),
      ],
      assets: [],
      serviceRecords: [],
    },
    '2026-06-15',
  );

  const redacted = filterCustomerIntelligenceForPermissions(result, {
    ...ROLE_PERMISSIONS[EnterpriseRole.SALES_REP],
    viewCustomerPii: false,
    viewCostsAndMargins: false,
  });
  assert.equal('contact' in redacted.profiles[0], false);
  assert.equal('totalObservedRevenue' in redacted.profiles[0], false);
  assert.equal('averageOrderValue' in redacted.profiles[0], false);
  assert.equal('totalObservedRevenue' in redacted.summary, false);
  assert.equal('observedRevenue' in redacted.profiles[0].purchaseHistory[0], false);
  assert.equal('observedRevenue' in redacted.profiles[0].purchaseHistory[0].items[0], false);
  assert.equal(redacted.profiles[0].purchaseHistory[0].items[0].sku, printer.sku);
});

test('Batch 8 — customer-intelligence API applies auth, branch isolation, and per-session redactions', async () => {
  resetServerAuthStateForTests();
  const tokenMap = new Map<string, VerifiedTokenClaims>([
    ['token-adama', { uid: 'uid_adama', email: 'adama@amu.example', email_verified: true }],
    ['token-hawassa', { uid: 'uid_hawassa', email: 'hawassa@amu.example', email_verified: true }],
  ]);
  setServerUserAssignment({
    uid: 'uid_adama',
    email: 'adama@amu.example',
    role: EnterpriseRole.WAREHOUSE_OFFICER,
    branchId: 'branch_adama',
    allowedBranchIds: ['branch_adama'],
    actorUid: 'uid_admin',
  });
  setServerUserAssignment({
    uid: 'uid_hawassa',
    email: 'hawassa@amu.example',
    role: EnterpriseRole.WAREHOUSE_OFFICER,
    branchId: 'branch_hawassa',
    allowedBranchIds: ['branch_hawassa'],
    actorUid: 'uid_admin',
  });

  const authMiddleware = buildRequireAuth(async (token) => {
    const claims = tokenMap.get(token);
    if (!claims) throw new Error('Invalid test token');
    return claims;
  });
  const app = express();
  app.use(express.json());
  registerAuthAndWorkspaceRoutes(app, { authMiddleware, dataSource: new SyntheticDemoDomainDataSource() });
  registerSecuredApiRoutes(app, { authMiddleware, dataSource: new SyntheticDemoDomainDataSource() });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    const unauthenticated = await fetch(`${baseUrl}/api/customer-intelligence`);
    assert.equal(unauthenticated.status, 401);

    const forbidden = await fetch(
      `${baseUrl}/api/customer-intelligence?branchId=branch_hawassa`,
      { headers: { Authorization: 'Bearer token-adama' } },
    );
    assert.equal(forbidden.status, 403);

    const [adamaResponse, hawassaResponse] = await Promise.all([
      fetch(`${baseUrl}/api/customer-intelligence`, {
        headers: { Authorization: 'Bearer token-adama' },
      }),
      fetch(`${baseUrl}/api/customer-intelligence`, {
        headers: { Authorization: 'Bearer token-hawassa' },
      }),
    ]);
    assert.equal(adamaResponse.status, 200);
    assert.equal(hawassaResponse.status, 200);
    const [adama, hawassa] = await Promise.all([
      adamaResponse.json() as Promise<{
        profiles: Array<{ branchId: string; contact?: unknown; totalObservedRevenue?: unknown }>;
        redactions: { customerPiiRedacted: boolean; customerFinancialsRedacted: boolean };
      }>,
      hawassaResponse.json() as Promise<{
        profiles: Array<{ branchId: string; contact?: unknown; totalObservedRevenue?: unknown }>;
        redactions: { customerPiiRedacted: boolean; customerFinancialsRedacted: boolean };
      }>,
    ]);
    assert.ok(adama.profiles.length > 0);
    assert.ok(hawassa.profiles.length > 0);
    assert.ok(adama.profiles.every((profile) => profile.branchId === 'branch_adama'));
    assert.ok(hawassa.profiles.every((profile) => profile.branchId === 'branch_hawassa'));
    assert.equal(adama.redactions.customerPiiRedacted, true);
    assert.equal(adama.redactions.customerFinancialsRedacted, true);
    assert.equal(hawassa.redactions.customerPiiRedacted, true);
    assert.equal(hawassa.redactions.customerFinancialsRedacted, true);
    assert.equal('contact' in (adama.profiles[0] ?? {}), false);
    assert.equal('totalObservedRevenue' in (adama.profiles[0] ?? {}), false);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
