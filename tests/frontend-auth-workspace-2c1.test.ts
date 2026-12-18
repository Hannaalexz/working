import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiRequestError, createAuthenticatedApiClient } from '../src/lib/apiClient.ts';
import {
  fetchServerAuthContextWithClient,
  loadWorkspacePayloadWithClient,
} from '../src/services/workspaceApi.ts';
import { analyzeInventoryItem } from '../src/engines/forecasting.ts';
import {
  buildInstalledBaseIntelligence,
  calculateQuotationDeterministic,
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
      customerFinancialsRedacted: true,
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

  const lifecycle = buildInstalledBaseIntelligence({
    assets: [asset],
    serviceRecords: [redactedService],
    products: [],
    customers: [],
    provenance: { source: 'synthetic-demo', isSynthetic: true, label: 'Synthetic test data' },
    permissions: ROLE_PERMISSIONS[EnterpriseRole.ASSET_MANAGER],
    referenceDate: '2026-12-17',
  });
  assert.equal(lifecycle.assets[0].serviceCount, 1);
  assert.equal(lifecycle.assets[0].warrantyStatus, 'expired');
  assert.equal(lifecycle.assets[0].customerName, 'Customer PII restricted');
  assert.equal(lifecycle.assets[0].location, 'Location restricted');
  assert.equal('totalServiceCost' in lifecycle.assets[0], false);
});

test('apiRequestJson detects HTML SPA fallback on 200 OK, HTML error responses, malformed JSON, and network outages cleanly', async () => {
  const tokenProvider = {
    waitForReady: async () => {},
    hasUser: () => true,
    getIdToken: async () => 'secret-firebase-id-token-should-not-leak',
  };

  // Case 1: Vite SPA fallback returning 200 text/html for /api/auth/me
  const html200Client = createAuthenticatedApiClient(
    tokenProvider,
    async () =>
      new Response('<!doctype html><html><body><div id="root"></div></body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
  );
  await assert.rejects(
    () => fetchServerAuthContextWithClient(html200Client.apiRequestJson),
    (err: unknown) => {
      assert(err instanceof ApiRequestError);
      assert.equal(err.status, 502);
      assert.equal(err.code, 'INVALID_API_RESPONSE');
      assert.equal(err.message.includes('HTML instead of JSON'), true);
      assert.equal(err.message.includes('secret-firebase-id-token-should-not-leak'), false);
      return true;
    },
  );

  // Case 2: Non-200 HTML error page (e.g. proxy 502)
  const html502Client = createAuthenticatedApiClient(
    tokenProvider,
    async () =>
      new Response('<html><body>502 Bad Gateway</body></html>', {
        status: 502,
        headers: { 'content-type': 'text/html' },
      }),
  );
  await assert.rejects(
    () => html502Client.apiRequestJson('/api/workspace'),
    (err: unknown) => {
      assert(err instanceof ApiRequestError);
      assert.equal(err.status, 502);
      assert.equal(err.code, 'BACKEND_HTML_ERROR');
      return true;
    },
  );

  // Case 3: Malformed JSON body
  const badJsonClient = createAuthenticatedApiClient(
    tokenProvider,
    async () =>
      new Response('{not valid json', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  );
  await assert.rejects(
    () => badJsonClient.apiRequestJson('/api/auth/me'),
    (err: unknown) => {
      assert(err instanceof ApiRequestError);
      assert.equal(err.status, 502);
      assert.equal(err.code, 'INVALID_JSON_RESPONSE');
      return true;
    },
  );

  // Case 4: Backend network unreachable
  const offlineClient = createAuthenticatedApiClient(tokenProvider, async () => {
    throw new TypeError('fetch failed');
  });
  await assert.rejects(
    () => offlineClient.apiRequestJson('/api/auth/me'),
    (err: unknown) => {
      assert(err instanceof ApiRequestError);
      assert.equal(err.status, 503);
      assert.equal(err.code, 'BACKEND_UNREACHABLE');
      return true;
    },
  );
});

test('Express registerApiFallbackHandlers prevents HTML responses for unmatched /api routes and bad JSON', async () => {
  process.env.AMU_SKIP_SERVER_LISTEN = '1';
  const express = (await import('express')).default;
  const { registerApiFallbackHandlers, resolveServerPort } = await import('../server.ts');

  assert.equal(resolveServerPort({}), 3000);
  assert.equal(resolveServerPort({ PORT: '3188' }), 3188);
  assert.equal(resolveServerPort({ PORT: 'invalid' }), 3000);

  const app = express();
  app.use(express.json());
  app.post('/api/echo', (req, res) => {
    res.json({ received: req.body });
  });
  registerApiFallbackHandlers(app);

  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  try {
    const notFoundRes = await fetch(`http://127.0.0.1:${port}/api/does-not-exist`);
    assert.equal(notFoundRes.status, 404);
    assert.equal((notFoundRes.headers.get('content-type') || '').includes('application/json'), true);
    const notFoundJson = (await notFoundRes.json()) as { code: string };
    assert.equal(notFoundJson.code, 'API_NOT_FOUND');

    const badJsonRes = await fetch(`http://127.0.0.1:${port}/api/echo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"broken":',
    });
    assert.equal(badJsonRes.status, 400);
    assert.equal((badJsonRes.headers.get('content-type') || '').includes('application/json'), true);
    const badJsonBody = (await badJsonRes.json()) as { code: string };
    assert.equal(badJsonBody.code, 'BAD_JSON');
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});
