import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiRequestError, createAuthenticatedApiClient } from '../src/lib/apiClient.ts';
import {
  fetchServerAuthContextWithClient,
  loadWorkspacePayloadWithClient,
} from '../src/services/workspaceApi.ts';
import { analyzeInventoryItem } from '../src/engines/forecasting.ts';
import {
  calculateQuotationDeterministic,
  evaluateAssetLifecycle,
} from '../src/engines/pricingAndAssets.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type Asset,
  type AuthContext,
  type FilteredProduct,
  type FilteredServiceRecord,
  type FilteredWorkspacePayload,
  type InventoryItem,
} from '../src/types/enterprise.ts';

test('authFetch attaches Bearer token, retries once on 401 with token refresh, and sends no role headers', async () => {
  const seenHeaders: Array<Headers> = [];
  const refreshCalls: boolean[] = [];
  let attempt = 0;

  const client = createAuthenticatedApiClient(
    {
      waitForReady: async () => {},
      hasUser: () => true,
      getIdToken: async (forceRefresh = false) => {
        refreshCalls.push(forceRefresh);
        return forceRefresh ? 'fresh-firebase-id-token' : 'stale-firebase-id-token';
      },
    },
    async (_input, init) => {
      seenHeaders.push(new Headers(init?.headers));
      attempt += 1;
      if (attempt === 1) {
        return new Response(JSON.stringify({ error: 'Token expired' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  );

  const data = await client.apiRequestJson<{ ok: boolean }>('/api/auth/me');
  assert.equal(data.ok, true);
  assert.deepEqual(refreshCalls, [false, true]);
  assert.equal(seenHeaders[0].get('Authorization'), 'Bearer stale-firebase-id-token');
  assert.equal(seenHeaders[1].get('Authorization'), 'Bearer fresh-firebase-id-token');
  assert.equal(seenHeaders[0].has('x-user-role'), false);
  assert.equal(seenHeaders[0].has('x-permissions'), false);
});

test('apiRequestJson surfaces clean ApiRequestError for 400, 401, 403, 404, 429, and 500 without leaking tokens', async () => {
  const secretToken = 'super-secret-id-token-value-12345';
  const statuses = [400, 401, 403, 404, 429, 500];

  for (const status of statuses) {
    const client = createAuthenticatedApiClient(
      {
        waitForReady: async () => {},
        hasUser: () => true,
        getIdToken: async () => secretToken,
      },
      async () =>
        new Response(JSON.stringify({ error: `Server message for ${status}` }), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
    );

    await assert.rejects(
      () => client.apiRequestJson('/api/workspace'),
      (err: unknown) => {
        assert(err instanceof ApiRequestError);
        assert.equal(err.status, status);
        assert.equal(err.message.includes(secretToken), false);
        assert.equal(err.message, `Server message for ${status}`);
        return true;
      },
    );
  }
});

test('apiRequestJson fails cleanly with 401 when no user is signed in', async () => {
  const client = createAuthenticatedApiClient({
    waitForReady: async () => {},
    hasUser: () => false,
    getIdToken: async () => '',
  });

  await assert.rejects(
    () => client.apiRequestJson('/api/auth/me'),
    (err: unknown) => {
      assert(err instanceof ApiRequestError);
      assert.equal(err.status, 401);
      assert.equal(err.code, 'UNAUTHENTICATED');
      return true;
    },
  );
});

test('fetchServerAuthContextWithClient and loadWorkspacePayloadWithClient hit /api/auth/me and /api/workspace', async () => {
  const calledUrls: string[] = [];
  const expectedAuth: AuthContext = {
    uid: 'user_rep_1',
    email: 'rep@amu.example',
    emailVerified: true,
    displayName: 'Sales Rep',
    role: EnterpriseRole.SALES_REP,
    branchId: 'branch_adama',
    allowedBranchIds: ['branch_adama'],
    allowAllBranches: false,
    active: true,
    permissions: ROLE_PERMISSIONS[EnterpriseRole.SALES_REP],
  };

  const expectedPayload: FilteredWorkspacePayload = {
    provenance: {
      source: 'synthetic-demo',
      isSynthetic: true,
      authoritativeForBusinessOps: false,
      label: 'AMU Synthetic Development Dataset',
      note: 'Demo dataset only.',
    },
    viewer: {
      uid: expectedAuth.uid,
      role: expectedAuth.role,
      branchId: expectedAuth.branchId,
      allowedBranchIds: expectedAuth.allowedBranchIds,
      allowAllBranches: expectedAuth.allowAllBranches,
      permissions: expectedAuth.permissions,
    },
    redactions: {
      costsAndMarginsRedacted: true,
      customerPiiRedacted: false,
      serviceCostsRedacted: true,
      integrationEndpointsRedacted: true,
    },
    branches: [
      {
        id: 'branch_adama',
        name: 'AMU Demo — Adama Regional Hub',
        city: 'Adama',
        warehouseCode: 'DEMO-ADM-02',
        managerName: 'Manager',
      },
    ],
    products: [],
    inventory: [],
    purchaseOrders: [],
    customers: [],
    quotations: [],
    salesOrders: [],
    replenishmentOpportunities: [],
    assets: [],
    serviceRecords: [],
    knowledgeDocs: [],
    integrations: [],
  };

  const client = createAuthenticatedApiClient(
    {
      waitForReady: async () => {},
      hasUser: () => true,
      getIdToken: async () => 'valid-token',
    },
    async (input) => {
      calledUrls.push(String(input));
      if (input === '/api/auth/me') {
        return new Response(JSON.stringify({ authContext: expectedAuth }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(expectedPayload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  );

  const authCtx = await fetchServerAuthContextWithClient(client.apiRequestJson);
  assert.equal(authCtx.role, EnterpriseRole.SALES_REP);
  assert.deepEqual(authCtx.allowedBranchIds, ['branch_adama']);
  assert.equal(authCtx.allowAllBranches, false);

  const workspace = await loadWorkspacePayloadWithClient(client.apiRequestJson, 'branch_adama');
  assert.equal(workspace.provenance.isSynthetic, true);
  assert.equal(workspace.branches.length, 1);
  assert.deepEqual(calledUrls, ['/api/auth/me', '/api/workspace?branchId=branch_adama']);
});

test('client deterministic engines omit cost/margin totals cleanly when restricted fields are redacted', () => {
  const redactedProduct: FilteredProduct = {
    id: 'prod_1',
    sku: 'MFP-5200-NET',
    name: 'WorkStream MFP 5200dtn',
    brand: 'HP',
    model: 'M528',
    category: 'Multifunction Printer',
    sellingPrice: 1890,
    maxDiscountPct: 10,
    warrantyMonths: 24,
    supplierName: 'HP Enterprise Supply',
    specsSummary: '43 ppm',
    active: true,
  };

  const invItem: InventoryItem = {
    id: 'inv_1',
    productId: 'prod_1',
    sku: 'MFP-5200-NET',
    branchId: 'branch_adama',
    availableQty: 10,
    committedQty: 2,
    onOrderQty: 0,
    leadTimeDays: 10,
    avgDailyDemand: 0.5,
    reorderPoint: 8,
    safetyStock: 2,
    eoq: 10,
    updatedBy: 'seed',
  };

  const invHealth = analyzeInventoryItem(invItem, redactedProduct);
  assert.equal(invHealth.stockValue, undefined);
  assert.equal(invHealth.excessStockValue, undefined);

  const quoteCalc = calculateQuotationDeterministic(
    [{ productId: 'prod_1', quantity: 2 }],
    [redactedProduct],
    [invItem],
    'branch_adama',
    5,
  );
  assert.equal(quoteCalc.estimatedMarginPct, undefined);
  assert.equal(Number.isNaN(quoteCalc.totalAmount), false);
  assert.equal(quoteCalc.totalAmount > 0, true);

  const asset: Asset = {
    id: 'ast_1',
    assetTag: 'AST-1',
    serialNumber: 'SN-1',
    productId: 'prod_1',
    sku: 'MFP-5200-NET',
    brand: 'HP',
    model: 'M528',
    customerId: 'cust_1',
    customerName: 'Demo Corp',
    branchId: 'branch_adama',
    installationLocation: 'Floor 1',
    installationDate: '2021-01-01',
    warrantyStart: '2021-01-01',
    warrantyExpiry: '2023-01-01',
    status: 'Service Required',
    createdByUid: 'seed',
  };

  const redactedService: FilteredServiceRecord = {
    id: 'srv_1',
    assetId: 'ast_1',
    serialNumber: 'SN-1',
    customerId: 'cust_1',
    customerName: 'Demo Corp',
    faultDescription: 'Paper jam',
    warrantyClaimStatus: 'Out of Warranty',
    technicianName: 'Tech 1',
    serviceDate: '2026-10-01',
    resolutionStatus: 'Resolved',
    createdByUid: 'seed',
  };

  const lifecycle = evaluateAssetLifecycle(asset, [redactedService]);
  assert.equal(lifecycle.totalServiceCost, undefined);
  assert.equal(lifecycle.serviceCount, 1);
  assert.equal(lifecycle.refreshReason.includes('NaN'), false);
});
