import type {
  Asset,
  AssetStatus,
  Branch,
  Customer,
  CustomerSegment,
  IntegrationConfig,
  InventoryItem,
  KnowledgeDoc,
  OdooModelMappingSummary,
  Product,
  ProductCategory,
  PurchaseOrder,
  PurchaseOrderStatus,
  Quotation,
  QuotationItem,
  QuotationStatus,
  ReplenishmentOpportunity,
  RetentionTier,
  SalesOrder,
  ServiceRecord,
} from '../types/enterprise.ts';
import type { OdooCustomModelOverrides } from './odooConfig.ts';

export interface OdooMappingSpec {
  domain: string;
  odooModel: string;
  fallbackModel?: string;
  standardFields: string[];
  customOrUnconfirmedFields: string[];
  confirmationRequired: boolean;
  notes: string;
}

export function getOdooMappingRegistry(
  customModels: Partial<OdooCustomModelOverrides> = {},
): OdooMappingSpec[] {
  return [
    {
      domain: 'branches',
      odooModel: 'stock.warehouse',
      standardFields: ['id', 'name', 'code', 'partner_id'],
      customOrUnconfirmedFields: ['x_manager_name'],
      confirmationRequired: false,
      notes: 'Uses Odoo warehouses as branch depots; warehouse manager name needs confirmation (`partner_id` vs custom field).',
    },
    {
      domain: 'products',
      odooModel: 'product.template',
      standardFields: ['id', 'default_code', 'name', 'categ_id', 'list_price', 'standard_price', 'description_sale', 'active'],
      customOrUnconfirmedFields: ['x_brand', 'x_model', 'x_max_discount_pct', 'x_warranty_months', 'x_yield_pages', 'x_monthly_duty_cycle', 'x_compatible_skus'],
      confirmationRequired: true,
      notes: 'Core pricing/cost (`list_price`, `standard_price`) & SKU (`default_code`) are standard; hardware attributes, brand, and max discount policy likely reside in custom `x_*` fields or product attributes.',
    },
    {
      domain: 'inventory',
      odooModel: 'stock.quant',
      fallbackModel: 'stock.warehouse.orderpoint',
      standardFields: ['id', 'product_id', 'location_id', 'warehouse_id', 'quantity', 'reserved_quantity'],
      customOrUnconfirmedFields: ['lead_time_days', 'avg_daily_demand', 'reorder_point', 'safety_stock', 'eoq'],
      confirmationRequired: true,
      notes: 'Stock positions use `stock.quant` + `stock.warehouse.orderpoint`; statistical demand/EOQ metrics are derived in AMU analytics engines unless custom Odoo fields exist.',
    },
    {
      domain: 'purchaseOrders',
      odooModel: 'purchase.order',
      standardFields: ['id', 'name', 'partner_id', 'state', 'date_planned', 'order_line', 'user_id', 'picking_type_id'],
      customOrUnconfirmedFields: ['x_rationale'],
      confirmationRequired: false,
      notes: 'Standard Odoo Purchasing (`purchase.order` + `purchase.order.line`); unit/total cost remains gated by `viewCostsAndMargins`.',
    },
    {
      domain: 'customers',
      odooModel: 'res.partner',
      standardFields: ['id', 'name', 'city', 'email', 'phone', 'user_id', 'category_id', 'customer_rank'],
      customOrUnconfirmedFields: ['x_segment', 'x_branch_id', 'x_consent_email', 'x_consent_sms', 'x_consent_whatsapp', 'x_retention_tier'],
      confirmationRequired: true,
      notes: 'Standard `res.partner` lacks native SMS/WhatsApp consent flags and AMU retention tiers; requires confirmation of custom fields or tags.',
    },
    {
      domain: 'quotations',
      odooModel: 'sale.order',
      standardFields: ['id', 'name', 'partner_id', 'state', 'order_line', 'amount_untaxed', 'amount_tax', 'amount_total', 'warehouse_id', 'payment_term_id', 'user_id', 'note'],
      customOrUnconfirmedFields: ['x_quote_version', 'x_lost_reason', 'x_approved_by'],
      confirmationRequired: false,
      notes: 'Mapped from `sale.order` in states `draft` / `sent` / `cancel`; line discounts and margin estimates checked via `sale.order.line`.',
    },
    {
      domain: 'salesOrders',
      odooModel: 'sale.order',
      standardFields: ['id', 'name', 'partner_id', 'state', 'order_line', 'amount_total', 'date_order', 'warehouse_id', 'user_id'],
      customOrUnconfirmedFields: [],
      confirmationRequired: false,
      notes: 'Mapped from confirmed `sale.order` (`state in [sale, done]`) and `sale.order.line` for deterministic forecasting.',
    },
    {
      domain: 'replenishmentOpportunities',
      odooModel: customModels.replenishmentModel || 'UNCONFIRMED_CUSTOM_MODEL',
      standardFields: [],
      customOrUnconfirmedFields: ['customerId', 'consumableSku', 'predictionBasis', 'expectedDate', 'recommendedQty', 'confidencePct', 'status'],
      confirmationRequired: true,
      notes: customModels.replenishmentModel
        ? `Configured custom model '${customModels.replenishmentModel}'; schema still requires verification against Odoo fields.`
        : 'No standard Odoo 18 model maps directly to consumables replenishment opportunities; computed by AMU intelligence or awaiting AMU custom model name.',
    },
    {
      domain: 'assets',
      odooModel: customModels.assetModel || 'maintenance.equipment',
      standardFields: ['id', 'name', 'serial_no', 'partner_id', 'assign_date', 'warranty_date', 'technician_user_id', 'location'],
      customOrUnconfirmedFields: ['x_asset_tag', 'x_monthly_page_volume', 'x_compatible_consumable_skus', 'x_branch_id'],
      confirmationRequired: true,
      notes: customModels.assetModel
        ? `Using configured Odoo asset model '${customModels.assetModel}'; verify warranty, serial, and customer ownership fields.`
        : 'Assumes Odoo `maintenance.equipment` (or `stock.lot` / custom installed-base model); confirm exact module installed in AMU Odoo 18.',
    },
    {
      domain: 'serviceRecords',
      odooModel: customModels.serviceModel || 'maintenance.request',
      standardFields: ['id', 'name', 'equipment_id', 'request_date', 'schedule_date', 'stage_id', 'user_id', 'description'],
      customOrUnconfirmedFields: ['x_labor_cost', 'x_service_cost', 'x_warranty_claim_status', 'x_parts_replaced'],
      confirmationRequired: true,
      notes: customModels.serviceModel
        ? `Using configured Odoo service model '${customModels.serviceModel}'; verify cost and warranty claim fields.`
        : 'Assumes `maintenance.request` (could be `helpdesk.ticket` or `repair.order` in AMU Odoo 18); financial costs gated by `viewCostsAndMargins`.',
    },
    {
      domain: 'knowledgeDocs',
      odooModel: 'app_native_or_knowledge.article',
      standardFields: ['id', 'name', 'body'],
      customOrUnconfirmedFields: ['category'],
      confirmationRequired: true,
      notes: 'Odoo Enterprise `knowledge.article` is optional; read-only sales playbooks may remain platform-managed.',
    },
  ];
}

export function evaluateMappingRegistryStatus(
  registry: OdooMappingSpec[],
  discoveredFieldsByModel: Record<string, Set<string> | null> = {},
): {
  mappingStatus: OdooModelMappingSummary[];
  missingRequiredModels: string[];
  missingRequiredFields: Array<{ domain: string; fields: string[] }>;
} {
  const mappingStatus: OdooModelMappingSummary[] = [];
  const missingRequiredModels: string[] = [];
  const missingRequiredFields: Array<{ domain: string; fields: string[] }> = [];

  for (const spec of registry) {
    const discovered = discoveredFieldsByModel[spec.odooModel];
    const isUnconfirmedModel =
      spec.odooModel === 'UNCONFIRMED_CUSTOM_MODEL' ||
      spec.odooModel === 'app_native_or_knowledge.article';

    if (isUnconfirmedModel || discovered === null) {
      if (discovered === null) {
        missingRequiredModels.push(`${spec.domain}:${spec.odooModel}`);
      }
      mappingStatus.push({
        domain: spec.domain,
        odooModel: spec.odooModel,
        status: discovered === null ? 'missing-in-odoo' : 'unconfirmed-custom-model',
        mappedFields: [...spec.standardFields],
        missingOrUnconfirmedFields: [...spec.customOrUnconfirmedFields],
        confirmationRequired: true,
        notes: spec.notes,
      });
      continue;
    }

    if (discovered instanceof Set) {
      const missingStd = spec.standardFields.filter((f) => !discovered.has(f));
      const missingCustom = spec.customOrUnconfirmedFields.filter((f) => !discovered.has(f));
      const allMissing = [...missingStd, ...missingCustom];
      const presentFields = [...spec.standardFields, ...spec.customOrUnconfirmedFields].filter((f) =>
        discovered.has(f),
      );
      if (missingStd.length > 0) {
        missingRequiredFields.push({ domain: spec.domain, fields: missingStd });
      }
      mappingStatus.push({
        domain: spec.domain,
        odooModel: spec.odooModel,
        status: allMissing.length === 0 ? 'mapped-standard' : 'partial-custom-fields',
        mappedFields: presentFields,
        missingOrUnconfirmedFields: allMissing,
        confirmationRequired: spec.confirmationRequired || allMissing.length > 0,
        notes: spec.notes,
      });
      continue;
    }

    // No live probe performed yet (e.g. standby synthetic mode) -> report static contract readiness
    mappingStatus.push({
      domain: spec.domain,
      odooModel: spec.odooModel,
      status: spec.confirmationRequired ? 'partial-custom-fields' : 'mapped-standard',
      mappedFields: [...spec.standardFields],
      missingOrUnconfirmedFields: [...spec.customOrUnconfirmedFields],
      confirmationRequired: spec.confirmationRequired,
      notes: spec.notes,
    });
  }

  return { mappingStatus, missingRequiredModels, missingRequiredFields };
}

export function extractMany2OneId(val: unknown): string {
  if (Array.isArray(val) && val.length >= 1) return String(val[0]);
  if (typeof val === 'number' || typeof val === 'string') return String(val);
  return '';
}

export function extractMany2OneName(val: unknown, fallback = ''): string {
  if (Array.isArray(val) && val.length >= 2 && typeof val[1] === 'string') return val[1];
  if (typeof val === 'string') return val;
  return fallback;
}

function asNumber(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function asString(val: unknown, fallback = ''): string {
  return typeof val === 'string' && val.trim() ? val.trim() : fallback;
}

function normalizeCategory(raw: string): ProductCategory {
  const lower = raw.toLowerCase();
  if (lower.includes('multifunction') || lower.includes('mfp')) return 'Multifunction Printer';
  if (lower.includes('scanner')) return 'Scanner';
  if (lower.includes('toner')) return 'Toner Cartridge';
  if (lower.includes('ink')) return 'Ink & Supplies';
  if (lower.includes('kit') || lower.includes('maintenance')) return 'Maintenance Kit';
  if (lower.includes('printer')) return 'Office Printer';
  return 'IT Hardware';
}

function normalizePoState(state: string): PurchaseOrderStatus {
  switch (state) {
    case 'purchase':
      return 'Ordered';
    case 'done':
      return 'Received';
    case 'cancel':
      return 'Cancelled';
    case 'to approve':
      return 'Pending Approval';
    default:
      return 'Pending Approval';
  }
}

function normalizeQuotationState(state: string): QuotationStatus {
  switch (state) {
    case 'sent':
      return 'Sent';
    case 'sale':
    case 'done':
      return 'Converted';
    case 'cancel':
      return 'Rejected';
    default:
      return 'Draft';
  }
}

function normalizeSegment(raw: string): CustomerSegment {
  const lower = raw.toLowerCase();
  if (lower.includes('bank') || lower.includes('finance')) return 'Banking & Finance';
  if (lower.includes('gov') || lower.includes('ngo')) return 'Government & NGO';
  if (lower.includes('edu') || lower.includes('health')) return 'Education & Healthcare';
  if (lower.includes('sme')) return 'SME';
  return 'Corporate Enterprise';
}

export function mapOdooWarehouseToBranch(raw: Record<string, unknown>): Branch {
  const id = `odoo_wh_${asString(String(raw.id ?? ''), '0')}`;
  const code = asString(raw.code, 'ODOO-WH');
  return {
    id,
    name: asString(raw.name, `Warehouse ${code}`),
    city: asString(raw.x_city, extractMany2OneName(raw.partner_id, code)),
    warehouseCode: code,
    managerName: asString(raw.x_manager_name, 'Assigned in Odoo 18'),
  };
}

export function mapOdooProductToDto(
  raw: Record<string, unknown>,
  warnings: Set<string>,
): Product {
  const id = `odoo_prod_${String(raw.id ?? '0')}`;
  const sku = asString(raw.default_code, `ODOO-SKU-${String(raw.id ?? '0')}`);
  const categoryName = extractMany2OneName(raw.categ_id, 'IT Hardware');
  if (raw.standard_price === undefined) {
    warnings.add('product.template.standard_price missing in Odoo response');
  }
  return {
    id,
    sku,
    name: asString(raw.name, sku),
    brand: asString(raw.x_brand, 'Unmapped (Odoo)'),
    model: asString(raw.x_model, sku),
    category: normalizeCategory(categoryName),
    sellingPrice: Math.max(0, asNumber(raw.list_price, 0)),
    costPrice: Math.max(0, asNumber(raw.standard_price, 0)),
    maxDiscountPct: Math.max(0, Math.min(50, asNumber(raw.x_max_discount_pct, 10))),
    warrantyMonths: Math.max(0, Math.round(asNumber(raw.x_warranty_months, 12))),
    yieldPages: asNumber(raw.x_yield_pages, 0) || undefined,
    monthlyDutyCycle: asNumber(raw.x_monthly_duty_cycle, 0) || undefined,
    supplierName: extractMany2OneName(raw.seller_ids, 'Odoo Vendor'),
    specsSummary: asString(raw.description_sale, asString(raw.name, sku)).slice(0, 500),
    compatibleSkus: Array.isArray(raw.x_compatible_skus)
      ? raw.x_compatible_skus.map((s) => String(s)).slice(0, 15)
      : undefined,
    active: raw.active !== false,
  };
}

export function mapOdooQuantToInventory(
  raw: Record<string, unknown>,
  productsByOdooId: Map<string, Product>,
  defaultBranchId: string,
): InventoryItem {
  const odooProdId = extractMany2OneId(raw.product_id);
  const matchedProd = productsByOdooId.get(`odoo_prod_${odooProdId}`);
  const warehouseOdooId = extractMany2OneId(raw.warehouse_id);
  const branchId = warehouseOdooId ? `odoo_wh_${warehouseOdooId}` : defaultBranchId;

  return {
    id: `odoo_inv_${String(raw.id ?? '0')}`,
    productId: matchedProd?.id || `odoo_prod_${odooProdId || '0'}`,
    sku: matchedProd?.sku || asString(raw.default_code, `ODOO-${odooProdId || '0'}`),
    branchId,
    availableQty: Math.max(0, Math.round(asNumber(raw.quantity, 0))),
    committedQty: Math.max(0, Math.round(asNumber(raw.reserved_quantity, 0))),
    onOrderQty: Math.max(0, Math.round(asNumber(raw.incoming_qty, 0))),
    leadTimeDays: Math.max(1, Math.round(asNumber(raw.x_lead_time_days, 10))),
    avgDailyDemand: Math.max(0, asNumber(raw.x_avg_daily_demand, 0)),
    reorderPoint: Math.max(0, Math.round(asNumber(raw.product_min_qty, 5))),
    safetyStock: Math.max(0, Math.round(asNumber(raw.x_safety_stock, 2))),
    eoq: Math.max(1, Math.round(asNumber(raw.x_eoq, 10))),
    updatedBy: 'odoo-18-readonly',
  };
}

export function mapOdooPurchaseOrderToDto(
  raw: Record<string, unknown>,
  defaultBranchId: string,
): PurchaseOrder {
  const poNum = asString(raw.name, `ODOO-PO-${String(raw.id ?? '0')}`);
  const warehouseId = extractMany2OneId(raw.warehouse_id);
  const prodName = extractMany2OneName(raw.product_id, 'Odoo Purchase Line');
  const qty = Math.max(1, Math.round(asNumber(raw.product_qty, 1)));
  const unitCost = Math.max(0, asNumber(raw.price_unit, 0));
  return {
    id: `odoo_po_${String(raw.id ?? '0')}`,
    poNumber: poNum,
    productId: `odoo_prod_${extractMany2OneId(raw.product_id) || '0'}`,
    sku: asString(raw.x_sku, poNum),
    productName: prodName,
    branchId: warehouseId ? `odoo_wh_${warehouseId}` : defaultBranchId,
    supplierName: extractMany2OneName(raw.partner_id, 'Odoo Supplier'),
    quantity: qty,
    unitCost,
    totalCost: Math.max(0, asNumber(raw.amount_total, qty * unitCost)),
    status: normalizePoState(asString(raw.state, 'draft')),
    rationale: asString(raw.x_rationale, 'Read-only purchase order from Odoo 18.'),
    requestedByUid: extractMany2OneId(raw.user_id) || 'odoo',
  };
}

export function mapOdooPartnerToCustomer(
  raw: Record<string, unknown>,
  defaultBranchId: string,
  warnings: Set<string>,
): Customer {
  if (raw.x_consent_email === undefined) {
    warnings.add('res.partner missing x_consent_email/sms/whatsapp flags (defaulting false for safety)');
  }
  const branchRaw = extractMany2OneId(raw.x_branch_id);
  const tierRaw = asString(raw.x_retention_tier, 'Loyal');
  const retentionTier: RetentionTier =
    tierRaw === 'High-Value' || tierRaw === 'At-Risk' || tierRaw === 'Inactive'
      ? tierRaw
      : 'Loyal';

  return {
    id: `odoo_cust_${String(raw.id ?? '0')}`,
    name: asString(raw.name, `Partner ${String(raw.id ?? '0')}`),
    segment: normalizeSegment(asString(raw.x_segment, '')),
    city: asString(raw.city, 'Unknown'),
    branchId: branchRaw ? `odoo_wh_${branchRaw}` : defaultBranchId,
    contactName: asString(raw.x_contact_name, asString(raw.name, 'Primary Contact')),
    contactEmail: asString(raw.email, ''),
    contactPhone: asString(raw.phone, '') || undefined,
    consentEmail: raw.x_consent_email === true,
    consentSms: raw.x_consent_sms === true,
    consentWhatsapp: raw.x_consent_whatsapp === true,
    lifetimeValue: Math.max(0, asNumber(raw.total_invoiced, 0)),
    purchaseFrequencyDays: Math.max(1, Math.round(asNumber(raw.x_purchase_frequency_days, 45))),
    lastPurchaseDate: asString(raw.x_last_purchase_date, '') || undefined,
    retentionTier,
  };
}

export function mapOdooSaleOrderToQuotation(
  raw: Record<string, unknown>,
  defaultBranchId: string,
): Quotation {
  const warehouseId = extractMany2OneId(raw.warehouse_id);
  const items: QuotationItem[] = Array.isArray(raw.mapped_items)
    ? (raw.mapped_items as QuotationItem[])
    : [
        {
          productId: 'odoo_line_summary',
          sku: asString(raw.name, 'ODOO-LINE'),
          name: 'Odoo Quotation Line Summary',
          quantity: 1,
          unitPrice: Math.max(0, asNumber(raw.amount_untaxed, 0)),
          lineTotal: Math.max(0, asNumber(raw.amount_untaxed, 0)),
        },
      ];

  return {
    id: `odoo_qt_${String(raw.id ?? '0')}`,
    quoteNumber: asString(raw.name, `SO-${String(raw.id ?? '0')}`),
    version: Math.max(1, Math.round(asNumber(raw.x_quote_version, 1))),
    customerId: `odoo_cust_${extractMany2OneId(raw.partner_id) || '0'}`,
    customerName: extractMany2OneName(raw.partner_id, 'Odoo Customer'),
    branchId: warehouseId ? `odoo_wh_${warehouseId}` : defaultBranchId,
    status: normalizeQuotationState(asString(raw.state, 'draft')),
    items,
    subtotal: Math.max(0, asNumber(raw.amount_untaxed, 0)),
    discountPct: Math.max(0, Math.min(50, asNumber(raw.x_discount_pct, 0))),
    taxAmount: Math.max(0, asNumber(raw.amount_tax, 0)),
    totalAmount: Math.max(0, asNumber(raw.amount_total, 0)),
    paymentTerms: extractMany2OneName(raw.payment_term_id, '') || undefined,
    notes: asString(raw.note, '') || undefined,
    createdByUid: extractMany2OneId(raw.user_id) || 'odoo',
  };
}

export function mapOdooSaleOrderToSalesOrder(
  raw: Record<string, unknown>,
  defaultBranchId: string,
): SalesOrder {
  const warehouseId = extractMany2OneId(raw.warehouse_id);
  const dateRaw = asString(raw.date_order, new Date().toISOString().slice(0, 10));
  return {
    id: `odoo_so_${String(raw.id ?? '0')}`,
    orderNumber: asString(raw.name, `SO-${String(raw.id ?? '0')}`),
    customerId: `odoo_cust_${extractMany2OneId(raw.partner_id) || '0'}`,
    customerName: extractMany2OneName(raw.partner_id, 'Odoo Customer'),
    branchId: warehouseId ? `odoo_wh_${warehouseId}` : defaultBranchId,
    productId: `odoo_prod_${extractMany2OneId(raw.product_id) || '0'}`,
    sku: asString(raw.x_sku, asString(raw.name, 'ODOO-SKU')),
    quantity: Math.max(1, Math.round(asNumber(raw.product_uom_qty, 1))),
    totalAmount: Math.max(0, asNumber(raw.amount_total, 0)),
    orderDate: dateRaw.slice(0, 10),
    createdByUid: extractMany2OneId(raw.user_id) || 'odoo',
  };
}

export function mapOdooEquipmentToAsset(
  raw: Record<string, unknown>,
  defaultBranchId: string,
): Asset {
  const branchRaw = extractMany2OneId(raw.x_branch_id);
  const statusRaw = asString(raw.x_status, 'Active');
  const status: AssetStatus =
    statusRaw === 'Service Required' ||
    statusRaw === 'Decommissioned' ||
    statusRaw === 'Pending Refresh'
      ? statusRaw
      : 'Active';
  const installDate = asString(raw.assign_date, '2024-01-01').slice(0, 10);
  const warrantyDate = asString(raw.warranty_date, '2026-01-01').slice(0, 10);
  return {
    id: `odoo_ast_${String(raw.id ?? '0')}`,
    assetTag: asString(raw.x_asset_tag, `ODOO-AST-${String(raw.id ?? '0')}`),
    serialNumber: asString(raw.serial_no, `UNSET-SN-${String(raw.id ?? '0')}`),
    productId: `odoo_prod_${extractMany2OneId(raw.product_id) || '0'}`,
    sku: asString(raw.x_sku, 'UNMAPPED-SKU'),
    brand: asString(raw.x_brand, 'Odoo Asset'),
    model: asString(raw.name, 'Hardware Asset'),
    customerId: `odoo_cust_${extractMany2OneId(raw.partner_id) || '0'}`,
    customerName: extractMany2OneName(raw.partner_id, 'Odoo Customer'),
    branchId: branchRaw ? `odoo_wh_${branchRaw}` : defaultBranchId,
    installationLocation: asString(raw.location, 'Customer Site'),
    installationDate: installDate,
    warrantyStart: installDate,
    warrantyExpiry: warrantyDate,
    status,
    assignedTechnician: extractMany2OneName(raw.technician_user_id, '') || undefined,
    monthlyPageVolume: asNumber(raw.x_monthly_page_volume, 0) || undefined,
    compatibleConsumableSkus: Array.isArray(raw.x_compatible_consumable_skus)
      ? raw.x_compatible_consumable_skus.map((s) => String(s)).slice(0, 10)
      : undefined,
    createdByUid: 'odoo',
  };
}

export function mapOdooServiceToRecord(
  raw: Record<string, unknown>,
): ServiceRecord {
  const stageName = extractMany2OneName(raw.stage_id, 'Open').toLowerCase();
  const resolutionStatus: ServiceRecord['resolutionStatus'] =
    stageName.includes('done') || stageName.includes('repaired') || stageName.includes('resolved')
      ? 'Resolved'
      : stageName.includes('progress')
        ? 'In Progress'
        : 'Open';

  return {
    id: `odoo_srv_${String(raw.id ?? '0')}`,
    assetId: `odoo_ast_${extractMany2OneId(raw.equipment_id) || '0'}`,
    serialNumber: asString(raw.x_serial_no, `SN-${extractMany2OneId(raw.equipment_id) || '0'}`),
    customerId: `odoo_cust_${extractMany2OneId(raw.partner_id) || '0'}`,
    customerName: extractMany2OneName(raw.partner_id, 'Odoo Customer'),
    faultDescription: asString(raw.name, 'Maintenance request'),
    diagnosis: asString(raw.description, '') || undefined,
    partsReplaced: asString(raw.x_parts_replaced, '') || undefined,
    laborCost: Math.max(0, asNumber(raw.x_labor_cost, 0)),
    serviceCost: Math.max(0, asNumber(raw.x_service_cost, 0)),
    warrantyClaimStatus: 'Claim Pending',
    technicianName: extractMany2OneName(raw.user_id, 'Assigned Technician'),
    serviceDate: asString(raw.request_date, new Date().toISOString().slice(0, 10)).slice(0, 10),
    nextMaintenanceDate: asString(raw.schedule_date, '')?.slice(0, 10) || undefined,
    resolutionStatus,
    createdByUid: 'odoo',
  };
}

export function buildLiveOdooIntegrationRecord(healthy: boolean, lastSyncAt?: string): IntegrationConfig {
  return {
    id: 'int_odoo18_readonly',
    name: 'AMU Odoo 18 ERP Connector (Read-Only)',
    category: 'ERP',
    status: healthy ? 'Connected' : 'Error',
    syncSchedule: 'On-Demand Server Read-Only RPC',
    lastSyncAt: lastSyncAt || 'Not retrieved',
    recordsSynced: 0,
    updatedByUid: 'server-adapter',
  };
}

export type MappedOdooPlaceholderKnowledge = KnowledgeDoc[];
export type MappedOdooPlaceholderReplenishment = ReplenishmentOpportunity[];
