import assert from 'node:assert/strict';
import test from 'node:test';
import {
  defaultDomainDataSource,
  filterWorkspaceDataset,
} from '../src/server/domainDataSource.ts';
import {
  OdooJsonRpcClient,
  OdooConnectionError,
  type OdooFieldMetadata,
  type OdooReadOnlyClient,
} from '../src/server/odooClient.ts';
import {
  Odoo18DomainDataSource,
  buildIntegrationDiagnostics,
} from '../src/server/odooDataSource.ts';
import {
  getOdooMappingRegistry,
  mapOdooPartnerToCustomer,
  mapOdooPickingToGoodsReceipt,
} from '../src/server/odooMapping.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type AuthContext,
} from '../src/types/enterprise.ts';

function createAdminAuthContext(): AuthContext {
  return {
    uid: 'uid_odoo_p2_admin',
    email: 'admin@amu.example',
    emailVerified: true,
    displayName: 'AMU Admin',
    role: EnterpriseRole.SYSTEM_ADMIN,
    branchId: 'odoo_wh_1',
    allowedBranchIds: ['odoo_wh_1'],
    allowAllBranches: true,
    active: true,
    permissions: ROLE_PERMISSIONS[EnterpriseRole.SYSTEM_ADMIN],
  };
}

test('Phase 2: goodsReceipts mapping filters incoming stock.picking, hydrates stock.move lines, and enforces branch ownership', async () => {
  const warnings = new Set<string>();
  const receipt = mapOdooPickingToGoodsReceipt({
    picking: {
      id: 401,
      name: 'WH/IN/00041',
      picking_type_id: [10, 'Receipts'],
      company_id: [1, 'AMU Ethiopia'],
      state: 'done',
      location_id: [4, 'Vendors'],
      location_dest_id: [8, 'WH/Stock'],
      origin: 'PO00099',
      scheduled_date: '2026-12-10 08:30:00',
      date_done: '2026-12-11 14:15:00',
    },
    warehouseIdByPickingTypeId: new Map(),
    warehouseIdByCompanyId: new Map([['1', '2']]),
    moves: [
      {
        id: 901,
        picking_id: [401, 'WH/IN/00041'],
        product_id: [50, 'HP Toner 89X'],
        name: 'HP Toner 89X',
        product_uom_qty: 12,
        quantity: 10,
        state: 'done',
      },
      {
        id: 902,
        picking_id: [401, 'WH/IN/00041'],
        product_id: [51, 'Dell Server Rail'],
        name: 'Dell Server Rail',
        product_uom_qty: 4,
        quantity_done: 4,
        state: 'done',
      },
    ],
    productsByVariantId: new Map([
      [
        '50',
        {
          id: 'odoo_prod_50',
          sku: 'HP-89X-BLK',
          name: 'HP 89X High-Yield Black Toner',
          brand: 'HP',
          model: '89X',
          category: 'Toner Cartridge',
          sellingPrice: 180,
          costPrice: 110,
          maxDiscountPct: 10,
          warrantyMonths: 12,
          supplierName: 'HP Dist',
          specsSummary: 'Toner',
          active: true,
        },
      ],
    ]),
  });

  assert.equal(receipt.branchId, 'odoo_wh_2');
  assert.equal(receipt.companyName, 'AMU Ethiopia');
  assert.equal(receipt.totalReceivedQty, 14);
  assert.equal(receipt.receiptLines?.length, 2);
  assert.equal(receipt.receiptLines?.[0]?.sku, 'HP-89X-BLK');
  assert.equal(receipt.receiptLines?.[0]?.receivedQty, 10);
  assert.equal(receipt.receiptLines?.[1]?.receivedQty, 4);
  assert.equal(receipt.dateDone, '2026-12-11');
  assert.equal(warnings.size, 0);

  // Full Odoo18DomainDataSource mock confirming only incoming picking types are queried & stock.move hydrated
  const queriedPickingDomains: unknown[] = [];
  const schemas: Record<string, Record<string, OdooFieldMetadata>> = {
    'stock.warehouse': { id: {}, name: {}, code: {}, partner_id: {}, lot_stock_id: {}, company_id: {} },
    'product.template': { id: {}, default_code: {}, name: {}, categ_id: {}, list_price: {}, standard_price: {}, description_sale: {}, active: {} },
    'product.product': { id: {}, product_tmpl_id: {}, default_code: {}, name: {}, display_name: {}, categ_id: {}, lst_price: {}, standard_price: {}, active: {} },
    'stock.location': { id: {}, name: {}, complete_name: {}, usage: {}, warehouse_id: {} },
    'sale.order': { id: {}, name: {}, partner_id: {}, state: {}, amount_untaxed: {}, amount_tax: {}, amount_total: {}, date_order: {}, warehouse_id: {}, payment_term_id: {}, user_id: {}, note: {} },
    'sale.order.line': { id: {}, order_id: {}, product_id: {}, name: {}, product_uom_qty: {}, price_unit: {}, discount: {}, price_subtotal: {} },
    'res.partner': { id: {}, name: {}, is_company: {}, parent_id: {}, type: {}, city: {}, email: {}, phone: {}, user_id: {}, category_id: {}, customer_rank: {} },
    'stock.quant': { id: {}, product_id: {}, location_id: {}, warehouse_id: {}, quantity: {}, reserved_quantity: {} },
    'stock.picking.type': { id: {}, name: {}, warehouse_id: {}, code: {}, company_id: {} },
    'stock.picking': { id: {}, name: {}, picking_type_id: {}, state: {}, location_id: {}, location_dest_id: {}, origin: {}, scheduled_date: {}, date_done: {}, company_id: {} },
    'stock.move': { id: {}, picking_id: {}, product_id: {}, name: {}, product_uom_qty: {}, quantity: {}, state: {} },
  };

  const mockClient: OdooReadOnlyClient = {
    async checkHealth() {
      return {
        ok: true,
        latencyMs: 12,
        authenticated: true,
        serverVersion: '18.0-test',
        authMethod: 'jsonrpc-apikey',
        errorCode: null,
        errorSummary: null,
        checkedAt: '2026-12-18T17:00:00.000Z',
      };
    },
    async fieldsGet(model) {
      if (!schemas[model]) {
        throw new OdooConnectionError('MODEL_NOT_FOUND', `Model ${model} does not exist`, false, 502);
      }
      return schemas[model];
    },
    async searchRead<T extends Record<string, unknown>>(model: string, domain: unknown[]) {
      if (model === 'stock.warehouse') {
        return [{ id: 1, name: 'Addis HQ', code: 'ADD', company_id: [1, 'AMU Ethiopia'] }] as unknown as T[];
      }
      if (model === 'product.template') {
        return [{ id: 1, default_code: 'HP-89X-BLK', name: 'HP 89X Toner', categ_id: [1, 'Toner Cartridge'], list_price: 180, standard_price: 110, active: true }] as unknown as T[];
      }
      if (model === 'product.product') {
        return [{ id: 50, product_tmpl_id: [1, 'HP 89X Toner'], default_code: 'HP-89X-BLK', name: 'HP 89X Toner', display_name: 'HP 89X Toner', categ_id: [1, 'Toner Cartridge'], lst_price: 180, standard_price: 110, active: true }] as unknown as T[];
      }
      if (model === 'stock.location') {
        return [{ id: 8, name: 'Stock', complete_name: 'ADD/Stock', usage: 'internal', warehouse_id: [1, 'Addis HQ'] }] as unknown as T[];
      }
      if (model === 'stock.picking.type') {
        return [
          { id: 10, name: 'Receipts', warehouse_id: [1, 'Addis HQ'], code: 'incoming', company_id: [1, 'AMU Ethiopia'] },
          { id: 11, name: 'Delivery Orders', warehouse_id: [1, 'Addis HQ'], code: 'outgoing', company_id: [1, 'AMU Ethiopia'] },
        ] as unknown as T[];
      }
      if (model === 'stock.picking') {
        queriedPickingDomains.push(domain);
        return [
          { id: 401, name: 'ADD/IN/00041', picking_type_id: [10, 'Receipts'], state: 'done', location_id: [4, 'Vendors'], location_dest_id: [8, 'ADD/Stock'], origin: 'PO0001', date_done: '2026-12-12 10:00:00', company_id: [1, 'AMU Ethiopia'] },
        ] as unknown as T[];
      }
      if (model === 'stock.move') {
        return [
          { id: 901, picking_id: [401, 'ADD/IN/00041'], product_id: [50, 'HP 89X Toner'], name: 'HP 89X Toner', product_uom_qty: 8, quantity: 8, state: 'done' },
        ] as unknown as T[];
      }
      return [] as T[];
    },
  };

  const ds = new Odoo18DomainDataSource({
    env: {
      AMU_DATA_SOURCE_MODE: 'odoo-readonly',
      ODOO_BASE_URL: 'https://odoo.example.test',
      ODOO_DB: 'amu_test',
      ODOO_USERNAME: 'readonly_bot',
      ODOO_API_KEY: 'test-key',
    },
    clientOverride: mockClient,
  });

  const dataset = await ds.loadDomainDataset(createAdminAuthContext());
  assert.deepEqual(queriedPickingDomains, [[['picking_type_id', 'in', [10]]]]);
  assert.equal(dataset.goodsReceipts?.length, 1);
  assert.equal(dataset.goodsReceipts?.[0]?.receiptLines?.[0]?.sku, 'HP-89X-BLK');
  assert.equal(dataset.goodsReceipts?.[0]?.totalReceivedQty, 8);
  assert.equal(dataset.integrations[0]?.recordsSynced, 2); // 1 product + 1 goods receipt

  // Subsequent load on the same instance must retain missing-model warnings even when fieldsGet is cached
  const secondLoad = await ds.loadDomainDataset(createAdminAuthContext());
  assert.ok(
    secondLoad.provenance.mappingWarnings?.some((w) => w.includes('maintenance.equipment')),
  );
  assert.ok(
    secondLoad.provenance.mappingWarnings?.some((w) => w.includes('maintenance.request')),
  );

  // Verify mapping registry includes goodsReceipts
  assert.ok(getOdooMappingRegistry().some((spec) => spec.domain === 'goodsReceipts' && spec.odooModel === 'stock.picking'));

  // Verify diagnostics retain mapping warnings, readiness, source label, and missing models
  const diag = await ds.checkDiagnostics(false);
  assert.equal(diag.mode, 'odoo-readonly');
  assert.equal(diag.dataSourceLabel, 'AMU Live Odoo 18 (Read-Only)');
  assert.equal(diag.readOnlyEnforced, true);
  assert.ok(diag.lastRetrievalAt);
  assert.ok(diag.dataReadiness?.some((entry) => entry.domain === 'goodsReceipts' && entry.recordCount === 1));
  assert.ok(diag.missingRequiredModels.some((entry) => entry.includes('maintenance.equipment')));
  assert.ok(diag.availableModels?.includes('stock.picking'));
  assert.ok(diag.warnings?.some((w) => w.includes('stock.move') || w.includes('maintenance.equipment') || w.includes('Replenishment')));

  // Verify workspace filtering isolates goodsReceipts by branch & redacts cost/PII for warehouse officer
  const whAuth: AuthContext = {
    uid: 'uid_wh',
    email: 'wh@amu.example',
    emailVerified: true,
    displayName: 'Warehouse Officer',
    role: EnterpriseRole.WAREHOUSE_OFFICER,
    branchId: 'odoo_wh_99',
    allowedBranchIds: ['odoo_wh_99'],
    allowAllBranches: false,
    active: true,
    permissions: ROLE_PERMISSIONS[EnterpriseRole.WAREHOUSE_OFFICER],
  };
  const filtered = filterWorkspaceDataset(dataset, whAuth);
  assert.equal(filtered.goodsReceipts?.length, 0); // belongs to odoo_wh_1, not odoo_wh_99
  assert.equal(filtered.redactions.costsAndMarginsRedacted, true);
  assert.equal(filtered.redactions.customerPiiRedacted, true);
});

test('Phase 2: customer outreach consent strictly denies missing/null/unknown flags and emits warnings', () => {
  const warnings = new Set<string>();
  const unknownConsentCustomer = mapOdooPartnerToCustomer({
    raw: {
      id: 77,
      name: 'Unknown Consent Corp',
      x_branch_id: 1,
      x_consent_email: true,
      x_consent_sms: null,
      // x_consent_whatsapp omitted
    },
    warnings,
  });
  assert.equal(unknownConsentCustomer.consentEmail, true);
  assert.equal(unknownConsentCustomer.consentSms, false);
  assert.equal(unknownConsentCustomer.consentWhatsapp, false);
  assert.ok(
    Array.from(warnings).some(
      (w) => w.includes('x_consent_sms') && w.includes('x_consent_whatsapp') && !w.includes('x_consent_email'),
    ),
  );
});

test('Phase 2: synthetic diagnostics are never labeled live and OdooJsonRpcClient blocks all write methods', async () => {
  const synDiag = await buildIntegrationDiagnostics(defaultDomainDataSource, { env: {} });
  assert.equal(synDiag.mode, 'synthetic-demo');
  assert.equal(synDiag.connectionStatus, 'standby-synthetic');
  assert.equal(synDiag.dataSourceLabel, 'Synthetic Demonstration Data (Non-Live)');
  assert.equal(synDiag.readOnlyEnforced, true);

  const client = new OdooJsonRpcClient(
    {
      mode: 'odoo-readonly',
      baseUrl: 'https://odoo.example.test',
      db: 'amu_test',
      username: 'bot',
      secret: 'secret',
      authMethod: 'jsonrpc-apikey',
      timeoutMs: 2000,
      maxRetries: 0,
      pageSize: 50,
      maxRecordsPerModel: 200,
      allowInsecureHttp: false,
      allowedHosts: ['odoo.example.test'],
      customModels: {
        assetModel: null,
        serviceModel: null,
        replenishmentModel: null,
        knowledgeModel: null,
      },
    },
    (async () => {
      throw new Error('Network must never be called for forbidden write methods');
    }) as typeof fetch,
    { verifyDns: false },
  );

  await assert.rejects(
    () => (client as unknown as { executeReadOnlyKw: (m: string, fn: string, a: unknown[]) => Promise<unknown> }).executeReadOnlyKw('sale.order', 'create', [{}]),
    (err: unknown) => err instanceof OdooConnectionError && err.code === 'WRITE_FORBIDDEN',
  );
  await assert.rejects(
    () => (client as unknown as { executeReadOnlyKw: (m: string, fn: string, a: unknown[]) => Promise<unknown> }).executeReadOnlyKw('res.partner', 'write', [[1], {}]),
    (err: unknown) => err instanceof OdooConnectionError && err.code === 'WRITE_FORBIDDEN',
  );
  await assert.rejects(
    () => (client as unknown as { executeReadOnlyKw: (m: string, fn: string, a: unknown[]) => Promise<unknown> }).executeReadOnlyKw('stock.picking', 'unlink', [[1]]),
    (err: unknown) => err instanceof OdooConnectionError && err.code === 'WRITE_FORBIDDEN',
  );
});
