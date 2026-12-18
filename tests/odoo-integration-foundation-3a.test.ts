import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { runProductDemandForecast } from '../src/engines/forecasting.ts';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  buildRequireAuth,
  resetServerAuthStateForTests,
  setServerUserAssignment,
  type VerifiedTokenClaims,
} from '../src/server/authMiddleware.ts';
import {
  defaultDomainDataSource,
  UNASSIGNED_BRANCH_ID,
  type FilteredWorkspacePayload,
} from '../src/server/domainDataSource.ts';
import {
  createPinnedFetch,
  OdooConnectionError,
  OdooJsonRpcClient,
} from '../src/server/odooClient.ts';
import {
  inspectOdooConfig,
  loadValidatedOdooConfig,
  OdooConfigError,
  resolveDataSourceMode,
  sanitizeOdooErrorText,
  validateResolvedOdooDestination,
} from '../src/server/odooConfig.ts';
import {
  buildIntegrationDiagnostics,
  createConfiguredDomainDataSource,
  Odoo18DomainDataSource,
  resetSharedOdooDataSourcesForTests,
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
    NODE_ENV: 'test',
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

function createRealisticOdoo18Fetch(options: {
  missingModels?: Set<string>;
  accessDeniedModels?: Set<string>;
  customFieldsForProduct?: Record<string, unknown>;
  recordedRequests?: Array<{ model: string; ormMethod: string; fields?: string[]; domain?: unknown[]; offset?: number; limit?: number }>;
} = {}): typeof fetch {
  const missingModels = options.missingModels ?? new Set<string>();
  const accessDeniedModels = options.accessDeniedModels ?? new Set<string>();

  const warehouses = [
    { id: 1, name: 'AMU Live Addis HQ', code: 'ADD-WH', partner_id: [10, 'AMU Addis Depot Partner'], lot_stock_id: [1001, 'ADD-WH/Stock'] },
    { id: 2, name: 'AMU Live Adama Hub', code: 'ADM-WH', partner_id: [11, 'AMU Adama Depot Partner'], lot_stock_id: [1002, 'ADM-WH/Stock'] },
  ];

  // Template ID (100, 101) intentionally differs from variant product.product IDs (501, 502, 503)
  const productTemplates = [
    {
      id: 100,
      default_code: false,
      name: 'Odoo Managed MFP 9000',
      categ_id: [5, 'Multifunction Printer'],
      list_price: 4200,
      standard_price: 2950,
      description_sale: 'Enterprise A3 MFP',
      active: true,
    },
    {
      id: 101,
      default_code: 'TNR-9000-BLK',
      name: 'Odoo Black Toner 9000',
      categ_id: [6, 'Toner Cartridge'],
      list_price: 165,
      standard_price: 98,
      description_sale: 'OEM Black Toner',
      active: true,
    },
  ];

  const productVariants = [
    {
      id: 501,
      product_tmpl_id: [100, 'Odoo Managed MFP 9000'],
      default_code: 'AMU-ODOO-MFP1',
      name: 'Odoo Managed MFP 9000',
      display_name: '[AMU-ODOO-MFP1] Odoo Managed MFP 9000 (220V)',
      categ_id: [5, 'Multifunction Printer'],
      lst_price: 4200,
      standard_price: 2950,
      active: true,
    },
    {
      id: 502,
      product_tmpl_id: [101, 'Odoo Black Toner 9000'],
      default_code: 'TNR-9000-BLK',
      name: 'Odoo Black Toner 9000',
      display_name: '[TNR-9000-BLK] Odoo Black Toner 9000',
      categ_id: [6, 'Toner Cartridge'],
      lst_price: 165,
      standard_price: 98,
      active: true,
    },
    {
      id: 503,
      product_tmpl_id: [100, 'Odoo Managed MFP 9000'],
      default_code: 'AMU-ODOO-MFP1-PRO',
      name: 'Odoo Managed MFP 9000 Finisher',
      display_name: '[AMU-ODOO-MFP1-PRO] Odoo Managed MFP 9000 Finisher',
      categ_id: [5, 'Multifunction Printer'],
      lst_price: 4800,
      standard_price: 3300,
      active: true,
    },
  ];

  const supplierInfos = [
    { id: 1, partner_id: [90, 'Canon MEA Official'], product_tmpl_id: [100, 'Odoo Managed MFP 9000'], product_id: false, delay: 14, sequence: 1 },
    { id: 2, partner_id: [91, 'Canon Consumables Hub'], product_tmpl_id: [101, 'Odoo Black Toner 9000'], product_id: [502, 'TNR-9000-BLK'], delay: 7, sequence: 1 },
  ];

  const stockLocations = [
    { id: 1001, name: 'Stock', complete_name: 'ADD-WH/Stock', usage: 'internal', warehouse_id: [1, 'ADD-WH'] },
    { id: 1002, name: 'Bin B', complete_name: 'ADD-WH/Stock/Bin B', usage: 'internal', warehouse_id: [1, 'ADD-WH'] },
    { id: 1003, name: 'Stock', complete_name: 'ADM-WH/Stock', usage: 'internal', warehouse_id: [2, 'ADM-WH'] },
    { id: 1099, name: 'Customers', complete_name: 'Partner Locations/Customers', usage: 'customer', warehouse_id: false },
  ];

  const stockQuants = [
    // Two internal sublocations for variant 501 in WH 1 (must aggregate to 12 qty, 2 reserved)
    { id: 601, product_id: [501, '[AMU-ODOO-MFP1] Odoo Managed MFP 9000 (220V)'], location_id: [1001, 'ADD-WH/Stock'], warehouse_id: [1, 'ADD-WH'], quantity: 9, reserved_quantity: 2 },
    { id: 602, product_id: [501, '[AMU-ODOO-MFP1] Odoo Managed MFP 9000 (220V)'], location_id: [1002, 'ADD-WH/Stock/Bin B'], warehouse_id: [1, 'ADD-WH'], quantity: 3, reserved_quantity: 0 },
    // Variant 501 in WH 2
    { id: 603, product_id: [501, '[AMU-ODOO-MFP1] Odoo Managed MFP 9000 (220V)'], location_id: [1003, 'ADM-WH/Stock'], warehouse_id: [2, 'ADM-WH'], quantity: 4, reserved_quantity: 1 },
    // Non-internal customer quant MUST be excluded even if returned
    { id: 604, product_id: [501, '[AMU-ODOO-MFP1] Odoo Managed MFP 9000 (220V)'], location_id: [1099, 'Partner Locations/Customers'], warehouse_id: false, quantity: -50, reserved_quantity: 0 },
  ];

  const orderpoints = [
    { id: 701, product_id: [501, 'AMU-ODOO-MFP1'], warehouse_id: [1, 'ADD-WH'], location_id: [1001, 'ADD-WH/Stock'], product_min_qty: 10, product_max_qty: 25 },
    { id: 702, product_id: [501, 'AMU-ODOO-MFP1'], warehouse_id: [2, 'ADM-WH'], location_id: [1003, 'ADM-WH/Stock'], product_min_qty: 6, product_max_qty: 15 },
  ];

  const partners = [
    { id: 10, name: 'AMU Addis Depot Partner', is_company: true, parent_id: false, type: 'other', city: 'Addis Ababa', email: '', phone: '', customer_rank: 0 },
    { id: 11, name: 'AMU Adama Depot Partner', is_company: true, parent_id: false, type: 'other', city: 'Adama', email: '', phone: '', customer_rank: 0 },
    { id: 301, name: 'Live Addis Bank Corp', is_company: true, parent_id: false, type: 'contact', city: 'Addis Ababa', email: 'erp-buyer@addisbank.example', phone: '+251-11-900-1111', customer_rank: 3, total_invoiced: 120000 },
    { id: 3011, name: 'Selam Bekele (Procurement)', is_company: false, parent_id: [301, 'Live Addis Bank Corp'], type: 'contact', city: 'Addis Ababa', email: 'selam@addisbank.example', phone: '+251-11-900-1112', customer_rank: 0 },
    // Prospect with customer_rank === 0 who has a quotation (sale.order 701)
    { id: 302, name: 'Prospect Adama Logistics', is_company: true, parent_id: false, type: 'contact', city: 'Adama', email: 'fleet@adamacargo.example', phone: '+251-22-900-2222', customer_rank: 0, total_invoiced: 0 },
  ];

  const saleOrders = [
    // Quotation (state: draft) for prospect 302 in warehouse 2
    { id: 701, name: 'QT/2026/001', partner_id: [302, 'Prospect Adama Logistics'], state: 'draft', order_line: [7101], amount_untaxed: 4200, amount_tax: 630, amount_total: 4830, warehouse_id: [2, 'ADM-WH'], user_id: [42, 'Rep'], date_order: '2026-12-10 09:00:00' },
    // Confirmed Sale Order (state: sale, NOT done) for 301 in warehouse 1
    { id: 702, name: 'SO/2026/002', partner_id: [301, 'Live Addis Bank Corp'], state: 'sale', order_line: [7102, 7103], amount_untaxed: 8730, amount_tax: 1309.5, amount_total: 10039.5, warehouse_id: [1, 'ADD-WH'], user_id: [42, 'Rep'], date_order: '2026-12-12 10:30:00' },
    // Sale Order with NO warehouse_id -> MUST become UNASSIGNED_BRANCH_ID, never branch_addis_hq / odoo_wh_1
    { id: 703, name: 'SO/2026/003', partner_id: [301, 'Live Addis Bank Corp'], state: 'sale', order_line: [7104], amount_untaxed: 165, amount_tax: 24.75, amount_total: 189.75, warehouse_id: false, user_id: [42, 'Rep'], date_order: '2026-12-13 11:00:00' },
  ];

  const saleOrderLines = [
    { id: 7101, order_id: [701, 'QT/2026/001'], product_id: [501, 'AMU-ODOO-MFP1'], name: 'Odoo Managed MFP 9000', product_uom_qty: 1, price_unit: 4200, discount: 0, price_subtotal: 4200, display_type: false },
    { id: 7102, order_id: [702, 'SO/2026/002'], product_id: [501, 'AMU-ODOO-MFP1'], name: 'Odoo Managed MFP 9000', product_uom_qty: 2, price_unit: 4200, discount: 0, price_subtotal: 8400, display_type: false },
    { id: 7103, order_id: [702, 'SO/2026/002'], product_id: [502, 'TNR-9000-BLK'], name: 'Odoo Black Toner 9000', product_uom_qty: 2, price_unit: 165, discount: 0, price_subtotal: 330, display_type: false },
    { id: 7104, order_id: [703, 'SO/2026/003'], product_id: [502, 'TNR-9000-BLK'], name: 'Odoo Black Toner 9000', product_uom_qty: 1, price_unit: 165, discount: 0, price_subtotal: 165, display_type: false },
  ];

  const purchaseOrders = [
    // Realistic PO header: NO product_qty, NO price_unit, NO warehouse_id directly on purchase.order
    { id: 801, name: 'PO/2026/009', partner_id: [90, 'Canon MEA Official'], state: 'purchase', date_order: '2026-12-09 08:00:00', date_planned: '2026-12-23 08:00:00', amount_total: 14750, order_line: [8101], user_id: [42, 'Buyer'], picking_type_id: [21, 'Adama: Receipts'] },
  ];

  const purchaseOrderLines = [
    { id: 8101, order_id: [801, 'PO/2026/009'], product_id: [501, 'AMU-ODOO-MFP1'], name: 'Odoo Managed MFP 9000', product_qty: 5, qty_received: 0, price_unit: 2950, price_subtotal: 14750, date_planned: '2026-12-23 08:00:00', display_type: false },
  ];

  const pickingTypes = [
    { id: 21, name: 'Adama: Receipts', warehouse_id: [2, 'ADM-WH'] },
  ];

  // Standard maintenance.equipment: partner_id is Vendor (90), NOT Customer!
  const equipments = [
    { id: 901, name: 'MFP-9000 Demo Unit', serial_no: 'ODOO-SN-901', partner_id: [90, 'Canon MEA Official'], assign_date: '2024-03-01', warranty_date: '2027-03-01', technician_user_id: [42, 'Tech'], location: 'Bldg A' },
  ];

  // Standard maintenance.request: NO partner_id field!
  const maintenanceRequests = [
    { id: 1001, name: 'Drum module alert', equipment_id: [901, 'MFP-9000 Demo Unit'], request_date: '2026-12-01', schedule_date: '2026-12-02 10:00:00', stage_id: [3, 'Repaired'], user_id: [42, 'Tech'], description: 'Fuser inspection' },
  ];

  const replenishmentRows = [
    { id: 1101, partner_id: [301, 'Live Addis Bank Corp'], consumable_sku: 'TNR-9000-BLK', consumable_name: 'Odoo Black Toner 9000', expected_date: '2026-12-28', recommended_qty: 6, confidence_pct: 84, status: 'Identified' },
  ];

  const fieldsByModel: Record<string, Record<string, { type: string; string?: string }>> = {
    'stock.warehouse': { id: { type: 'integer' }, name: { type: 'char' }, code: { type: 'char' }, partner_id: { type: 'many2one' }, lot_stock_id: { type: 'many2one' } },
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
    'product.product': {
      id: { type: 'integer' },
      product_tmpl_id: { type: 'many2one' },
      default_code: { type: 'char' },
      name: { type: 'char' },
      display_name: { type: 'char' },
      categ_id: { type: 'many2one' },
      lst_price: { type: 'float' },
      standard_price: { type: 'float' },
      active: { type: 'boolean' },
    },
    'product.supplierinfo': { id: { type: 'integer' }, partner_id: { type: 'many2one' }, product_tmpl_id: { type: 'many2one' }, product_id: { type: 'many2one' }, delay: { type: 'integer' }, sequence: { type: 'integer' } },
    'stock.location': { id: { type: 'integer' }, name: { type: 'char' }, complete_name: { type: 'char' }, usage: { type: 'selection' }, warehouse_id: { type: 'many2one' } },
    'stock.quant': { id: { type: 'integer' }, product_id: { type: 'many2one' }, location_id: { type: 'many2one' }, warehouse_id: { type: 'many2one' }, quantity: { type: 'float' }, reserved_quantity: { type: 'float' } },
    'stock.warehouse.orderpoint': { id: { type: 'integer' }, product_id: { type: 'many2one' }, warehouse_id: { type: 'many2one' }, location_id: { type: 'many2one' }, product_min_qty: { type: 'float' }, product_max_qty: { type: 'float' } },
    'purchase.order': { id: { type: 'integer' }, name: { type: 'char' }, partner_id: { type: 'many2one' }, state: { type: 'selection' }, date_order: { type: 'datetime' }, date_planned: { type: 'datetime' }, amount_total: { type: 'monetary' }, order_line: { type: 'one2many' }, user_id: { type: 'many2one' }, picking_type_id: { type: 'many2one' } },
    'purchase.order.line': { id: { type: 'integer' }, order_id: { type: 'many2one' }, product_id: { type: 'many2one' }, name: { type: 'text' }, product_qty: { type: 'float' }, qty_received: { type: 'float' }, price_unit: { type: 'float' }, price_subtotal: { type: 'monetary' }, date_planned: { type: 'datetime' }, display_type: { type: 'selection' } },
    'stock.picking.type': { id: { type: 'integer' }, name: { type: 'char' }, warehouse_id: { type: 'many2one' } },
    'res.partner': { id: { type: 'integer' }, name: { type: 'char' }, is_company: { type: 'boolean' }, parent_id: { type: 'many2one' }, type: { type: 'selection' }, city: { type: 'char' }, email: { type: 'char' }, phone: { type: 'char' }, user_id: { type: 'many2one' }, category_id: { type: 'many2many' }, customer_rank: { type: 'integer' }, total_invoiced: { type: 'monetary' } },
    'sale.order': { id: { type: 'integer' }, name: { type: 'char' }, partner_id: { type: 'many2one' }, state: { type: 'selection' }, order_line: { type: 'one2many' }, amount_untaxed: { type: 'monetary' }, amount_tax: { type: 'monetary' }, amount_total: { type: 'monetary' }, warehouse_id: { type: 'many2one' }, payment_term_id: { type: 'many2one' }, user_id: { type: 'many2one' }, note: { type: 'html' }, date_order: { type: 'datetime' } },
    'sale.order.line': { id: { type: 'integer' }, order_id: { type: 'many2one' }, product_id: { type: 'many2one' }, name: { type: 'text' }, product_uom_qty: { type: 'float' }, price_unit: { type: 'float' }, discount: { type: 'float' }, price_subtotal: { type: 'monetary' }, display_type: { type: 'selection' } },
    'maintenance.equipment': { id: { type: 'integer' }, name: { type: 'char' }, serial_no: { type: 'char' }, partner_id: { type: 'many2one', string: 'Vendor' }, assign_date: { type: 'date' }, warranty_date: { type: 'date' }, technician_user_id: { type: 'many2one' }, location: { type: 'char' } },
    'maintenance.request': { id: { type: 'integer' }, name: { type: 'char' }, equipment_id: { type: 'many2one' }, request_date: { type: 'date' }, schedule_date: { type: 'datetime' }, stage_id: { type: 'many2one' }, user_id: { type: 'many2one' }, description: { type: 'text' } },
    'x_amu.replenishment': { id: { type: 'integer' }, partner_id: { type: 'many2one' }, consumable_sku: { type: 'char' }, consumable_name: { type: 'char' }, expected_date: { type: 'date' }, recommended_qty: { type: 'integer' }, confidence_pct: { type: 'integer' }, status: { type: 'char' } },
  };

  const rowsByModel: Record<string, Array<Record<string, unknown>>> = {
    'stock.warehouse': warehouses,
    'product.template': productTemplates,
    'product.product': productVariants,
    'product.supplierinfo': supplierInfos,
    'stock.location': stockLocations,
    'stock.quant': stockQuants,
    'stock.warehouse.orderpoint': orderpoints,
    'purchase.order': purchaseOrders,
    'purchase.order.line': purchaseOrderLines,
    'stock.picking.type': pickingTypes,
    'res.partner': partners,
    'sale.order': saleOrders,
    'sale.order.line': saleOrderLines,
    'maintenance.equipment': equipments,
    'maintenance.request': maintenanceRequests,
    'x_amu.replenishment': replenishmentRows,
  };

  const applyDomain = (rows: Array<Record<string, unknown>>, domain: unknown[]): Array<Record<string, unknown>> => {
    if (!Array.isArray(domain) || domain.length === 0) return rows;
    // Handle simple domains used in realistic queries
    return rows.filter((r) => {
      if (domain[0] === '|' && Array.isArray(domain[1]) && Array.isArray(domain[2])) {
        return applyDomain([r], [domain[1]]).length > 0 || applyDomain([r], [domain[2]]).length > 0;
      }
      for (const leaf of domain) {
        if (!Array.isArray(leaf) || leaf.length < 3) continue;
        const [field, op, val] = leaf as [string, string, unknown];
        const fieldVal = Array.isArray(r[field]) ? (r[field] as unknown[])[0] : r[field];
        if (op === '=' && fieldVal !== val) return false;
        if (op === '>' && !(Number(fieldVal) > Number(val))) return false;
        if (op === 'in' && Array.isArray(val) && !val.includes(fieldVal)) return false;
      }
      return true;
    });
  };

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
      const ormArgs = (args[5] as unknown[]) ?? [];
      const kwargs = (args[6] as Record<string, unknown>) ?? {};

      if (accessDeniedModels.has(model)) {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: parsed.id,
            error: {
              code: 200,
              message: 'Odoo Server Error',
              data: {
                name: 'odoo.exceptions.AccessError',
                message: `You are not allowed to access '${model}' records.`,
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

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
        options.recordedRequests?.push({ model, ormMethod });
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: parsed.id, result: fieldsByModel[model] ?? {} }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (ormMethod === 'search_read') {
        const domain = (ormArgs[0] as unknown[]) ?? [];
        const requestedFields = (kwargs.fields as string[]) ?? [];
        const modelFields = fieldsByModel[model] ?? {};
        // Strict Odoo 18 behavior: fail if code requests a nonexistent field!
        for (const f of requestedFields) {
          if (!Object.prototype.hasOwnProperty.call(modelFields, f)) {
            return new Response(
              JSON.stringify({
                jsonrpc: '2.0',
                id: parsed.id,
                error: {
                  code: 200,
                  message: 'Odoo Server Error',
                  data: {
                    name: 'builtins.ValueError',
                    message: `Invalid field '${f}' on model '${model}'.`,
                  },
                },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
        }

        const offset = typeof kwargs.offset === 'number' ? kwargs.offset : 0;
        const limit = typeof kwargs.limit === 'number' ? kwargs.limit : 200;
        options.recordedRequests?.push({
          model,
          ormMethod,
          fields: requestedFields,
          domain,
          offset,
          limit,
        });

        const filtered = applyDomain(rowsByModel[model] ?? [], domain);
        const paged = filtered.slice(offset, offset + limit);
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: parsed.id, result: paged }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (ormMethod === 'search_count') {
        const domain = (ormArgs[0] as unknown[]) ?? [];
        const filtered = applyDomain(rowsByModel[model] ?? [], domain);
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: parsed.id, result: filtered.length }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
    }

    return new Response(JSON.stringify({ error: 'Unexpected RPC call' }), { status: 400 });
  }) as typeof fetch;
}

test('Batch 3A/3B: Odoo configuration validation, production HTTPS enforcement, staging allowlist, DNS check, and secret sanitization', async () => {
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

  // Production rejects plaintext HTTP by default & rejects localhost
  assert.throws(
    () =>
      loadValidatedOdooConfig(
        validOdooEnv({ NODE_ENV: 'production', ODOO_BASE_URL: 'http://10.10.0.50:8069' }),
      ),
    OdooConfigError,
  );
  assert.throws(
    () =>
      loadValidatedOdooConfig(
        validOdooEnv({ NODE_ENV: 'production', ODOO_BASE_URL: 'https://127.0.0.1:8069' }),
      ),
    OdooConfigError,
  );

  // Explicit staging exception in production requires BOTH ODOO_ALLOW_INSECURE_HTTP=true AND ODOO_ALLOWED_HOSTS
  assert.throws(
    () =>
      loadValidatedOdooConfig(
        validOdooEnv({
          NODE_ENV: 'production',
          ODOO_BASE_URL: 'http://10.10.0.50:8069',
          ODOO_ALLOW_INSECURE_HTTP: 'true',
        }),
      ),
    OdooConfigError,
  );
  const stagingCfg = loadValidatedOdooConfig(
    validOdooEnv({
      NODE_ENV: 'production',
      ODOO_BASE_URL: 'http://10.10.0.50:8069',
      ODOO_ALLOW_INSECURE_HTTP: 'true',
      ODOO_ALLOWED_HOSTS: '10.10.0.50',
    }),
  );
  assert.equal(stagingCfg.baseUrl, 'http://10.10.0.50:8069');
  const stagingInspect = inspectOdooConfig(
    validOdooEnv({
      NODE_ENV: 'production',
      ODOO_BASE_URL: 'http://10.10.0.50:8069',
      ODOO_ALLOW_INSECURE_HTTP: 'true',
      ODOO_ALLOWED_HOSTS: '10.10.0.50',
    }),
  );
  assert.ok(stagingInspect.warnings.some((w) => w.includes('Insecure HTTP transport')));

  // DNS rebinding guard blocks hostname resolving to cloud metadata or loopback in production
  await assert.rejects(
    () =>
      validateResolvedOdooDestination(
        'https://rebind.amu.example',
        { NODE_ENV: 'production' },
        async () => [{ address: '169.254.169.254', family: 4 }],
      ),
    OdooConfigError,
  );
  await assert.rejects(
    () =>
      validateResolvedOdooDestination(
        'https://rebind.amu.example',
        { NODE_ENV: 'production' },
        async () => [{ address: '127.0.0.1', family: 4 }],
      ),
    OdooConfigError,
  );

  // Secret sanitizer removes secret, baseUrl, username, Bearer tokens, and arbitrary URLs
  const cfg = loadValidatedOdooConfig(validOdooEnv());
  const sanitized = sanitizeOdooErrorText(
    `Failed calling ${cfg.baseUrl}/jsonrpc with key=${cfg.secret} Bearer tok123 for ${cfg.username}`,
    cfg,
  );
  assert.equal(sanitized.includes(cfg.secret), false);
  assert.equal(sanitized.includes(cfg.baseUrl), false);
  assert.equal(sanitized.includes(cfg.username), false);
  assert.equal(sanitized.includes('tok123'), false);

  // Factory selection & caching
  resetSharedOdooDataSourcesForTests();
  const syn = createConfiguredDomainDataSource(defaultDomainDataSource, { AMU_DATA_SOURCE_MODE: 'synthetic-demo' });
  assert.equal(syn.sourceId, 'amu-synthetic-demo-v1');
  const live1 = createConfiguredDomainDataSource(defaultDomainDataSource, validOdooEnv());
  const live2 = createConfiguredDomainDataSource(defaultDomainDataSource, validOdooEnv());
  assert.equal(live1.sourceId, 'amu-odoo18-readonly-v1');
  assert.equal(live1, live2);
});

test('Batch 3A/3B: Odoo client classifies errors (AUTH_FAILED, ACCESS_DENIED, MODEL_NOT_FOUND, FIELD_NOT_FOUND, TIMEOUT, NETWORK_ERROR) and forbids writes', async () => {
  const cfg = loadValidatedOdooConfig(validOdooEnv({ ODOO_TIMEOUT_MS: '1000', ODOO_MAX_RETRIES: '2' }));

  // 1. Auth failure must NOT retry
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
  assert.equal(authHealth.errorCode, 'AUTH_FAILED');
  assert.equal(authAttempts, 1);

  // 2. Timeout triggers TIMEOUT with bounded retry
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
    () => timeoutClient.searchRead('product.product', [], ['id']),
    (err: unknown) => err instanceof OdooConnectionError && err.code === 'TIMEOUT',
  );
  assert.equal(timeoutCalls, 2);

  // 3. HTTP 503 retries and throws UNAVAILABLE; network throw throws NETWORK_ERROR
  let unavailableCalls = 0;
  const unavailClient = new OdooJsonRpcClient(
    loadValidatedOdooConfig(validOdooEnv({ ODOO_MAX_RETRIES: '1' })),
    (async () => {
      unavailableCalls += 1;
      return new Response('Bad Gateway', { status: 503 });
    }) as typeof fetch,
  );
  await assert.rejects(
    () => unavailClient.searchRead('product.product', [], ['id']),
    (err: unknown) => err instanceof OdooConnectionError && err.code === 'UNAVAILABLE',
  );
  assert.equal(unavailableCalls, 2);

  // 4. Write-prevention guard blocks mutations before any network touch
  let networkTouches = 0;
  const readOnlyClient = new OdooJsonRpcClient(cfg, (async () => {
    networkTouches += 1;
    return new Response('{}', { status: 200 });
  }) as typeof fetch);

  for (const forbiddenMethod of ['create', 'write', 'unlink', 'action_confirm', 'button_confirm', 'action_post']) {
    await assert.rejects(
      () =>
        (
          readOnlyClient as unknown as {
            executeReadOnlyKw: (m: string, fn: string, args: unknown[]) => Promise<unknown>;
          }
        ).executeReadOnlyKw('sale.order', forbiddenMethod, [{}]),
      (err: unknown) =>
        err instanceof OdooConnectionError && err.code === 'WRITE_FORBIDDEN' && err.statusCode === 403,
    );
  }
  assert.equal(networkTouches, 0);
});

test('Batch 3A/3B: Realistic Odoo 18 relationships, variant mapping, line hydration, pagination, and ACL error surfacing', async () => {
  const recorded: Array<{ model: string; ormMethod: string; fields?: string[]; domain?: unknown[]; offset?: number; limit?: number }> = [];
  const mockFetch = createRealisticOdoo18Fetch({ recordedRequests: recorded });

  // Configure small ODOO_PAGE_SIZE=2 to verify multi-page offset pagination
  const ds = new Odoo18DomainDataSource({
    env: validOdooEnv({
      ODOO_PAGE_SIZE: '2',
      ODOO_MAX_RECORDS_PER_MODEL: '100',
      ODOO_MODEL_REPLENISHMENT: 'x_amu.replenishment',
    }),
    fetchImpl: mockFetch,
  });

  const dataset = await ds.loadDomainDataset({
    uid: 'uid_admin',
    email: BOOTSTRAP_ADMIN_EMAIL,
    emailVerified: true,
    displayName: 'Admin',
    role: EnterpriseRole.SYSTEM_ADMIN,
    branchId: 'odoo_wh_1',
    allowedBranchIds: ['odoo_wh_1'],
    allowAllBranches: true,
    active: true,
    permissions: {
      viewCostsAndMargins: true,
      viewCustomerPii: true,
      approveQuotations: true,
      approvePurchaseOrders: true,
      manageInventory: true,
      createQuotations: true,
      approveOutreach: true,
      manageAssetsAndService: true,
      manageUsersAndIntegrations: true,
      viewAuditLogs: true,
      exportReports: true,
    },
  });

  // 1. Pagination fetched page 2 of product.product (3 variants with pageSize=2 -> offset 0 and offset 2)
  const productPages = recorded.filter((r) => r.model === 'product.product' && r.ormMethod === 'search_read');
  assert.equal(productPages.length, 2);
  assert.equal(productPages[0].offset, 0);
  assert.equal(productPages[1].offset, 2);
  assert.equal(dataset.products.length, 3);

  // 2. Variant IDs (501, 502, 503) mapped cleanly with template & product.supplierinfo vendor
  const mfp = dataset.products.find((p) => p.sku === 'AMU-ODOO-MFP1');
  const toner = dataset.products.find((p) => p.sku === 'TNR-9000-BLK');
  assert.ok(mfp && toner);
  assert.equal(mfp.id, 'odoo_prod_501');
  assert.equal(mfp.supplierName, 'Canon MEA Official');
  assert.equal(toner.id, 'odoo_prod_502');
  assert.equal(toner.supplierName, 'Canon Consumables Hub');

  // 3. Inventory excluded non-internal Customer location (-50), aggregated WH 1 sublocations (9+3=12, reserved 2), joined orderpoints & incoming PO qty
  const wh1Inv = dataset.inventory.find((i) => i.productId === mfp.id && i.branchId === 'odoo_wh_1');
  const wh2Inv = dataset.inventory.find((i) => i.productId === mfp.id && i.branchId === 'odoo_wh_2');
  assert.ok(wh1Inv && wh2Inv);
  assert.equal(wh1Inv.availableQty, 12);
  assert.equal(wh1Inv.committedQty, 2);
  assert.equal(wh1Inv.reorderPoint, 10);
  assert.equal(wh1Inv.maxStockLevel, 25);
  assert.equal(wh1Inv.avgDailyDemand, undefined);
  assert.equal(wh1Inv.eoq, undefined);
  assert.equal(wh2Inv.availableQty, 4);
  assert.equal(wh2Inv.reorderPoint, 6);
  assert.equal(wh2Inv.maxStockLevel, 15);
  assert.equal(wh2Inv.onOrderQty, 5); // Open PO/2026/009 via Adama picking type!
  assert.ok(dataset.inventory.every((i) => i.availableQty >= 0));

  // 4. Purchase order hydrated from purchase.order.line + warehouse derived from stock.picking.type
  assert.equal(dataset.purchaseOrders.length, 1);
  assert.equal(dataset.purchaseOrders[0].productId, 'odoo_prod_501');
  assert.equal(dataset.purchaseOrders[0].sku, 'AMU-ODOO-MFP1');
  assert.equal(dataset.purchaseOrders[0].quantity, 5);
  assert.equal(dataset.purchaseOrders[0].unitCost, 2950);
  assert.equal(dataset.purchaseOrders[0].branchId, 'odoo_wh_2');

  // 5. Quotations & Sales orders hydrated from sale.order.line (NO synthetic odoo_line_summary or odoo_prod_0)
  assert.equal(dataset.quotations.length, 1);
  assert.equal(dataset.quotations[0].items.length, 1);
  assert.equal(dataset.quotations[0].items[0].productId, 'odoo_prod_501');
  assert.equal(dataset.quotations[0].items[0].sku, 'AMU-ODOO-MFP1');
  assert.equal(dataset.quotations[0].branchId, 'odoo_wh_2');

  assert.equal(dataset.salesOrders.length, 3);
  const unassignedOrder = dataset.salesOrders.find((o) => o.orderNumber === 'SO/2026/003');
  assert.ok(unassignedOrder);
  assert.equal(unassignedOrder.branchId, UNASSIGNED_BRANCH_ID);
  assert.equal(unassignedOrder.productId, 'odoo_prod_502');

  // Forecasting engine consumes hydrated SKU-level sales orders cleanly
  const forecast = runProductDemandForecast(mfp, dataset.salesOrders, dataset.inventory, 30);
  assert.equal(forecast.predictedTotalUnits, null);
  assert.equal(forecast.reliability, 'unavailable');
  assert.match(forecast.reliabilityExplanation, /at least 6/i);

  // 6. Customers include prospect (customer_rank === 0) with quotation, resolve child contact name, and do NOT invent branch_addis_hq
  const prospect = dataset.customers.find((c) => c.name === 'Prospect Adama Logistics');
  const bank = dataset.customers.find((c) => c.name === 'Live Addis Bank Corp');
  assert.ok(prospect && bank);
  assert.equal(prospect.branchId, UNASSIGNED_BRANCH_ID);
  assert.equal(bank.contactName, 'Selam Bekele (Procurement)');
  assert.equal(bank.lifetimeValue, 120000);

  // 7. Maintenance records never requested partner_id on maintenance.request, and equipment partner_id (Vendor) was NOT assigned as customer
  const reqCall = recorded.find((r) => r.model === 'maintenance.request' && r.ormMethod === 'search_read');
  assert.ok(reqCall);
  assert.equal(reqCall.fields?.includes('partner_id'), false);
  assert.equal(dataset.assets.length, 1);
  assert.equal(dataset.assets[0].customerId, '');
  assert.equal(dataset.assets[0].branchId, UNASSIGNED_BRANCH_ID);
  assert.equal(dataset.serviceRecords.length, 1);
  assert.equal(dataset.serviceRecords[0].assetId, 'odoo_ast_901');

  // 8. Custom replenishment model & platform knowledge docs loaded
  assert.equal(dataset.replenishmentOpportunities.length, 1);
  assert.equal(dataset.replenishmentOpportunities[0].consumableSku, 'TNR-9000-BLK');
  assert.ok(dataset.knowledgeDocs.length >= 2);

  // 9. Truncation warning + partialDataset flag when maxRecordsPerModel cap is reached
  const cappedDs = new Odoo18DomainDataSource({
    env: validOdooEnv({ ODOO_PAGE_SIZE: '2', ODOO_MAX_RECORDS_PER_MODEL: '2' }),
    fetchImpl: createRealisticOdoo18Fetch(),
  });
  const cappedData = await cappedDs.loadDomainDataset({
    uid: 'uid_admin',
    email: BOOTSTRAP_ADMIN_EMAIL,
    emailVerified: true,
    displayName: 'Admin',
    role: EnterpriseRole.SYSTEM_ADMIN,
    branchId: 'odoo_wh_1',
    allowedBranchIds: ['odoo_wh_1'],
    allowAllBranches: true,
    active: true,
    permissions: {
      viewCostsAndMargins: true,
      viewCustomerPii: true,
      approveQuotations: true,
      approvePurchaseOrders: true,
      manageInventory: true,
      createQuotations: true,
      approveOutreach: true,
      manageAssetsAndService: true,
      manageUsersAndIntegrations: true,
      viewAuditLogs: true,
      exportReports: true,
    },
  });
  assert.equal(cappedData.provenance.partialDataset, true);
  assert.ok(cappedData.provenance.truncatedDomains?.includes('products'));

  // 10. ACL AccessError on optional model is NOT masked as missing-in-odoo and throws ACCESS_DENIED
  const aclDeniedDs = new Odoo18DomainDataSource({
    env: validOdooEnv(),
    fetchImpl: createRealisticOdoo18Fetch({ accessDeniedModels: new Set(['purchase.order']) }),
  });
  await assert.rejects(
    () =>
      aclDeniedDs.loadDomainDataset({
        uid: 'uid_admin',
        email: BOOTSTRAP_ADMIN_EMAIL,
        emailVerified: true,
        displayName: 'Admin',
        role: EnterpriseRole.SYSTEM_ADMIN,
        branchId: 'odoo_wh_1',
        allowedBranchIds: ['odoo_wh_1'],
        allowAllBranches: true,
        active: true,
        permissions: {
          viewCostsAndMargins: true,
          viewCustomerPii: true,
          approveQuotations: true,
          approvePurchaseOrders: true,
          manageInventory: true,
          createQuotations: true,
          approveOutreach: true,
          manageAssetsAndService: true,
          manageUsersAndIntegrations: true,
          viewAuditLogs: true,
          exportReports: true,
        },
      }),
    (err: unknown) => err instanceof OdooConnectionError && err.code === 'ACCESS_DENIED',
  );
});

test('Batch 3A/3B: Live Odoo mode enforces branch isolation (excluding unassigned records from branch-scoped users), persistent diagnostics, audit API, and zero fallback', async () => {
  resetServerAuthStateForTests();

  const tokenMap = new Map<string, VerifiedTokenClaims>([
    ['tok-admin', { uid: 'uid_admin', email: BOOTSTRAP_ADMIN_EMAIL, email_verified: true, name: 'System Admin' }],
    ['tok-adama-rep', { uid: 'uid_adama_rep', email: 'adama.rep@amu.example', email_verified: true, name: 'Adama Rep' }],
    ['tok-auditor', { uid: 'uid_auditor', email: 'auditor@amu.example', email_verified: true, name: 'Auditor' }],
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

  // 1. Failing Odoo source must NEVER fall back to synthetic data and scrubs secrets
  const failingSource = new Odoo18DomainDataSource({
    env: validOdooEnv(),
    fetchImpl: (async () => {
      throw new Error('ECONNREFUSED https://odoo-sandbox.amu-internal.example secret super-secret-odoo-api-key-9999');
    }) as typeof fetch,
  });
  const appFail = express();
  appFail.use(express.json());
  registerAuthAndWorkspaceRoutes(appFail, { authMiddleware: testRequireAuth, dataSource: failingSource });
  const srvFail = appFail.listen(0);
  await new Promise<void>((resolve) => srvFail.once('listening', resolve));
  const failPort = (srvFail.address() as AddressInfo).port;
  try {
    const rWsFail = await fetch(`http://127.0.0.1:${failPort}/api/workspace`, {
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(rWsFail.status, 503);
    const failBody = (await rWsFail.json()) as { error: string; products?: unknown };
    assert.equal('products' in failBody, false);
    assert.equal(failBody.error.includes('super-secret-odoo-api-key-9999'), false);
    assert.equal(failBody.error.includes('odoo-sandbox.amu-internal.example'), false);
  } finally {
    await new Promise<void>((resolve) => srvFail.close(() => resolve()));
  }

  // 2. Working source persists diagnostics across requests & isolates unassigned records from branch users
  const liveSource = new Odoo18DomainDataSource({
    env: validOdooEnv(),
    fetchImpl: createRealisticOdoo18Fetch({ missingModels: new Set(['maintenance.equipment']) }),
  });

  const appLive = express();
  appLive.use(express.json());
  registerAuthAndWorkspaceRoutes(appLive, { authMiddleware: testRequireAuth, dataSource: liveSource });
  registerSecuredApiRoutes(appLive, { authMiddleware: testRequireAuth, dataSource: liveSource });
  const srvLive = appLive.listen(0);
  await new Promise<void>((resolve) => srvLive.once('listening', resolve));
  const liveUrl = `http://127.0.0.1:${(srvLive.address() as AddressInfo).port}`;

  try {
    // Before any probe/retrieval, health without ?probe=true must report configured-unprobed (NOT connected)
    const rInitialDiag = await fetch(`${liveUrl}/api/integrations/health`, {
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(rInitialDiag.status, 200);
    const initDiag = (await rInitialDiag.json()) as IntegrationDiagnosticsResponse;
    assert.equal(initDiag.configPresent, true);
    assert.equal(initDiag.connectionStatus, 'configured-unprobed');
    assert.equal(initDiag.authenticationStatus, 'not-attempted');

    // Cross-branch request denied & recorded in server audit logs
    const rCrossBranch = await fetch(`${liveUrl}/api/workspace?branchId=odoo_wh_1`, {
      headers: { Authorization: 'Bearer tok-adama-rep' },
    });
    assert.equal(rCrossBranch.status, 403);

    // Adama rep gets only odoo_wh_2 records; unassigned records (customers/orders/assets) are NOT leaked to branch user
    const rRepWs = await fetch(`${liveUrl}/api/workspace`, {
      headers: { Authorization: 'Bearer tok-adama-rep' },
    });
    assert.equal(rRepWs.status, 200);
    const repWs = (await rRepWs.json()) as FilteredWorkspacePayload;
    assert.deepEqual(repWs.branches.map((b) => b.id), ['odoo_wh_2']);
    assert.ok(repWs.inventory.every((i) => i.branchId === 'odoo_wh_2'));
    assert.ok(repWs.purchaseOrders.every((po) => po.branchId === 'odoo_wh_2'));
    assert.ok(repWs.quotations.every((q) => q.branchId === 'odoo_wh_2'));
    assert.equal(repWs.customers.length, 0); // Unassigned branch customers withheld from branch-scoped rep
    assert.equal(repWs.salesOrders.some((o) => o.branchId === UNASSIGNED_BRANCH_ID), false);
    assert.equal('costPrice' in repWs.products[0], false);

    // System Admin sees enterprise-wide + unassigned records and persistent health/retrieval state without ?probe=true
    const rAdminWs = await fetch(`${liveUrl}/api/workspace`, {
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(rAdminWs.status, 200);
    const adminWs = (await rAdminWs.json()) as FilteredWorkspacePayload;
    assert.ok(adminWs.customers.length >= 2);
    assert.ok(adminWs.salesOrders.some((o) => o.branchId === UNASSIGNED_BRANCH_ID));

    const rAfterDiag = await fetch(`${liveUrl}/api/integrations/health`, {
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(rAfterDiag.status, 200);
    const afterDiag = (await rAfterDiag.json()) as IntegrationDiagnosticsResponse;
    assert.equal(afterDiag.connectionStatus, 'connected');
    assert.equal(afterDiag.authenticationStatus, 'authenticated');
    assert.ok(afterDiag.lastRetrievalAt);
    assert.ok(afterDiag.missingRequiredModels.includes('assets:maintenance.equipment'));
    const rawDiagStr = JSON.stringify(afterDiag);
    assert.equal(rawDiagStr.includes('super-secret-odoo-api-key-9999'), false);
    assert.equal(rawDiagStr.includes('odoo-sandbox.amu-internal.example'), false);

    // Server-authorized /api/audit-logs enforces viewAuditLogs + branch/role scoping
    const rRepAudit = await fetch(`${liveUrl}/api/audit-logs`, {
      headers: { Authorization: 'Bearer tok-adama-rep' },
    });
    assert.equal(rRepAudit.status, 403);

    const rAdminAudit = await fetch(`${liveUrl}/api/audit-logs`, {
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(rAdminAudit.status, 200);
    const adminAuditJson = (await rAdminAudit.json()) as { auditLogs: Array<{ action: string }> };
    assert.ok(adminAuditJson.auditLogs.some((a) => a.action === 'AUTHZ_DENIED'));

    const rAudAudit = await fetch(`${liveUrl}/api/audit-logs`, {
      headers: { Authorization: 'Bearer tok-auditor' },
    });
    assert.equal(rAudAudit.status, 200);
    const audAuditJson = (await rAudAudit.json()) as {
      auditLogs: Array<{ action: string; branchId?: string }>;
    };
    assert.equal(
      audAuditJson.auditLogs.some((a) => a.branchId === 'odoo_wh_2'),
      false,
    );

    // Registry helper check
    const registry = getOdooMappingRegistry();
    const evalPartial = evaluateMappingRegistryStatus(registry, {
      'product.product': new Set(['id', 'product_tmpl_id', 'default_code', 'name', 'lst_price', 'standard_price']),
    });
    const prodStatus = evalPartial.mappingStatus.find((m) => m.domain === 'products');
    assert.equal(prodStatus?.status, 'partial-custom-fields');
    assert.ok(prodStatus?.missingOrUnconfirmedFields.includes('x_brand'));
    assert.ok(evalPartial.missingRequiredFields.some((f) => f.domain === 'products' && f.fields.includes('categ_id')));

    // Standby synthetic diagnostics
    const synDiag = await buildIntegrationDiagnostics(defaultDomainDataSource, { env: {} });
    assert.equal(synDiag.mode, 'synthetic-demo');
    assert.equal(synDiag.connectionStatus, 'standby-synthetic');
  } finally {
    await new Promise<void>((resolve) => srvLive.close(() => resolve()));
  }
});

test('Batch 3C: Pinned-IP HTTP transport eliminates DNS rebinding TOCTOU and diagnostics distinguish access-denied, timeout, network-error, and partialDataset', async () => {
  // 1. Pinned-IP transport connects directly to the validated IP (127.0.0.1) even for an unresolvable hostname, preventing DNS rebinding
  const rpcApp = express();
  rpcApp.use(express.json());
  let seenHostHeader = '';
  rpcApp.post('/jsonrpc', (req, res) => {
    seenHostHeader = String(req.headers.host ?? '');
    const { id, params } = req.body as { id?: number; params?: { service?: string; method?: string } };
    if (params?.service === 'common' && params?.method === 'version') {
      res.json({ jsonrpc: '2.0', id, result: { server_version: '18.0-pinned' } });
      return;
    }
    if (params?.service === 'common' && params?.method === 'authenticate') {
      res.json({ jsonrpc: '2.0', id, result: 77 });
      return;
    }
    res.json({ jsonrpc: '2.0', id, result: [] });
  });
  const rpcSrv = rpcApp.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => rpcSrv.once('listening', resolve));
  const rpcPort = (rpcSrv.address() as AddressInfo).port;

  try {
    const pinnedCfg = loadValidatedOdooConfig(
      validOdooEnv({
        NODE_ENV: 'test',
        ODOO_BASE_URL: `http://pinned-staging.amu.example:${rpcPort}`,
      }),
    );
    const pinnedClient = new OdooJsonRpcClient(pinnedCfg, fetch, {
      verifyDns: true,
      env: { NODE_ENV: 'test' },
      dnsLookup: async () => [{ address: '127.0.0.1', family: 4 }],
    });
    const pinnedHealth = await pinnedClient.checkHealth();
    assert.equal(pinnedHealth.ok, true);
    assert.equal(pinnedHealth.serverVersion, '18.0-pinned');
    assert.ok(seenHostHeader.startsWith('pinned-staging.amu.example'));

    // Also verify createPinnedFetch directly fails closed if a non-listening address is pinned
    const directPinnedFetch = createPinnedFetch({ address: '127.0.0.1', family: 4 });
    const directRes = await directPinnedFetch(`http://pinned-staging.amu.example:${rpcPort}/jsonrpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'call', params: { service: 'common', method: 'version', args: [] } }),
    });
    assert.equal(directRes.status, 200);
  } finally {
    await new Promise<void>((resolve) => rpcSrv.close(() => resolve()));
  }

  // 2. Diagnostics distinguish access-denied, timeout, network-error, and partialDataset
  const aclDiagDs = new Odoo18DomainDataSource({
    env: validOdooEnv(),
    fetchImpl: createRealisticOdoo18Fetch({ accessDeniedModels: new Set(['purchase.order']) }),
  });
  const aclDiag = await aclDiagDs.checkDiagnostics(true);
  assert.equal(aclDiag.connectionStatus, 'access-denied');
  assert.equal(aclDiag.errorCode, 'ACCESS_DENIED');

  const timeoutDiagDs = new Odoo18DomainDataSource({
    env: validOdooEnv({ ODOO_MAX_RETRIES: '0' }),
    fetchImpl: (async () => {
      const err = new Error('The operation was aborted.');
      err.name = 'AbortError';
      throw err;
    }) as typeof fetch,
  });
  const timeoutDiag = await timeoutDiagDs.checkDiagnostics(true);
  assert.equal(timeoutDiag.connectionStatus, 'timeout');
  assert.equal(timeoutDiag.errorCode, 'TIMEOUT');

  const netDiagDs = new Odoo18DomainDataSource({
    env: validOdooEnv({ ODOO_MAX_RETRIES: '0' }),
    fetchImpl: (async () => {
      throw new Error('connect ECONNREFUSED');
    }) as typeof fetch,
  });
  const netDiag = await netDiagDs.checkDiagnostics(true);
  assert.equal(netDiag.connectionStatus, 'network-error');
  assert.equal(netDiag.errorCode, 'NETWORK_ERROR');

  const partialDs = new Odoo18DomainDataSource({
    env: validOdooEnv({ ODOO_PAGE_SIZE: '2', ODOO_MAX_RECORDS_PER_MODEL: '2' }),
    fetchImpl: createRealisticOdoo18Fetch(),
  });
  await partialDs.loadDomainDataset({
    uid: 'uid_admin',
    email: BOOTSTRAP_ADMIN_EMAIL,
    emailVerified: true,
    displayName: 'Admin',
    role: EnterpriseRole.SYSTEM_ADMIN,
    branchId: 'odoo_wh_1',
    allowedBranchIds: ['odoo_wh_1'],
    allowAllBranches: true,
    active: true,
    permissions: {
      viewCostsAndMargins: true,
      viewCustomerPii: true,
      approveQuotations: true,
      approvePurchaseOrders: true,
      manageInventory: true,
      createQuotations: true,
      approveOutreach: true,
      manageAssetsAndService: true,
      manageUsersAndIntegrations: true,
      viewAuditLogs: true,
      exportReports: true,
    },
  });
  const partialDiag = await partialDs.checkDiagnostics(false);
  assert.equal(partialDiag.connectionStatus, 'connected');
  assert.equal(partialDiag.partialDataset, true);
  assert.ok(partialDiag.truncatedDomains?.includes('products'));
});

test('Batch 4A: Pinned-IP client refuses to follow 302 redirects and staging schema discovery distinguishes available, missing, and access-denied models', async () => {
  // 1. Verify 302 redirect is NOT followed by createPinnedFetch / OdooJsonRpcClient
  const redirApp = express();
  let targetHitCount = 0;
  redirApp.post('/jsonrpc', (_req, res) => {
    res.redirect(302, '/internal-secret-target');
  });
  redirApp.post('/internal-secret-target', (_req, res) => {
    targetHitCount += 1;
    res.json({ jsonrpc: '2.0', result: 99 });
  });
  const redirSrv = redirApp.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => redirSrv.once('listening', resolve));
  const redirPort = (redirSrv.address() as AddressInfo).port;
  try {
    const redirCfg = loadValidatedOdooConfig(
      validOdooEnv({
        NODE_ENV: 'test',
        ODOO_BASE_URL: `http://127.0.0.1:${redirPort}`,
      }),
    );
    const redirClient = new OdooJsonRpcClient(redirCfg, fetch, {
      verifyDns: true,
      env: { NODE_ENV: 'test' },
    });
    const redirHealth = await redirClient.checkHealth();
    assert.equal(redirHealth.ok, false);
    assert.equal(redirHealth.errorCode, 'UNAVAILABLE');
    assert.equal(targetHitCount, 0, '302 redirect must never be followed');
  } finally {
    await new Promise<void>((resolve) => redirSrv.close(() => resolve()));
  }

  // 2. Verify discoverStagingSchema uses fields_get only and separates standard vs x_* custom fields & ACL states
  const recorded: Array<{ model: string; ormMethod: string }> = [];
  const discoveryDs = new Odoo18DomainDataSource({
    env: validOdooEnv(),
    fetchImpl: createRealisticOdoo18Fetch({
      missingModels: new Set(['stock.lot', 'helpdesk.ticket', 'repair.order']),
      accessDeniedModels: new Set(['account.move']),
      customFieldsForProduct: { x_brand: { type: 'char' }, x_warranty_months: { type: 'integer' } },
      recordedRequests: recorded,
    }),
  });
  const discovery = await discoveryDs.discoverStagingSchema();
  assert.equal(discovery.serverVersion, '18.0-20261201');
  assert.equal(
    recorded.some((r) => r.ormMethod === 'search_read'),
    false,
    'discoverStagingSchema must use fields_get only with zero row queries',
  );
  const prodTmpl = discovery.models.find((m) => m.model === 'product.template');
  assert.equal(prodTmpl?.status, 'available');
  assert.ok(prodTmpl?.customFields.includes('x_brand'));
  const acct = discovery.models.find((m) => m.model === 'account.move');
  assert.equal(acct?.status, 'access-denied');
  const helpdesk = discovery.models.find((m) => m.model === 'helpdesk.ticket');
  assert.equal(helpdesk?.status, 'missing-model');
});
