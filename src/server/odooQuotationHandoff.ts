import http from 'node:http';
import https from 'node:https';
import type { AmuQuotationDraft } from '../types/enterprise.ts';
import {
  loadValidatedOdooConfig,
  resolveDataSourceMode,
  sanitizeOdooErrorText,
  validateResolvedOdooDestination,
} from './odooConfig.ts';

export interface OdooQuotationHandoffConfig {
  enabled: boolean;
  baseUrl: string;
  db: string;
  username: string;
  apiKey: string;
  timeoutMs: number;
}

export interface OdooQuotationHandoffResult {
  created: boolean;
  deduplicated: boolean;
  odooQuoteId: number;
  odooQuoteRef: string;
  odooState: string;
  amountUntaxed: number;
  amountTax: number;
  amountTotal: number;
  currencyName: string | null;
  validityDate: string | null;
  pricelistId: number | null;
  pricelistName: string | null;
  paymentTermId: number | null;
  paymentTermName: string | null;
  invoiceAddressId: number | null;
  invoiceAddressName: string | null;
  deliveryAddressId: number | null;
  deliveryAddressName: string | null;
  syncedAt: string;
}

function parsePositiveOdooId(raw: string | null | undefined, prefix: string): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const stripped = trimmed.startsWith(prefix) ? trimmed.slice(prefix.length) : trimmed;
  const n = Number(stripped);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function m2oId(val: unknown): number | null {
  if (Array.isArray(val) && val.length > 0) {
    const n = Number(val[0]);
    return Number.isInteger(n) && n > 0 ? n : null;
  }
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function m2oName(val: unknown): string | null {
  if (Array.isArray(val) && val.length > 1 && typeof val[1] === 'string') {
    return val[1];
  }
  return null;
}

export function isOdooQuotationHandoffEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  let mode: string;
  try {
    mode = resolveDataSourceMode(env);
  } catch {
    return false;
  }
  if (mode === 'synthetic-demo') {
    return false;
  }
  return (
    (env.ODOO_QUOTATION_HANDOFF_ENABLED || '').trim().toLowerCase() === 'true' &&
    Boolean((env.ODOO_HANDOFF_USERNAME || '').trim()) &&
    Boolean((env.ODOO_HANDOFF_API_KEY || '').trim())
  );
}

export function loadOdooQuotationHandoffConfig(
  env: NodeJS.ProcessEnv = process.env,
): OdooQuotationHandoffConfig | null {
  if (!isOdooQuotationHandoffEnabled(env)) return null;
  const baseCfg = loadValidatedOdooConfig(env);
  return {
    enabled: true,
    baseUrl: baseCfg.baseUrl,
    db: baseCfg.db,
    username: (env.ODOO_HANDOFF_USERNAME || '').trim(),
    apiKey: (env.ODOO_HANDOFF_API_KEY || '').trim(),
    timeoutMs: baseCfg.timeoutMs,
  };
}

async function postJsonRpc<T>(
  cfg: OdooQuotationHandoffConfig,
  service: 'common' | 'object',
  method: 'authenticate' | 'execute_kw',
  args: unknown[],
  env: NodeJS.ProcessEnv,
): Promise<T> {
  const endpoint = new URL('/jsonrpc', cfg.baseUrl);
  const resolved = await validateResolvedOdooDestination(cfg.baseUrl, env);
  const body = JSON.stringify({
    jsonrpc: '2.0',
    method: 'call',
    params: { service, method, args },
    id: Date.now(),
  });
  const transport = endpoint.protocol === 'https:' ? https : http;

  return new Promise<T>((resolve, reject) => {
    const req = transport.request(
      {
        hostname: resolved.address,
        family: resolved.family,
        port: endpoint.port ? Number(endpoint.port) : endpoint.protocol === 'https:' ? 443 : 80,
        path: endpoint.pathname,
        method: 'POST',
        headers: {
          Host: endpoint.host,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
        timeout: cfg.timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
              result?: T;
              error?: { message?: string; data?: { message?: string; name?: string } };
            };
            if (parsed.error) {
              const raw = parsed.error.data?.message || parsed.error.message || 'Odoo JSON-RPC error';
              reject(
                new Error(
                  sanitizeOdooErrorText(raw, {
                    baseUrl: cfg.baseUrl,
                    username: cfg.username,
                    secret: cfg.apiKey,
                    db: cfg.db,
                  }),
                ),
              );
              return;
            }
            resolve(parsed.result as T);
          } catch (err) {
            reject(err instanceof Error ? err : new Error('Invalid JSON response from Odoo.'));
          }
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error('Odoo quotation handoff request timed out.'));
    });
    req.on('error', (err) => reject(err));
    req.write(body);
    req.end();
  });
}

const READ_BACK_FIELDS = [
  'id',
  'name',
  'state',
  'amount_untaxed',
  'amount_tax',
  'amount_total',
  'currency_id',
  'validity_date',
  'pricelist_id',
  'payment_term_id',
  'partner_invoice_id',
  'partner_shipping_id',
];

function normalizeReadBack(
  rec: Record<string, unknown>,
  meta: { created: boolean; deduplicated: boolean },
): OdooQuotationHandoffResult {
  return {
    created: meta.created,
    deduplicated: meta.deduplicated,
    odooQuoteId: Number(rec.id),
    odooQuoteRef: String(rec.name || `SO-${String(rec.id)}`),
    odooState: String(rec.state || 'draft'),
    amountUntaxed: Number(rec.amount_untaxed ?? 0) || 0,
    amountTax: Number(rec.amount_tax ?? 0) || 0,
    amountTotal: Number(rec.amount_total ?? 0) || 0,
    currencyName: m2oName(rec.currency_id),
    validityDate: typeof rec.validity_date === 'string' ? rec.validity_date : null,
    pricelistId: m2oId(rec.pricelist_id),
    pricelistName: m2oName(rec.pricelist_id),
    paymentTermId: m2oId(rec.payment_term_id),
    paymentTermName: m2oName(rec.payment_term_id),
    invoiceAddressId: m2oId(rec.partner_invoice_id),
    invoiceAddressName: m2oName(rec.partner_invoice_id),
    deliveryAddressId: m2oId(rec.partner_shipping_id),
    deliveryAddressName: m2oName(rec.partner_shipping_id),
    syncedAt: new Date().toISOString(),
  };
}

/**
 * Narrowly scoped, idempotent draft-quotation creator for Odoo 18 `sale.order`.
 *
 * Security guarantees:
 * - Opt-in only (`ODOO_QUOTATION_HANDOFF_ENABLED=true` + dedicated `ODOO_HANDOFF_USERNAME`/`ODOO_HANDOFF_API_KEY`).
 * - Strictly restricted to `sale.order` `search_read` (idempotency check), `create` (draft quotation only), and `read` back.
 * - Never confirms orders (`action_confirm`), never mutates/deletes existing records, never touches invoices/stock/partners.
 * - Uses `x_idempotency_key` so retries never create duplicate Odoo quotations.
 * - Odoo computes authoritative taxes, currency, and totals; returned values overwrite advisory estimates.
 */
export async function handoffDraftToOdooQuotation(
  draft: AmuQuotationDraft,
  env: NodeJS.ProcessEnv = process.env,
): Promise<OdooQuotationHandoffResult> {
  const cfg = loadOdooQuotationHandoffConfig(env);
  if (!cfg) {
    throw new Error('Odoo quotation handoff writer is not enabled on this server.');
  }

  const partnerId =
    parsePositiveOdooId(draft.officialOdooCustomerId, 'odoo_cust_') ??
    parsePositiveOdooId(draft.customerId, 'odoo_cust_');
  if (!partnerId) {
    throw new Error('Draft must resolve to a valid Odoo customer (res.partner ID) before handoff.');
  }

  const orderLines: Array<[number, number, Record<string, unknown>]> = [];
  for (const line of draft.lines) {
    const productVariantId = parsePositiveOdooId(line.productId, 'odoo_prod_');
    if (!productVariantId) {
      throw new Error(`Line '${line.sku}' does not map to a valid Odoo product.product variant ID.`);
    }
    const lineVals: Record<string, unknown> = {
      product_id: productVariantId,
      name: (line.description || line.productName || line.sku).slice(0, 500),
      product_uom_qty: line.quantity,
    };
    const uomId = parsePositiveOdooId(line.uomId, '');
    if (uomId) lineVals.product_uom = uomId;
    if (typeof line.unitPrice === 'number' && Number.isFinite(line.unitPrice) && line.unitPrice > 0) {
      lineVals.price_unit = line.unitPrice;
    }
    const lineDisc = typeof line.discountPct === 'number' ? line.discountPct : draft.discountPct;
    if (Number.isFinite(lineDisc) && lineDisc > 0 && lineDisc <= 50) {
      lineVals.discount = lineDisc;
    }
    if (Array.isArray(line.taxIds) && line.taxIds.length > 0) {
      lineVals.tax_id = [[6, 0, line.taxIds.filter((id) => Number.isInteger(id) && id > 0)]];
    }
    orderLines.push([0, 0, lineVals]);
  }
  if (orderLines.length === 0) {
    throw new Error('Quotation draft has no valid Odoo product lines.');
  }

  const uid = await postJsonRpc<number | false>(
    cfg,
    'common',
    'authenticate',
    [cfg.db, cfg.username, cfg.apiKey, {}],
    env,
  );
  if (!uid || typeof uid !== 'number') {
    throw new Error('Odoo quotation handoff authentication failed.');
  }

  const idempotencyKey = (draft.idempotencyKey || `amu_draft_${draft.id}`).slice(0, 120);

  // 1. Idempotency lookup: return existing quotation instead of creating a duplicate
  const existing = await postJsonRpc<Array<Record<string, unknown>>>(
    cfg,
    'object',
    'execute_kw',
    [
      cfg.db,
      uid,
      cfg.apiKey,
      'sale.order',
      'search_read',
      [[['x_idempotency_key', '=', idempotencyKey]]],
      { fields: READ_BACK_FIELDS, limit: 1 },
    ],
    env,
  );
  if (Array.isArray(existing) && existing.length > 0 && existing[0]?.id) {
    return normalizeReadBack(existing[0], { created: false, deduplicated: true });
  }

  // 2. Build draft sale.order vals using real Odoo fields & defaults
  const partnerInvoiceId = parsePositiveOdooId(draft.invoiceAddressId, 'odoo_cust_') ?? partnerId;
  const partnerShippingId = parsePositiveOdooId(draft.deliveryAddressId, 'odoo_cust_') ?? partnerId;
  const warehouseId = parsePositiveOdooId(draft.branchId, 'odoo_wh_');
  const pricelistId = parsePositiveOdooId(draft.pricelistId, '');
  const paymentTermId = parsePositiveOdooId(draft.paymentTermId, '');
  const companyId = parsePositiveOdooId(draft.companyId, '');
  const teamId = parsePositiveOdooId(draft.salesTeamId, '');

  const orderVals: Record<string, unknown> = {
    partner_id: partnerId,
    partner_invoice_id: partnerInvoiceId,
    partner_shipping_id: partnerShippingId,
    source_type: draft.sourceType || 'direct',
    picking_policy: draft.pickingPolicy || 'direct',
    client_order_ref: (draft.clientOrderRef || draft.draftNumber).slice(0, 100),
    x_idempotency_key: idempotencyKey,
    note: `<p>[AMU DRAFT HANDOFF ${draft.draftNumber}]${draft.notes ? ` ${draft.notes.replace(/[<>&]/g, '')}` : ''}</p>`,
    order_line: orderLines,
  };
  if (warehouseId) orderVals.warehouse_id = warehouseId;
  if (pricelistId) orderVals.pricelist_id = pricelistId;
  if (paymentTermId) orderVals.payment_term_id = paymentTermId;
  if (companyId) orderVals.company_id = companyId;
  if (teamId) orderVals.team_id = teamId;
  if (draft.validityDate) orderVals.validity_date = draft.validityDate;
  if (draft.paymentMethodType) orderVals.payment_method_type = draft.paymentMethodType;

  // 3. Create DRAFT quotation only (never confirm/post)
  const createdId = await postJsonRpc<number>(
    cfg,
    'object',
    'execute_kw',
    [cfg.db, uid, cfg.apiKey, 'sale.order', 'create', [orderVals]],
    env,
  );
  if (!Number.isInteger(createdId) || createdId <= 0) {
    throw new Error('Odoo did not return a valid sale.order ID.');
  }

  // 4. Read back authoritative Odoo values & computed totals
  const readBack = await postJsonRpc<Array<Record<string, unknown>>>(
    cfg,
    'object',
    'execute_kw',
    [cfg.db, uid, cfg.apiKey, 'sale.order', 'read', [[createdId], READ_BACK_FIELDS]],
    env,
  );
  if (!Array.isArray(readBack) || readBack.length === 0) {
    throw new Error(`Created Odoo sale.order #${createdId}, but failed to read back details.`);
  }
  return normalizeReadBack(readBack[0], { created: true, deduplicated: false });
}
