import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import type { AddressInfo } from 'node:net';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  buildRequireAuth,
  resetServerAuthStateForTests,
  setServerUserAssignment,
  type VerifiedTokenClaims,
} from '../src/server/authMiddleware.ts';
import {
  defaultDomainDataSource,
  type FilteredWorkspacePayload,
} from '../src/server/domainDataSource.ts';
import { OdooConnectionError, OdooJsonRpcClient } from '../src/server/odooClient.ts';
import {
  inspectOdooConfig,
  loadValidatedOdooConfig,
  OdooConfigError,
  resolveDataSourceMode,
  sanitizeOdooErrorText,
} from '../src/server/odooConfig.ts';
import {
  buildIntegrationDiagnostics,
  createConfiguredDomainDataSource,
  Odoo18DomainDataSource,
} from '../src/server/odooDataSource.ts';
import {
  evaluateMappingRegistryStatus,
  getOdooMappingRegistry,
} from '../src/server/odooMapping.ts';
import { EnterpriseRole, type IntegrationDiagnosticsResponse } from '../src/types/enterprise.ts';

process.env.AMU_SKIP_SERVER_LISTEN = '1';
const { registerAuthAndWorkspaceRoutes, registerSecuredApiRoutes } = await import('../server.ts');

function validOdooEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    AMU_DATA_SOURCE_MODE: 'odoo-readonly',
    ODOO_BASE_URL: 'https://odoo-sandbox.amu-internal.example',
    ODOO_DB: 'amu_prod_ro',
    ODOO_USERNAME: 'amu_bi_reader@amu.example',
    ODOO_API_KEY: 'super-secret-odoo-api-key-9999',
    ODOO_AUTH_METHOD: 'jsonrpc-apikey',
    ODOO_TIMEOUT_MS: '2000',
    ODOO_MAX_RETRIES: '1',
    ...overrides,
  };
}

function createMockOdooFetch(options: {
  missingModels?: Set<string>;
  customFieldsForProduct?: Record<string, unknown>;
} = {}): typeof fetch {
  const missingModels = options.missingModels ?? new Set<string>();

  return (async (_input: string | URL | Request, init?: RequestInit) => {
    const parsed = JSON.parse(String(init?.body ?? '{}')) as {
      id?: number;
      params?: { service?: string; method?: string; args?: unknown[] };
    };
    const service = parsed.params?.service;
    const method = parsed.params?.method;
    const args = parsed.params?.args ?? [];

    if (service === 'common' && method === 'version') {
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: parsed.id, result: { server_version: '18.0-20261201' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (service === 'common' && method === 'authenticate') {
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: parsed.id, result: 42 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (service === 'object' && method === 'execute_kw') {
      const model = String(args[3] ?? '');
      const ormMethod = String(args[4] ?? '');

      if (missingModels.has(model)) {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: parsed.id,
            error: {
              code: 200,
              message: 'Odoo Server Error',
              data: { name: 'builtins.KeyError', message: `Model '${model}' does not exist.` },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (ormMethod === 'fields_get') {
        const fieldsByModel: Record<string, Record<string, { type: string }>> = {
          'stock.warehouse': { id: { type: 'integer' }, name: { type: 'char' }, code: { type: 'char' }, partner_id: { type: 'many2one' } },
          'product.template': {
            id: { type: 'integer' },
            default_code: { type: 'char' },
            name: { type: 'char' },
            categ_id: { type: 'many2one' },
            list_price: { type: 'float' },
            standard_price: { type: 'float' },
            description_sale: { type: 'text' },
            active: { type: 'boolean' },
            ...(options.customFieldsForProduct ?? {}),
          },
          'stock.quant': {
            id: { type: 'integer' },
            product_id: { type: 'many2one' },
            location_id: { type: 'many2one' },
            warehouse_id: { type: 'many2one' },
            quantity: { type: 'float' },
            reserved_quantity: { type: 'float' },
          },
          'purchase.order': { id: { type: 'integer' }, name: { type: 'char' }, partner_id: { type: 'many2one' }, state: { type: 'selection' }, date_planned: { type: 'datetime' }, order_line: { type: 'one2many' }, user_id: { type: 'many2one' }, picking_type_id: { type: 'many2one' } },
          'res.partner': { id: { type: 'integer' }, name: { type: 'char' }, city: { type: 'char' }, email: { type: 'char' }, phone: { type: 'char' }, user_id: { type: 'many2one' }, category_id: { type: 'many2many' }, customer_rank: { type: 'integer' } },
          'sale.order': { id: { type: 'integer' }, name: { type: 'char' }, partner_id: { type: 'many2one' }, state: { type: 'selection' }, order_line: { type: 'one2many' }, amount_untaxed: { type: 'monetary' }, amount_tax: { type: 'monetary' }, amount_total: { type: 'monetary' }, warehouse_id: { type: 'many2one' }, payment_term_id: { type: 'many2one' }, user_id: { type: 'many2one' }, note: { type: 'html' }, date_order: { type: 'datetime' } },
          'maintenance.equipment': { id: { type: 'integer' }, name: { type: 'char' }, serial_no: { type: 'char' }, partner_id: { type: 'many2one' }, assign_date: { type: 'date' }, warranty_date: { type: 'date' }, technician_user_id: { type: 'many2one' }, location: { type: 'char' } },
          'maintenance.request': { id: { type: 'integer' }, name: { type: 'char' }, equipment_id: { type: 'many2one' }, request_date: { type: 'date' }, schedule_date: { type: 'datetime' }, stage_id: { type: 'many2one' }, user_id: { type: 'many2one' }, description: { type: 'text' } },
        };
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: parsed.id, result: fieldsByModel[model] ?? {} }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (ormMethod === 'search_read') {
        const rowsByModel: Record<string, unknown[]> = {
          'stock.warehouse': [
            { id: 1, name: 'AMU Live Addis HQ', code: 'ADD-WH', partner_id: [10, 'Addis Ababa'], x_city: 'Addis Ababa' },
            { id: 2, name: 'AMU Live Adama Hub', code: 'ADM-WH', partner_id: [11, 'Adama'], x_city: 'Adama' },
          ],
          'product.template': [
            {
              id: 101,
              default_code: 'AMU-ODOO-MFP1',
              name: 'Odoo Managed MFP 9000',
              categ_id: [5, 'Multifunction Printer'],
              list_price: 4200,
              standard_price: 2950,
              description_sale: 'Odoo 18 live hardware catalog item.',
              active: true,
            },
          ],
          'stock.quant': [
            { id: 501, product_id: [101, 'Odoo Managed MFP 9000'], warehouse_id: [1, 'ADD-WH'], quantity: 12, reserved_quantity: 2 },
            { id: 502, product_id: [101, 'Odoo Managed MFP 9000'], warehouse_id: [2, 'ADM-WH'], quantity: 4, reserved_quantity: 1 },
          ],
          'res.partner': [
            { id: 301, name: 'Live Addis Bank Corp', city: 'Addis Ababa', email: 'erp-buyer@addisbank.example', phone: '+251-11-900-1111', x_branch_id: 1, total_invoiced: 120000, x_retention_tier: 'High-Value', x_consent_email: true },
            { id: 302, name: 'Live Adama Cargo Ltd', city: 'Adama', email: 'fleet@adamacargo.example', phone: '+251-22-900-2222', x_branch_id: 2, total_invoiced: 45000, x_retention_tier: 'Loyal', x_consent_email: true },
          ],
          'sale.order': [
            { id: 701, name: 'QT/2026/001', partner_id: [301, 'Live Addis Bank Corp'], state: 'draft', amount_untaxed: 4200, amount_tax: 630, amount_total: 4830, warehouse_id: [1, 'ADD-WH'], user_id: [42, 'Rep'], date_order: '2026-12-10' },
            { id: 702, name: 'SO/2026/002', partner_id: [302, 'Live Adama Cargo Ltd'], state: 'sale', amount_untaxed: 8400, amount_tax: 1260, amount_total: 9660, warehouse_id: [2, 'ADM-WH'], user_id: [42, 'Rep'], date_order: '2026-12-12', product_id: [101, 'AMU-ODOO-MFP1'], product_uom_qty: 2 },
          ],
          'purchase.order': [
            { id: 801, name: 'PO/2026/009', partner_id: [90, 'Canon Distributor'], state: 'purchase', amount_total: 14750, product_qty: 5, price_unit: 2950, warehouse_id: [1, 'ADD-WH'], user_id: [42, 'Buyer'] },
          ],
          'maintenance.equipment': [
            { id: 901, name: 'MFP-9000 Addis', serial_no: 'ODOO-SN-901', partner_id: [301, 'Live Addis Bank Corp'], x_branch_id: 1, assign_date: '2024-03-01', warranty_date: '2027-03-01', location: 'HQ Floor 3' },
            { id: 902, name: 'MFP-9000 Adama', serial_no: 'ODOO-SN-902', partner_id: [302, 'Live Adama Cargo Ltd'], x_branch_id: 2, assign_date: '2022-01-15', warranty_date: '2024-01-15', location: 'Adama Gate' },
          ],
          'maintenance.request': [
            { id: 1001, name: 'Drum module alert', equipment_id: [901, 'MFP-9000 Addis'], partner_id: [301, 'Live Addis Bank Corp'], request_date: '2026-12-01', stage_id: [3, 'Repaired'], user_id: [42, 'Tech'], x_labor_cost: 120, x_service_cost: 280 },
            { id: 1002, name: 'Tray roller replacement', equipment_id: [902, 'MFP-9000 Adama'], partner_id: [302, 'Live Adama Cargo Ltd'], request_date: '2026-12-04', stage_id: [1, 'New'], user_id: [42, 'Tech'], x_labor_cost: 90, x_service_cost: 210 },
          ],
        };
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: parsed.id, result: rowsByModel[model] ?? [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
    }

    return new Response(JSON.stringify({ error: 'Unexpected RPC call' }), { status: 400 });
  }) as typeof fetch;
}

test('Batch 3A: Odoo configuration validation, secret sanitization, and data-source selection', () => {
  assert.equal(resolveDataSourceMode({}), 'synthetic-demo');
  assert.equal(resolveDataSourceMode({ AMU_DATA_SOURCE_MODE: 'odoo-readonly' }), 'odoo-readonly');
  assert.throws(() => resolveDataSourceMode({ AMU_DATA_SOURCE_MODE: 'odoo-readwrite' }), OdooConfigError);

  const missingCheck = inspectOdooConfig({ AMU_DATA_SOURCE_MODE: 'odoo-readonly' });
  assert.equal(missingCheck.configPresent, false);
  assert.deepEqual(missingCheck.missingEnvVars, ['ODOO_BASE_URL', 'ODOO_DB', 'ODOO_USERNAME', 'ODOO_API_KEY']);
  assert.throws(() => loadValidatedOdooConfig({ AMU_DATA_SOURCE_MODE: 'odoo-readonly' }), OdooConfigError);

  // Embedded credentials & SSRF metadata URL rejected
  assert.throws(
    () => loadValidatedOdooConfig(validOdooEnv({ ODOO_BASE_URL: 'https://admin:secret@odoo.example' })),
    OdooConfigError,
  );
  assert.throws(
    () => loadValidatedOdooConfig(validOdooEnv({ ODOO_BASE_URL: 'http://169.254.169.254/latest' })),
    OdooConfigError,
  );

  // Secret sanitizer removes secret, baseUrl, username, and arbitrary URLs
  const cfg = loadValidatedOdooConfig(validOdooEnv());
  const sanitized = sanitizeOdooErrorText(
    `Failed calling ${cfg.baseUrl}/jsonrpc with key=${cfg.secret} for ${cfg.username}`,
    cfg,
  );
  assert.equal(sanitized.includes(cfg.secret), false);
  assert.equal(sanitized.includes(cfg.baseUrl), false);
  assert.equal(sanitized.includes(cfg.username), false);

  // Factory selection
  const syn = createConfiguredDomainDataSource(defaultDomainDataSource, { AMU_DATA_SOURCE_MODE: 'synthetic-demo' });
  assert.equal(syn.sourceId, 'amu-synthetic-demo-v1');
  const live = createConfiguredDomainDataSource(defaultDomainDataSource, validOdooEnv());
  assert.equal(live.sourceId, 'amu-odoo18-readonly-v1');
});

test('Batch 3A: Odoo client handles auth failures (no retry), timeouts, unavailable responses, and forbids writes', async () => {
  const cfg = loadValidatedOdooConfig(validOdooEnv({ ODOO_TIMEOUT_MS: '1000', ODOO_MAX_RETRIES: '2' }));

  // 1. Auth failure (401 or authenticate=false) must NOT retry and must fail with AUTH_FAILED
  let authAttempts = 0;
  const authFailClient = new OdooJsonRpcClient(cfg, (async (_u, init) => {
    const p = JSON.parse(String(init?.body ?? '{}')) as { params?: { method?: string } };
    if (p.params?.method === 'version') {
      return new Response(JSON.stringify({ jsonrpc: '2.0', result: { server_version: '18.0' } }), { status: 200 });
    }
    authAttempts += 1;
    return new Response(JSON.stringify({ jsonrpc: '2.0', result: false }), { status: 200 });
  }) as typeof fetch);

  const authHealth = await authFailClient.checkHealth();
  assert.equal(authHealth.ok, false);
  assert.equal(authHealth.authenticated, false);
  assert.equal(authHealth.errorCode, 'AUTH_FAILED');
  assert.equal(authAttempts, 1);

  // 2. Timeout behavior triggers TIMEOUT and respects maxRetries bound
  let timeoutCalls = 0;
  const timeoutClient = new OdooJsonRpcClient(
    loadValidatedOdooConfig(validOdooEnv({ ODOO_TIMEOUT_MS: '1000', ODOO_MAX_RETRIES: '1' })),
    (async () => {
      timeoutCalls += 1;
      const err = new Error('The operation was aborted.');
      err.name = 'AbortError';
      throw err;
    }) as typeof fetch,
  );
  await assert.rejects(
    () => timeoutClient.searchRead('product.template', [], ['id']),
    (err: unknown) => {
      assert(err instanceof OdooConnectionError);
      assert.equal(err.code, 'TIMEOUT');
      return true;
    },
  );
  assert.equal(timeoutCalls, 2); // 1 initial + 1 bounded retry

  // 3. Unavailable 503 retries up to maxRetries then throws UNAVAILABLE
  let unavailableCalls = 0;
  const unavailClient = new OdooJsonRpcClient(
    loadValidatedOdooConfig(validOdooEnv({ ODOO_MAX_RETRIES: '1' })),
    (async () => {
      unavailableCalls += 1;
      return new Response('Bad Gateway', { status: 503 });
    }) as typeof fetch,
  );
  await assert.rejects(
    () => unavailClient.searchRead('product.template', [], ['id']),
    (err: unknown) => {
      assert(err instanceof OdooConnectionError);
      assert.equal(err.code, 'UNAVAILABLE');
      return true;
    },
  );
  assert.equal(unavailableCalls, 2);

  // 4. Write-prevention guard blocks mutations before any network call
  let networkTouches = 0;
  const readOnlyClient = new OdooJsonRpcClient(cfg, (async () => {
    networkTouches += 1;
    return new Response('{}', { status: 200 });
  }) as typeof fetch);

  for (const forbiddenMethod of ['create', 'write', 'unlink', 'action_confirm']) {
    await assert.rejects(
      () =>
        (
          readOnlyClient as unknown as {
            executeReadOnlyKw: (m: string, fn: string, args: unknown[]) => Promise<unknown>;
          }
        ).executeReadOnlyKw('sale.order', forbiddenMethod, [{}]),
      (err: unknown) => {
        assert(err instanceof OdooConnectionError);
        assert.equal(err.code, 'WRITE_FORBIDDEN');
        assert.equal(err.statusCode, 403);
        return true;
      },
    );
  }
  assert.equal(networkTouches, 0);
});

test('Batch 3A: Mapping registry detects missing custom models and missing fields cleanly', async () => {
  const registry = getOdooMappingRegistry();
  const mockFetch = createMockOdooFetch({
    missingModels: new Set(['maintenance.equipment', 'maintenance.request']),
  });
  const ds = new Odoo18DomainDataSource({ env: validOdooEnv(), fetchImpl: mockFetch });
  const diagnostics = await ds.checkDiagnostics(true);

  assert.equal(diagnostics.connectionStatus, 'connected');
  assert.equal(diagnostics.authenticationStatus, 'authenticated');
  assert.ok(diagnostics.missingRequiredModels.includes('assets:maintenance.equipment'));
  assert.ok(diagnostics.missingRequiredModels.includes('serviceRecords:maintenance.request'));

  // Partial field check on product.template missing custom x_brand
  const evalPartial = evaluateMappingRegistryStatus(registry, {
    'product.template': new Set(['id', 'default_code', 'name', 'list_price', 'standard_price']),
  });
  const prodStatus = evalPartial.mappingStatus.find((m) => m.domain === 'products');
  assert.equal(prodStatus?.status, 'partial-custom-fields');
  assert.ok(prodStatus?.missingOrUnconfirmedFields.includes('x_brand'));
  assert.ok(evalPartial.missingRequiredFields.some((f) => f.domain === 'products' && f.fields.includes('categ_id')));
});

test('Batch 3A: Live Odoo mode enforces server-side auth, branch scope, cost/PII redaction, diagnostics, and NEVER falls back to synthetic data', async () => {
  resetServerAuthStateForTests();

  const tokenMap = new Map<string, VerifiedTokenClaims>([
    [
      'tok-admin',
      {
        uid: 'uid_admin',
        email: BOOTSTRAP_ADMIN_EMAIL,
        email_verified: true,
        name: 'System Admin',
      },
    ],
    [
      'tok-adama-rep',
      {
        uid: 'uid_adama_rep',
        email: 'adama.rep@amu.example',
        email_verified: true,
        name: 'Adama Rep',
      },
    ],
    [
      'tok-auditor',
      {
        uid: 'uid_auditor',
        email: 'auditor@amu.example',
        email_verified: true,
        name: 'Auditor',
      },
    ],
  ]);

  setServerUserAssignment({
    uid: 'uid_adama_rep',
    email: 'adama.rep@amu.example',
    role: EnterpriseRole.SALES_REP,
    branchId: 'odoo_wh_2',
    actorUid: 'uid_admin',
  });
  setServerUserAssignment({
    uid: 'uid_auditor',
    email: 'auditor@amu.example',
    role: EnterpriseRole.AUDITOR,
    branchId: 'odoo_wh_1',
    actorUid: 'uid_admin',
  });

  const testRequireAuth = buildRequireAuth(async (token) => {
    const claims = tokenMap.get(token);
    if (!claims) throw new Error('Invalid token');
    return claims;
  });

  // 1. Live Odoo failure in odoo-readonly mode MUST return 502/503 and NEVER return synthetic demo data
  const failingOdooSource = new Odoo18DomainDataSource({
    env: validOdooEnv(),
    fetchImpl: (async () => {
      throw new Error('ECONNREFUSED https://odoo-sandbox.amu-internal.example');
    }) as typeof fetch,
  });

  const appFail = express();
  appFail.use(express.json());
  registerAuthAndWorkspaceRoutes(appFail, { authMiddleware: testRequireAuth, dataSource: failingOdooSource });
  registerSecuredApiRoutes(appFail, { authMiddleware: testRequireAuth, dataSource: failingOdooSource });
  const srvFail = appFail.listen(0);
  await new Promise<void>((resolve) => srvFail.once('listening', resolve));
  const failPort = (srvFail.address() as AddressInfo).port;
  try {
    const rWsFail = await fetch(`http://127.0.0.1:${failPort}/api/workspace`, {
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(rWsFail.status, 503);
    const failBody = (await rWsFail.json()) as { error: string; code: string; products?: unknown };
    assert.equal('products' in failBody, false, 'Must never fall back to synthetic products');
    assert.equal(failBody.error.includes('super-secret-odoo-api-key-9999'), false);
    assert.equal(failBody.error.includes('odoo-sandbox.amu-internal.example'), false);
  } finally {
    await new Promise<void>((resolve) => srvFail.close(() => resolve()));
  }

  // 2. Working mocked Odoo 18 source preserves live provenance, branch scoping, cost & PII filtering, and admin diagnostics
  const liveOdooSource = new Odoo18DomainDataSource({
    env: validOdooEnv(),
    fetchImpl: createMockOdooFetch({
      missingModels: new Set(['maintenance.equipment']),
    }),
  });

  const appLive = express();
  appLive.use(express.json());
  registerAuthAndWorkspaceRoutes(appLive, { authMiddleware: testRequireAuth, dataSource: liveOdooSource });
  registerSecuredApiRoutes(appLive, { authMiddleware: testRequireAuth, dataSource: liveOdooSource });
  const srvLive = appLive.listen(0);
  await new Promise<void>((resolve) => srvLive.once('listening', resolve));
  const liveUrl = `http://127.0.0.1:${(srvLive.address() as AddressInfo).port}`;

  try {
    // Branch scoping: Adama rep (odoo_wh_2) denied odoo_wh_1
    const rCrossBranch = await fetch(`${liveUrl}/api/workspace?branchId=odoo_wh_1`, {
      headers: { Authorization: 'Bearer tok-adama-rep' },
    });
    assert.equal(rCrossBranch.status, 403);

    // Adama rep gets live Odoo provenance, only odoo_wh_2 data, and NO cost/margin fields
    const rRepWs = await fetch(`${liveUrl}/api/workspace`, {
      headers: { Authorization: 'Bearer tok-adama-rep' },
    });
    assert.equal(rRepWs.status, 200);
    const repWs = (await rRepWs.json()) as FilteredWorkspacePayload;
    assert.equal(repWs.provenance.source, 'odoo-live');
    assert.equal(repWs.provenance.mode, 'odoo-readonly');
    assert.equal(repWs.provenance.isSynthetic, false);
    assert.equal(repWs.provenance.authoritativeForBusinessOps, true);
    assert.ok(repWs.provenance.mappingWarnings?.some((w) => w.includes('maintenance.equipment')));
    assert.deepEqual(
      repWs.branches.map((b) => b.id),
      ['odoo_wh_2'],
    );
    assert.equal(repWs.products[0].sku, 'AMU-ODOO-MFP1');
    assert.equal('costPrice' in repWs.products[0], false);
    assert.equal('grossMarginPct' in repWs.products[0], false);
    assert.ok(repWs.serviceRecords.every((s) => !('laborCost' in s) && !('serviceCost' in s)));
    assert.equal(repWs.customers[0].name, 'Live Adama Cargo Ltd');
    assert.equal(repWs.customers[0].contactEmail, 'fleet@adamacargo.example');

    // Auditor gets NO customer PII & NO costs from live Odoo data
    const rAudWs = await fetch(`${liveUrl}/api/workspace`, {
      headers: { Authorization: 'Bearer tok-auditor' },
    });
    assert.equal(rAudWs.status, 200);
    const audWs = (await rAudWs.json()) as FilteredWorkspacePayload;
    assert.ok(audWs.customers.length > 0);
    assert.ok(audWs.products.length > 0);
    assert.equal('contactEmail' in audWs.customers[0], false);
    assert.equal('contactPhone' in audWs.customers[0], false);
    assert.equal('costPrice' in audWs.products[0], false);

    // Non-admin blocked from diagnostics
    const rDiagDenied = await fetch(`${liveUrl}/api/integrations/health`, {
      headers: { Authorization: 'Bearer tok-adama-rep' },
    });
    assert.equal(rDiagDenied.status, 403);

    // System Admin gets sanitized diagnostics without secrets or private URLs
    const rDiagAdmin = await fetch(`${liveUrl}/api/integrations/health?probe=true`, {
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(rDiagAdmin.status, 200);
    const diagJson = (await rDiagAdmin.json()) as IntegrationDiagnosticsResponse;
    const rawDiagStr = JSON.stringify(diagJson);
    assert.equal(diagJson.mode, 'odoo-readonly');
    assert.equal(diagJson.configPresent, true);
    assert.equal(diagJson.connectionStatus, 'connected');
    assert.equal(diagJson.authenticationStatus, 'authenticated');
    assert.equal(diagJson.readOnlyEnforced, true);
    assert.ok(diagJson.missingRequiredModels.includes('assets:maintenance.equipment'));
    assert.equal(rawDiagStr.includes('super-secret-odoo-api-key-9999'), false);
    assert.equal(rawDiagStr.includes('odoo-sandbox.amu-internal.example'), false);

    // Standby synthetic diagnostics report clean mode & unconfigured state without secret leaks
    const synDiag = await buildIntegrationDiagnostics(defaultDomainDataSource, { env: {} });
    assert.equal(synDiag.mode, 'synthetic-demo');
    assert.equal(synDiag.connectionStatus, 'standby-synthetic');
    assert.equal(synDiag.configPresent, false);
  } finally {
    await new Promise<void>((resolve) => srvLive.close(() => resolve()));
  }
});
