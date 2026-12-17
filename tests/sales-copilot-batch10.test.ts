import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import express from 'express';
import {
  buildCustomerIntelligence,
  buildSalesCopilotOpportunities,
} from '../src/engines/customerIntelligence.ts';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  buildRequireAuth,
  resetServerAuthStateForTests,
  setServerUserAssignment,
  type VerifiedTokenClaims,
} from '../src/server/authMiddleware.ts';
import { SyntheticDemoDomainDataSource } from '../src/server/domainDataSource.ts';
import { EnterpriseRole } from '../src/types/enterprise.ts';

process.env.AMU_SKIP_SERVER_LISTEN = '1';
const { registerSecuredApiRoutes } = await import('../server.ts');

test('Batch 10 — opportunity prioritization is explainable and does not invent commercial values', async () => {
  const dataset = await new SyntheticDemoDomainDataSource().loadDomainDataset({
    uid: 'uid_sales_test',
    email: BOOTSTRAP_ADMIN_EMAIL,
    emailVerified: true,
    displayName: 'Sales Test',
    role: EnterpriseRole.SYSTEM_ADMIN,
    branchId: 'branch_addis_hq',
    allowedBranchIds: [],
    allowAllBranches: true,
    active: true,
  } as never);

  const intelligence = buildCustomerIntelligence(dataset);
  const opportunities = buildSalesCopilotOpportunities(intelligence);
  assert.ok(Array.isArray(opportunities));
  for (const opportunity of opportunities) {
    assert.equal(opportunity.advisoryOnly, true);
    assert.ok(opportunity.customerId);
    assert.ok(opportunity.customerName);
    assert.ok(opportunity.branchId);
    assert.ok(opportunity.relevantProductSku);
    assert.ok(opportunity.recommendedNextAction);
    assert.ok(Array.isArray(opportunity.evidence));
    assert.ok(Array.isArray(opportunity.missingInformation));
  }
  const serialized = JSON.stringify(opportunities);
  assert.equal(serialized.includes('dealValue'), false);
  assert.equal(serialized.includes('conversionProbability'), false);
});

test('Batch 10 — server quotation drafts validate scope, quantities, pricing policy, and draft boundaries', async () => {
  resetServerAuthStateForTests();
  const tokenMap = new Map<string, VerifiedTokenClaims>([
    ['token-sales', { uid: 'uid_sales_rep', email: 'sales.rep@amu.example', email_verified: true }],
  ]);
  setServerUserAssignment({
    uid: 'uid_sales_rep',
    email: 'sales.rep@amu.example',
    role: EnterpriseRole.SALES_REP,
    branchId: 'branch_addis_hq',
    allowedBranchIds: ['branch_addis_hq'],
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
  const routePaths = (app as unknown as {
    _router?: { stack: Array<{ route?: { path?: string } }> };
  })._router?.stack.map((layer) => layer.route?.path).filter(Boolean) ?? [];
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const headers = { Authorization: 'Bearer token-sales', 'Content-Type': 'application/json' };

  try {
    const unauthorized = await fetch(`${baseUrl}/api/sales-copilot/quotation-draft`, {
      method: 'POST',
      headers,
    });
    assert.equal(unauthorized.status, 400);

    const invalidQuantity = await fetch(`${baseUrl}/api/sales-copilot/quotation-draft`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customerId: 'cust_demo_bank',
        branchId: 'branch_addis_hq',
        items: [{ productId: 'prod_mfp_5200', quantity: 0 }],
        discountPct: 5,
      }),
    });
    assert.equal(invalidQuantity.status, 400);

    const crossBranch = await fetch(`${baseUrl}/api/sales-copilot/quotation-draft`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customerId: 'cust_adama',
        branchId: 'branch_adama',
        items: [{ sku: 'MFP-5200-NET', quantity: 1 }],
      }),
    });
    assert.equal(crossBranch.status, 403);

    const validDraft = await fetch(`${baseUrl}/api/sales-copilot/quotation-draft`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customerId: 'cust_demo_bank',
        branchId: 'branch_addis_hq',
        items: [{ sku: 'MFP-5200-NET', quantity: 2 }],
        discountPct: 5,
        deliveryFee: 100,
        paymentTerms: 'Net 30',
      }),
    });
    assert.equal(validDraft.status, 201);
    const draft = await validDraft.json() as {
      advisoryOnly: boolean;
      officialSystemOfRecord: string;
      status: string;
      items: Array<{ quantity: number }>;
    };
    assert.equal(draft.advisoryOnly, true);
    assert.equal(draft.officialSystemOfRecord, 'Odoo 18');
    assert.equal(draft.status, 'Draft');
    assert.equal(draft.items[0]?.quantity, 2);

    const opportunities = await fetch(
      `${baseUrl}/api/sales-copilot/opportunities?branchId=branch_addis_hq`,
      { headers: { Authorization: 'Bearer token-sales' } },
    );
    if (opportunities.status !== 200) {
      throw new Error(
        `Opportunities returned ${opportunities.status}: ${await opportunities.text()} | registered routes: ${routePaths.join(', ')}`,
      );
    }
    const payload = await opportunities.json() as {
      advisoryOnly: boolean;
      opportunities: Array<{ branchId: string }>;
    };
    assert.equal(payload.advisoryOnly, true);
    assert.ok(payload.opportunities.every((item) => item.branchId === 'branch_addis_hq'));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
