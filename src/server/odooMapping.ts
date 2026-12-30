import type {
  Asset,
  AssetStatus,
  Branch,
  Customer,
  CustomerSegment,
  GoodsReceiptRecord,
  IntegrationConfig,
  InventoryItem,
  KnowledgeDoc,
  OdooModelMappingSummary,
  Product,
  ProductCategory,
  ProductLifecycleStatus,
  ProductRecordProvenance,
  ProductType,
  PurchaseOrder,
  PurchaseOrderStatus,
  Quotation,
  QuotationItem,
  QuotationStatus,
  ReplenishmentOpportunity,
  ReplenishmentStatus,
  RetentionTier,
  SalesOrder,
  ServiceRecord,
} from '../types/enterprise.ts';
import { UNASSIGNED_BRANCH_ID } from './domainDataSource.ts';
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
      standardFields: ['id', 'name', 'code', 'partner_id', 'lot_stock_id'],
      customOrUnconfirmedFields: ['x_city', 'x_manager_name'],
      confirmationRequired: false,
      notes: 'Uses Odoo warehouses (`stock.warehouse`) joined with `partner_id` (`res.partner.city`) for branch location; manager name requires custom field confirmation.',
    },
    {
      domain: 'products',
      odooModel: 'product.product',
      fallbackModel: 'product.template',
      standardFields: [
        'id',
        'product_tmpl_id',
        'default_code',
        'name',
        'display_name',
        'categ_id',
        'lst_price',
        'standard_price',
        'active',
      ],
      customOrUnconfirmedFields: [
        'x_brand',
        'x_model',
        'x_max_discount_pct',
        'x_warranty_months',
        'x_yield_pages',
        'x_monthly_duty_cycle',
        'x_compatible_skus',
      ],
      confirmationRequired: true,
      notes: 'Canonical catalog maps `product.product` variants joined to `product.template` and `product.supplierinfo` (vendor + lead time). Hardware custom `x_*` fields require Sales Intelligence confirmation.',
    },
    {
      domain: 'inventory',
      odooModel: 'stock.quant',
      fallbackModel: 'stock.warehouse.orderpoint',
      standardFields: ['id', 'product_id', 'location_id', 'warehouse_id', 'quantity', 'reserved_quantity'],
      customOrUnconfirmedFields: [
        'x_lead_time_days',
        'x_avg_daily_demand',
        'x_safety_stock',
        'x_eoq',
      ],
      confirmationRequired: true,
      notes: 'Internal stock positions (`stock.location.usage = internal`) aggregated by `(product.product, warehouse)` and joined with `stock.warehouse.orderpoint` (`product_min_qty`).',
    },
    {
      domain: 'purchaseOrders',
      odooModel: 'purchase.order',
      fallbackModel: 'purchase.order.line',
      standardFields: ['id', 'name', 'partner_id', 'state', 'date_order', 'date_planned', 'amount_total', 'order_line', 'user_id', 'picking_type_id'],
      customOrUnconfirmedFields: ['x_rationale'],
      confirmationRequired: false,
      notes: 'Hydrates `purchase.order` + `purchase.order.line` via `order_id`, deriving warehouse ownership via `picking_type_id -> stock.picking.type.warehouse_id`.',
    },
    {
      domain: 'goodsReceipts',
      odooModel: 'stock.picking',
      fallbackModel: 'stock.move',
      standardFields: ['id', 'name', 'picking_type_id', 'state', 'location_id', 'location_dest_id'],
      customOrUnconfirmedFields: ['origin', 'scheduled_date', 'date_done', 'company_id'],
      confirmationRequired: false,
      notes: 'Filters incoming receipts via `stock.picking.type.code = incoming` and hydrates `stock.move` lines (`product_id`, `product_uom_qty`, `quantity`/`quantity_done`) read-only.',
    },
    {
      domain: 'customers',
      odooModel: 'res.partner',
      standardFields: ['id', 'name', 'is_company', 'parent_id', 'type', 'city', 'email', 'phone', 'user_id', 'category_id', 'customer_rank'],
      customOrUnconfirmedFields: ['total_invoiced', 'x_segment', 'x_branch_id', 'x_consent_email', 'x_consent_sms', 'x_consent_whatsapp', 'x_retention_tier'],
      confirmationRequired: true,
      notes: 'Includes active customers (`customer_rank > 0`) and prospects referenced on `sale.order`. Standard `res.partner` lacks branch, consent flags, and retention tiers.',
    },
    {
      domain: 'quotations',
      odooModel: 'sale.order',
      fallbackModel: 'sale.order.line',
      standardFields: ['id', 'name', 'partner_id', 'state', 'order_line', 'amount_untaxed', 'amount_tax', 'amount_total', 'warehouse_id', 'payment_term_id', 'user_id', 'note'],
      customOrUnconfirmedFields: ['x_quote_version', 'x_lost_reason', 'x_approved_by'],
      confirmationRequired: false,
      notes: 'Mapped from `sale.order` in states `draft` / `sent` / `cancel` with real `sale.order.line` hydration via `order_id`.',
    },
    {
      domain: 'salesOrders',
      odooModel: 'sale.order',
      fallbackModel: 'sale.order.line',
      standardFields: ['id', 'name', 'partner_id', 'state', 'order_line', 'amount_total', 'date_order', 'warehouse_id', 'user_id'],
      customOrUnconfirmedFields: [],
      confirmationRequired: false,
      notes: 'Mapped from confirmed `sale.order` (`state = sale`) hydrated with `sale.order.line` product, SKU, and quantities for deterministic forecasting.',
    },
    {
      domain: 'replenishmentOpportunities',
      odooModel: customModels.replenishmentModel || 'UNCONFIRMED_CUSTOM_MODEL',
      standardFields: [],
      customOrUnconfirmedFields: ['customerId', 'consumableSku', 'predictionBasis', 'expectedDate', 'recommendedQty', 'confidencePct', 'status'],
      confirmationRequired: true,
      notes: customModels.replenishmentModel
        ? `Configured custom model '${customModels.replenishmentModel}'; queried read-only and verified via fields_get.`
        : 'No standard Odoo 18 model maps directly to consumables replenishment opportunities; awaiting custom model name.',
    },
    {
      domain: 'assets',
      odooModel: customModels.assetModel || 'maintenance.equipment',
      standardFields: ['id', 'name', 'serial_no', 'assign_date', 'warranty_date', 'technician_user_id', 'location'],
      customOrUnconfirmedFields: ['x_customer_id', 'x_branch_id', 'x_asset_tag', 'x_sku', 'x_brand', 'x_status', 'x_monthly_page_volume', 'x_compatible_consumable_skus'],
      confirmationRequired: true,
      notes: customModels.assetModel
        ? `Using configured Odoo asset model '${customModels.assetModel}'; verify customer ownership, branch, and serial fields.`
        : 'Standard `maintenance.equipment` tracks internal equipment (`partner_id` is Vendor, not Customer); confirm installed-base/customer-asset model.',
    },
    {
      domain: 'serviceRecords',
      odooModel: customModels.serviceModel || 'maintenance.request',
      standardFields: ['id', 'name', 'equipment_id', 'request_date', 'schedule_date', 'stage_id', 'user_id', 'description'],
      customOrUnconfirmedFields: ['x_labor_cost', 'x_service_cost', 'x_warranty_claim_status', 'x_parts_replaced'],
      confirmationRequired: true,
      notes: customModels.serviceModel
        ? `Using configured Odoo service model '${customModels.serviceModel}'; verify cost and warranty claim fields.`
        : 'Standard `maintenance.request` has no `partner_id` customer link (could be `helpdesk.ticket` or `repair.order` in Sales Intelligence Odoo 18); financial costs gated by `viewCostsAndMargins`.',
    },
    {
      domain: 'knowledgeDocs',
      odooModel: customModels.knowledgeModel || 'app_native_or_knowledge.article',
      standardFields: ['id', 'name', 'body'],
      customOrUnconfirmedFields: ['category'],
      confirmationRequired: !customModels.knowledgeModel,
      notes: customModels.knowledgeModel
        ? `Using configured Odoo knowledge model '${customModels.knowledgeModel}'.`
        : 'Platform-managed knowledge playbooks are preserved in Odoo mode unless ODOO_MODEL_KNOWLEDGE is configured.',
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
  if (Array.isArray(val) && val.length >= 1 && val[0] !== false && val[0] !== null) {
    return String(val[0]);
  }
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  if (typeof val === 'string' && val.trim()) return val.trim();
  return '';
}

export function extractMany2OneName(val: unknown, fallback = ''): string {
  if (Array.isArray(val) && val.length >= 2 && typeof val[1] === 'string' && val[1].trim()) {
    return val[1].trim();
  }
  if (typeof val === 'string' && val.trim()) return val.trim();
  return fallback;
}

function asNumber(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function asString(val: unknown, fallback = ''): string {
  return typeof val === 'string' && val.trim() ? val.trim() : fallback;
}

export function normalizeCategory(raw: string): ProductCategory {
  const lower = raw.toLowerCase();
  if (lower.includes('multifunction') || lower.includes('mfp')) return 'Multifunction Printer';
  if (lower.includes('scanner')) return 'Scanner';
  if (lower.includes('toner')) return 'Toner Cartridge';
  if (lower.includes('ink')) return 'Ink & Supplies';
  if (lower.includes('kit') || lower.includes('maintenance')) return 'Maintenance Kit';
  if (lower.includes('printer')) return 'Office Printer';
  if (lower.includes('laptop') || lower.includes('notebook') || lower.includes('desktop') || lower.includes('workstation') || lower.includes('computer')) {
    return 'Computers & Laptops';
  }
  if (lower.includes('server') || lower.includes('storage') || lower.includes('nas') || lower.includes('san')) {
    return 'Servers & Storage';
  }
  if (lower.includes('network') || lower.includes('switch') || lower.includes('router') || lower.includes('firewall') || lower.includes('access point') || lower.includes('wifi')) {
    return 'Networking Equipment';
  }
  if (lower.includes('monitor') || lower.includes('display') || lower.includes('screen')) {
    return 'Monitors & Displays';
  }
  if (lower.includes('ups') || lower.includes('power') || lower.includes('pdu') || lower.includes('inverter')) {
    return 'Power Protection & UPS';
  }
  if (lower.includes('software') || lower.includes('license') || lower.includes('subscription') || lower.includes('os')) {
    return 'Software & Licensing';
  }
  if (lower.includes('accessor') || lower.includes('peripheral') || lower.includes('dock') || lower.includes('keyboard') || lower.includes('mouse') || lower.includes('cable')) {
    return 'Accessories & Peripherals';
  }
  if (lower.includes('infrastructure') || lower.includes('rack') || lower.includes('cabinet') || lower.includes('patch panel')) {
    return 'Infrastructure Components';
  }
  return 'IT Hardware';
}

function deriveProductTypeFromCategory(category: ProductCategory): ProductType {
  switch (category) {
    case 'Toner Cartridge':
    case 'Ink & Supplies':
    case 'Maintenance Kit':
      return 'Consumable';
    case 'Software & Licensing':
      return 'Software';
    case 'Accessories & Peripherals':
      return 'Accessory';
    case 'Infrastructure Components':
    case 'Networking Equipment':
    case 'Power Protection & UPS':
      return 'Infrastructure';
    default:
      return 'Hardware';
  }
}

const ODOO_PRODUCT_PROVENANCE: ProductRecordProvenance = {
  source: 'odoo-live',
  isSynthetic: false,
  authoritativeForBusinessOps: true,
  label: 'Odoo 18 Authoritative Catalog',
};

function normalizePoState(state: string): PurchaseOrderStatus {
  switch (state) {
    case 'purchase':
      return 'Ordered';
    case 'done':
      return 'Received';
    case 'cancel':
      return 'Cancelled';
    case 'to approve':
    case 'draft':
    case 'sent':
    default:
      return 'Pending Approval';
  }
}

function normalizeQuotationState(state: string): QuotationStatus {
  switch (state) {
    case 'sent':
      return 'Sent';
    case 'sale':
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

export function mapOdooWarehouseToBranch(
  raw: Record<string, unknown>,
  partnerCityByOdooId: Map<string, string> = new Map(),
): Branch {
  const rawId = asString(String(raw.id ?? ''), '0');
  const id = `odoo_wh_${rawId}`;
  const code = asString(raw.code, 'ODOO-WH');
  const partnerId = extractMany2OneId(raw.partner_id);
  const partnerCity = partnerId ? partnerCityByOdooId.get(partnerId) : undefined;
  return {
    id,
    name: asString(raw.name, `Warehouse ${code}`),
    city: asString(raw.x_city, partnerCity || 'Unconfirmed'),
    warehouseCode: code,
    managerName: asString(raw.x_manager_name, 'Unassigned in Odoo'),
  };
}

export interface SupplierInfoMatch {
  supplierName: string;
  delayDays?: number;
}

export function mapOdooVariantToProduct(
  variant: Record<string, unknown>,
  template: Record<string, unknown> | undefined,
  supplier: SupplierInfoMatch | undefined,
  warnings: Set<string>,
): Product {
  const variantId = String(variant.id ?? '0');
  const id = `odoo_prod_${variantId}`;
  const sku =
    asString(variant.default_code, '') ||
    asString(template?.default_code, '') ||
    `ODOO-SKU-${variantId}`;
  const name =
    asString(variant.display_name, '') ||
    asString(variant.name, '') ||
    asString(template?.name, sku);
  const categoryName = extractMany2OneName(
    variant.categ_id ?? template?.categ_id,
    'IT Hardware',
  );
  const sellingPrice = Math.max(
    0,
    asNumber(variant.lst_price ?? template?.list_price, 0),
  );
  const rawCost = variant.standard_price ?? template?.standard_price;
  if (rawCost === undefined) {
    warnings.add('product.product.standard_price missing in Odoo response');
  }

  const brandSource = variant.x_brand ?? template?.x_brand;
  const modelSource = variant.x_model ?? template?.x_model;
  const maxDiscSource = variant.x_max_discount_pct ?? template?.x_max_discount_pct;
  const warrantySource = variant.x_warranty_months ?? template?.x_warranty_months;
  const yieldSource = variant.x_yield_pages ?? template?.x_yield_pages;
  const dutySource = variant.x_monthly_duty_cycle ?? template?.x_monthly_duty_cycle;
  const compatSource = variant.x_compatible_skus ?? template?.x_compatible_skus;

  if (brandSource === undefined) {
    warnings.add('Odoo product custom attributes (`x_brand`, `x_model`, `x_max_discount_pct`) unconfirmed; using safe defaults.');
  }

  const category = normalizeCategory(categoryName);
  const brand = asString(brandSource, 'Unavailable');
  const active = variant.active !== false && template?.active !== false;
  const lifecycleStatus: ProductLifecycleStatus = active ? 'Active' : 'End of Sale';
  const variantDisplay = asString(variant.display_name, '');
  const templateName = asString(template?.name, '');
  const variantLabel =
    variantDisplay && templateName && variantDisplay !== templateName
      ? variantDisplay
      : undefined;
  const rawSpecText = asString(
    variant.specification ??
      template?.specification ??
      variant.x_web_specs ??
      template?.x_web_specs ??
      template?.description_sale ??
      variant.description_sale,
    '',
  ).trim();

  return {
    id,
    sku,
    name,
    brand,
    manufacturer: brandSource ? brand : undefined,
    model: asString(modelSource, 'Unavailable'),
    variant: variantLabel,
    category,
    subcategory: categoryName !== category ? categoryName : undefined,
    productType: deriveProductTypeFromCategory(category),
    lifecycleStatus,
    sellingPrice,
    costPrice: Math.max(0, asNumber(rawCost, 0)),
    maxDiscountPct: maxDiscSource !== undefined ? Math.max(0, Math.min(50, asNumber(maxDiscSource, 0))) : 0,
    warrantyMonths: warrantySource !== undefined ? Math.max(0, Math.round(asNumber(warrantySource, 0))) : 0,
    yieldPages: asNumber(yieldSource, 0) || undefined,
    monthlyDutyCycle: asNumber(dutySource, 0) || undefined,
    supplierName: supplier?.supplierName || 'Unassigned Vendor',
    specsSummary: rawSpecText ? rawSpecText.slice(0, 500) : 'Unavailable in Odoo catalog',
    uomId: extractMany2OneId(variant.uom_id ?? template?.uom_id) || undefined,
    uomName: extractMany2OneName(variant.uom_id ?? template?.uom_id, '') || undefined,
    taxIds: Array.isArray(variant.taxes_id ?? template?.taxes_id)
      ? ((variant.taxes_id ?? template?.taxes_id) as unknown[])
          .map((t) => Number(t))
          .filter((n) => Number.isInteger(n) && n > 0)
      : undefined,
    compatibleSkus: Array.isArray(compatSource)
      ? compatSource.map((s) => String(s)).slice(0, 15)
      : undefined,
    specifications: Array.isArray(compatSource)
      ? {
          compatibleWithSkus: compatSource.map((s) => String(s)).slice(0, 15),
        }
      : undefined,
    provenance: { ...ODOO_PRODUCT_PROVENANCE },
    active,
  };
}

export interface InternalLocationInfo {
  id: string;
  warehouseId: string | null;
  completeName: string;
}

export function aggregateOdooQuantsToInventory(params: {
  quants: Array<Record<string, unknown>>;
  internalLocationsById: Map<string, InternalLocationInfo>;
  productsByVariantId: Map<string, Product>;
  orderpointsByVariantWarehouse: Map<string, number>;
  maxStockByVariantWarehouse?: Map<string, number>;
  incomingByVariantWarehouse: Map<string, number>;
  leadTimeByVariantId: Map<string, number>;
  warnings: Set<string>;
}): InventoryItem[] {
  const {
    quants,
    internalLocationsById,
    productsByVariantId,
    orderpointsByVariantWarehouse,
    maxStockByVariantWarehouse,
    incomingByVariantWarehouse,
    leadTimeByVariantId,
    warnings,
  } = params;

  const grouped = new Map<
    string,
    {
      variantOdooId: string;
      branchId: string;
      warehouseOdooId: string | null;
      availableQty: number;
      committedQty: number;
      leadTimeDays?: number;
      avgDailyDemand?: number;
      safetyStock?: number;
      eoq?: number;
    }
  >();

  let excludedNonInternalCount = 0;
  let unassignedBranchQuantCount = 0;

  for (const raw of quants) {
    const locId = extractMany2OneId(raw.location_id);
    const locInfo = locId ? internalLocationsById.get(locId) : undefined;
    if (!locInfo) {
      excludedNonInternalCount += 1;
      continue;
    }

    const variantOdooId = extractMany2OneId(raw.product_id);
    if (!variantOdooId) continue;

    const quantWhId = extractMany2OneId(raw.warehouse_id) || locInfo.warehouseId || '';
    const branchId = quantWhId ? `odoo_wh_${quantWhId}` : UNASSIGNED_BRANCH_ID;
    if (!quantWhId) {
      unassignedBranchQuantCount += 1;
    }

    const key = `${variantOdooId}::${branchId}`;
    const existing = grouped.get(key) ?? {
      variantOdooId,
      branchId,
      warehouseOdooId: quantWhId || null,
      availableQty: 0,
      committedQty: 0,
    };

    existing.availableQty += asNumber(raw.quantity, 0);
    existing.committedQty += asNumber(raw.reserved_quantity, 0);

    if (raw.x_lead_time_days !== undefined && existing.leadTimeDays === undefined) {
      const leadTimeDays = Number(raw.x_lead_time_days);
      if (Number.isFinite(leadTimeDays) && leadTimeDays >= 0) {
        existing.leadTimeDays = Math.round(leadTimeDays);
      }
    }
    if (raw.x_avg_daily_demand !== undefined && existing.avgDailyDemand === undefined) {
      const avgDailyDemand = Number(raw.x_avg_daily_demand);
      if (Number.isFinite(avgDailyDemand) && avgDailyDemand >= 0) {
        existing.avgDailyDemand = avgDailyDemand;
      }
    }
    if (raw.x_safety_stock !== undefined && existing.safetyStock === undefined) {
      const safetyStock = Number(raw.x_safety_stock);
      if (Number.isFinite(safetyStock) && safetyStock >= 0) {
        existing.safetyStock = Math.round(safetyStock);
      }
    }
    if (raw.x_eoq !== undefined && existing.eoq === undefined) {
      const eoq = Number(raw.x_eoq);
      if (Number.isFinite(eoq) && eoq >= 0) {
        existing.eoq = Math.round(eoq);
      }
    }

    grouped.set(key, existing);
  }

  if (excludedNonInternalCount > 0) {
    warnings.add(
      `Excluded ${excludedNonInternalCount} stock.quant record(s) outside confirmed internal warehouse locations.`,
    );
  }
  if (unassignedBranchQuantCount > 0) {
    warnings.add(
      `${unassignedBranchQuantCount} internal stock.quant record(s) had no confirmed warehouse ownership and were scoped to '${UNASSIGNED_BRANCH_ID}'.`,
    );
  }

  // Ensure orderpoint-only (0 stock) warehouse positions are represented too
  for (const [opKey] of orderpointsByVariantWarehouse.entries()) {
    const [variantOdooId, whOdooId] = opKey.split('::');
    const branchId = whOdooId ? `odoo_wh_${whOdooId}` : UNASSIGNED_BRANCH_ID;
    const aggKey = `${variantOdooId}::${branchId}`;
    if (!grouped.has(aggKey)) {
      grouped.set(aggKey, {
        variantOdooId,
        branchId,
        warehouseOdooId: whOdooId || null,
        availableQty: 0,
        committedQty: 0,
      });
    }
  }

  const items: InventoryItem[] = [];
  for (const entry of grouped.values()) {
    const matchedProd = productsByVariantId.get(entry.variantOdooId);
    const opKey = entry.warehouseOdooId ? `${entry.variantOdooId}::${entry.warehouseOdooId}` : '';
    const reorderPoint = opKey && orderpointsByVariantWarehouse.has(opKey)
      ? Math.max(0, Math.round(orderpointsByVariantWarehouse.get(opKey)!))
      : undefined;
    const incoming = opKey && incomingByVariantWarehouse.has(opKey)
      ? Math.max(0, Math.round(incomingByVariantWarehouse.get(opKey)!))
      : 0;
    const maxStockLevel =
      opKey && maxStockByVariantWarehouse?.has(opKey)
        ? Math.max(0, Math.round(maxStockByVariantWarehouse.get(opKey)!))
        : undefined;
    const supplierLeadTime = leadTimeByVariantId.get(entry.variantOdooId);

    items.push({
      id: `odoo_inv_${entry.variantOdooId}_${entry.branchId}`,
      productId: matchedProd?.id || `odoo_prod_${entry.variantOdooId}`,
      sku: matchedProd?.sku || `ODOO-SKU-${entry.variantOdooId}`,
      branchId: entry.branchId,
      availableQty: Math.max(0, Math.round(entry.availableQty)),
      committedQty: Math.max(0, Math.round(entry.committedQty)),
      onOrderQty: incoming,
      ...(entry.leadTimeDays !== undefined || supplierLeadTime !== undefined
        ? { leadTimeDays: entry.leadTimeDays ?? supplierLeadTime }
        : {}),
      ...(entry.avgDailyDemand !== undefined ? { avgDailyDemand: entry.avgDailyDemand } : {}),
      ...(reorderPoint !== undefined ? { reorderPoint } : {}),
      ...(maxStockLevel !== undefined ? { maxStockLevel } : {}),
      ...(entry.safetyStock !== undefined ? { safetyStock: entry.safetyStock } : {}),
      ...(entry.eoq !== undefined ? { eoq: entry.eoq } : {}),
      updatedBy: 'odoo-18-readonly',
    });
  }

  return items;
}

export function mapOdooPurchaseOrderLineToDto(params: {
  po: Record<string, unknown>;
  line: Record<string, unknown>;
  warehouseIdByPickingTypeId: Map<string, string>;
  productsByVariantId: Map<string, Product>;
  warnings: Set<string>;
}): PurchaseOrder | null {
  const { po, line, warehouseIdByPickingTypeId, productsByVariantId, warnings } = params;
  if (line.display_type && line.display_type !== false) {
    return null;
  }

  const variantId = extractMany2OneId(line.product_id);
  if (!variantId) {
    return null;
  }

  const matchedProd = productsByVariantId.get(variantId);
  const pickingTypeId = extractMany2OneId(po.picking_type_id);
  const derivedWhId =
    (pickingTypeId ? warehouseIdByPickingTypeId.get(pickingTypeId) : undefined) ||
    extractMany2OneId(po.warehouse_id);

  const branchId = derivedWhId ? `odoo_wh_${derivedWhId}` : UNASSIGNED_BRANCH_ID;
  if (!derivedWhId) {
    warnings.add(
      'One or more purchase.order records lack confirmed picking_type_id warehouse ownership and were scoped to unassigned.',
    );
  }

  const poNum = asString(po.name, `ODOO-PO-${String(po.id ?? '0')}`);
  const qty = Math.max(0, Math.round(asNumber(line.product_qty, 0)));
  const unitCost = Math.max(0, asNumber(line.price_unit, 0));
  const totalCost = Math.max(0, asNumber(line.price_subtotal, qty * unitCost));

  return {
    id: `odoo_po_${String(po.id ?? '0')}_line_${String(line.id ?? '0')}`,
    poNumber: poNum,
    productId: matchedProd?.id || `odoo_prod_${variantId}`,
    sku: matchedProd?.sku || `ODOO-SKU-${variantId}`,
    productName: matchedProd?.name || extractMany2OneName(line.product_id, asString(line.name, poNum)),
    branchId,
    supplierName: extractMany2OneName(po.partner_id, 'Odoo Supplier'),
    quantity: qty,
    unitCost,
    totalCost,
    status: normalizePoState(asString(po.state, 'draft')),
    rationale: asString(po.x_rationale, 'Read-only purchase order line from Odoo 18.'),
    requestedByUid: extractMany2OneId(po.user_id) || 'odoo',
  };
}

export interface PartnerOrderStats {
  lastOrderDate?: string;
  orderCount: number;
  confirmedTotal: number;
}

export function mapOdooPartnerToCustomer(params: {
  raw: Record<string, unknown>;
  primaryContactName?: string;
  orderStats?: PartnerOrderStats;
  warnings: Set<string>;
}): Customer {
  const { raw, primaryContactName, orderStats, warnings } = params;
  const branchRaw = extractMany2OneId(raw.x_branch_id);
  const branchId = branchRaw ? `odoo_wh_${branchRaw}` : UNASSIGNED_BRANCH_ID;
  if (!branchRaw) {
    warnings.add(
      'res.partner lacks confirmed branch ownership (`x_branch_id` absent); customer records scoped to unassigned until confirmed.',
    );
  }
  const missingConsentFields = [
    typeof raw.x_consent_email !== 'boolean' ? 'x_consent_email' : null,
    typeof raw.x_consent_sms !== 'boolean' ? 'x_consent_sms' : null,
    typeof raw.x_consent_whatsapp !== 'boolean' ? 'x_consent_whatsapp' : null,
  ].filter((field): field is string => Boolean(field));
  if (missingConsentFields.length > 0) {
    warnings.add(
      `res.partner missing/unknown consent flag(s) (${missingConsentFields.join(', ')}); treating unknown consent as false (not permitted).`,
    );
  }

  const tierRaw = asString(raw.x_retention_tier, 'Loyal');
  const retentionTier: RetentionTier =
    tierRaw === 'High-Value' || tierRaw === 'At-Risk' || tierRaw === 'Inactive'
      ? tierRaw
      : 'Loyal';

  const lifetimeValue =
    raw.total_invoiced !== undefined
      ? Math.max(0, asNumber(raw.total_invoiced, 0))
      : Math.max(0, orderStats?.confirmedTotal ?? 0);

  return {
    id: `odoo_cust_${String(raw.id ?? '0')}`,
    name: asString(raw.name, `Partner ${String(raw.id ?? '0')}`),
    segment: normalizeSegment(asString(raw.x_segment, '')),
    city: asString(raw.city, 'Unknown'),
    branchId,
    contactName: asString(
      raw.x_contact_name,
      primaryContactName || asString(raw.name, 'Primary Contact'),
    ),
    contactEmail: asString(raw.email, ''),
    contactPhone: asString(raw.phone, asString(raw.mobile, '')) || undefined,
    consentEmail: raw.x_consent_email === true,
    consentSms: raw.x_consent_sms === true,
    consentWhatsapp: raw.x_consent_whatsapp === true,
    lifetimeValue,
    purchaseFrequencyDays: Math.max(1, Math.round(asNumber(raw.x_purchase_frequency_days, 45))),
    lastPurchaseDate:
      asString(raw.x_last_purchase_date, orderStats?.lastOrderDate || '') || undefined,
    retentionTier,
    pricelistId: extractMany2OneId(raw.property_product_pricelist) || undefined,
    pricelistName: extractMany2OneName(raw.property_product_pricelist, '') || undefined,
    paymentTermId: extractMany2OneId(raw.property_payment_term_id) || undefined,
    paymentTermName: extractMany2OneName(raw.property_payment_term_id, '') || undefined,
    invoiceAddressId: extractMany2OneId(raw.id) || undefined,
    invoiceAddressName: asString(raw.name, '') || undefined,
    deliveryAddressId: extractMany2OneId(raw.id) || undefined,
    deliveryAddressName: asString(raw.name, '') || undefined,
    salespersonId: extractMany2OneId(raw.user_id) || undefined,
    salespersonName: extractMany2OneName(raw.user_id, '') || undefined,
  };
}

export function mapOdooSaleOrderToQuotation(params: {
  order: Record<string, unknown>;
  lines: Array<Record<string, unknown>>;
  productsByVariantId: Map<string, Product>;
  warnings: Set<string>;
}): Quotation {
  const { order, lines, productsByVariantId, warnings } = params;
  const warehouseId = extractMany2OneId(order.warehouse_id);
  const branchId = warehouseId ? `odoo_wh_${warehouseId}` : UNASSIGNED_BRANCH_ID;
  if (!warehouseId) {
    warnings.add(
      'One or more sale.order quotations lack confirmed warehouse_id and were scoped to unassigned.',
    );
  }

  let grossTotal = 0;
  let netTotal = 0;
  const items: QuotationItem[] = [];

  for (const line of lines) {
    if (line.display_type && line.display_type !== false) continue;
    const variantId = extractMany2OneId(line.product_id);
    if (!variantId) continue;

    const matchedProd = productsByVariantId.get(variantId);
    const qty = Math.max(0, asNumber(line.product_uom_qty, 0));
    if (qty <= 0) continue;
    const unitPrice = Math.max(0, asNumber(line.price_unit, matchedProd?.sellingPrice ?? 0));
    const discountPct = Math.max(0, Math.min(100, asNumber(line.discount, 0)));
    const grossLine = qty * unitPrice;
    const lineTotal = Math.max(
      0,
      asNumber(line.price_subtotal, grossLine * (1 - discountPct / 100)),
    );

    grossTotal += grossLine;
    netTotal += lineTotal;

    const taxIds = Array.isArray(line.tax_id)
      ? line.tax_id.map((t) => Number(t)).filter((n) => Number.isInteger(n) && n > 0)
      : undefined;

    items.push({
      productId: matchedProd?.id || `odoo_prod_${variantId}`,
      sku: matchedProd?.sku || `ODOO-SKU-${variantId}`,
      name: matchedProd?.name || extractMany2OneName(line.product_id, asString(line.name, 'Product')),
      quantity: Math.round(qty),
      unitPrice,
      discountPct: discountPct > 0 ? discountPct : undefined,
      uomId: extractMany2OneId(line.product_uom) || matchedProd?.uomId || undefined,
      uomName: extractMany2OneName(line.product_uom, matchedProd?.uomName || '') || undefined,
      taxIds: taxIds && taxIds.length > 0 ? taxIds : undefined,
      taxAmount: line.price_tax !== undefined ? Math.max(0, asNumber(line.price_tax, 0)) : undefined,
      priceTotal: line.price_total !== undefined ? Math.max(0, asNumber(line.price_total, 0)) : undefined,
      isUnderpriced: typeof line.is_underpriced === 'boolean' ? line.is_underpriced : undefined,
      lineTotal: Math.round(lineTotal * 100) / 100,
    });
  }

  const computedDiscountPct =
    order.x_discount_pct !== undefined
      ? Math.max(0, Math.min(50, asNumber(order.x_discount_pct, 0)))
      : grossTotal > 0
        ? Math.max(0, Math.min(50, Math.round(((grossTotal - netTotal) / grossTotal) * 1000) / 10))
        : 0;

  const sourceTypeRaw = asString(order.source_type, '');
  const sourceType =
    sourceTypeRaw === 'direct' || sourceTypeRaw === 'quotation' || sourceTypeRaw === 'contract'
      ? sourceTypeRaw
      : undefined;
  const pickingPolicyRaw = asString(order.picking_policy, '');
  const pickingPolicy =
    pickingPolicyRaw === 'direct' || pickingPolicyRaw === 'one' ? pickingPolicyRaw : undefined;
  const payMethodRaw = asString(order.payment_method_type, '');
  const paymentMethodType =
    payMethodRaw === 'cash' || payMethodRaw === 'credit' ? payMethodRaw : undefined;
  const priceApprovalRaw = asString(order.price_approval_state, '');
  const priceApprovalState =
    priceApprovalRaw === 'not_required' || priceApprovalRaw === 'pending' || priceApprovalRaw === 'approved'
      ? priceApprovalRaw
      : undefined;

  return {
    id: `odoo_qt_${String(order.id ?? '0')}`,
    quoteNumber: asString(order.name, `SO-${String(order.id ?? '0')}`),
    version: Math.max(1, Math.round(asNumber(order.x_quote_version, 1))),
    customerId: `odoo_cust_${extractMany2OneId(order.partner_id) || '0'}`,
    customerName: extractMany2OneName(order.partner_id, 'Odoo Customer'),
    branchId,
    status: normalizeQuotationState(asString(order.state, 'draft')),
    items,
    subtotal: Math.max(0, asNumber(order.amount_untaxed, netTotal)),
    discountPct: computedDiscountPct,
    taxAmount: Math.max(0, asNumber(order.amount_tax, 0)),
    totalAmount: Math.max(0, asNumber(order.amount_total, netTotal)),
    paymentTerms: extractMany2OneName(order.payment_term_id, '') || undefined,
    paymentTermId: extractMany2OneId(order.payment_term_id) || undefined,
    pricelistId: extractMany2OneId(order.pricelist_id) || undefined,
    pricelistName: extractMany2OneName(order.pricelist_id, '') || undefined,
    currency: extractMany2OneName(order.currency_id, '') || undefined,
    quotationDate: asString(order.date_order, '').slice(0, 10) || undefined,
    validityDate: asString(order.validity_date, '').slice(0, 10) || undefined,
    invoiceAddressId: extractMany2OneId(order.partner_invoice_id) || undefined,
    invoiceAddressName: extractMany2OneName(order.partner_invoice_id, '') || undefined,
    deliveryAddressId: extractMany2OneId(order.partner_shipping_id) || undefined,
    deliveryAddressName: extractMany2OneName(order.partner_shipping_id, '') || undefined,
    salespersonId: extractMany2OneId(order.user_id) || undefined,
    salespersonName: extractMany2OneName(order.user_id, '') || undefined,
    salesTeamId: extractMany2OneId(order.team_id) || undefined,
    salesTeamName: extractMany2OneName(order.team_id, '') || undefined,
    companyId: extractMany2OneId(order.company_id) || undefined,
    companyName: extractMany2OneName(order.company_id, '') || undefined,
    clientOrderRef: asString(order.client_order_ref, '') || undefined,
    sourceType,
    pickingPolicy,
    paymentMethodType,
    priceApprovalState,
    hasUnderpricedLines: typeof order.has_underpriced_lines === 'boolean' ? order.has_underpriced_lines : undefined,
    notes: asString(order.note, '') || undefined,
    createdByUid: extractMany2OneId(order.user_id) || 'odoo',
  };
}

export function mapOdooSaleOrderLineToSalesOrder(params: {
  order: Record<string, unknown>;
  line: Record<string, unknown>;
  productsByVariantId: Map<string, Product>;
  warnings: Set<string>;
}): SalesOrder | null {
  const { order, line, productsByVariantId, warnings } = params;
  if (line.display_type && line.display_type !== false) return null;

  const variantId = extractMany2OneId(line.product_id);
  if (!variantId) return null;

  const matchedProd = productsByVariantId.get(variantId);
  const warehouseId = extractMany2OneId(order.warehouse_id);
  const branchId = warehouseId ? `odoo_wh_${warehouseId}` : UNASSIGNED_BRANCH_ID;
  if (!warehouseId) {
    warnings.add(
      'One or more confirmed sale.order records lack warehouse_id and were scoped to unassigned.',
    );
  }

  const qty = Math.max(1, Math.round(asNumber(line.product_uom_qty, 1)));
  const lineTotal = Math.max(
    0,
    asNumber(line.price_subtotal, qty * asNumber(line.price_unit, matchedProd?.sellingPrice ?? 0)),
  );
  const dateRaw = asString(order.date_order, new Date().toISOString().slice(0, 10));

  return {
    id: `odoo_so_${String(order.id ?? '0')}_line_${String(line.id ?? '0')}`,
    orderNumber: asString(order.name, `SO-${String(order.id ?? '0')}`),
    customerId: `odoo_cust_${extractMany2OneId(order.partner_id) || '0'}`,
    customerName: extractMany2OneName(order.partner_id, 'Odoo Customer'),
    branchId,
    productId: matchedProd?.id || `odoo_prod_${variantId}`,
    sku: matchedProd?.sku || `ODOO-SKU-${variantId}`,
    quantity: qty,
    totalAmount: Math.round(lineTotal * 100) / 100,
    orderDate: dateRaw.slice(0, 10),
    createdByUid: extractMany2OneId(order.user_id) || 'odoo',
  };
}

export function mapOdooEquipmentToAsset(params: {
  raw: Record<string, unknown>;
  isCustomAssetModel: boolean;
  discoveredFields: Set<string> | null | undefined;
  productsByVariantId: Map<string, Product>;
  warnings: Set<string>;
}): Asset {
  const { raw, isCustomAssetModel, discoveredFields, productsByVariantId, warnings } = params;

  const branchRaw = extractMany2OneId(raw.x_branch_id);
  const branchId = branchRaw ? `odoo_wh_${branchRaw}` : UNASSIGNED_BRANCH_ID;
  if (!branchRaw) {
    warnings.add(
      'Asset records lack confirmed branch field (`x_branch_id`); scoped to unassigned until confirmed.',
    );
  }

  // In standard maintenance.equipment, partner_id is Vendor (not Customer).
  // Only use customer ownership if a confirmed custom customer field or custom asset model explicitly provides it.
  const hasExplicitCustomerField =
    Boolean(discoveredFields?.has('x_customer_id')) ||
    (isCustomAssetModel && Boolean(discoveredFields?.has('partner_id')));
  const customerRawVal = discoveredFields?.has('x_customer_id')
    ? raw.x_customer_id
    : hasExplicitCustomerField
      ? raw.partner_id
      : undefined;
  const customerOdooId = extractMany2OneId(customerRawVal);
  const customerName = extractMany2OneName(
    customerRawVal,
    hasExplicitCustomerField ? 'Unassigned Customer' : 'Unconfirmed (Odoo Internal Equipment)',
  );

  if (!hasExplicitCustomerField) {
    warnings.add(
      'maintenance.equipment.partner_id represents Vendor in standard Odoo 18; customer ownership omitted pending custom asset model confirmation.',
    );
  }

  const productVariantId = discoveredFields?.has('product_id')
    ? extractMany2OneId(raw.product_id)
    : '';
  const matchedProd = productVariantId ? productsByVariantId.get(productVariantId) : undefined;

  const statusRaw = asString(raw.x_status, 'Active');
  const status: AssetStatus =
    statusRaw === 'Service Required' ||
    statusRaw === 'Decommissioned' ||
    statusRaw === 'Pending Refresh'
      ? statusRaw
      : 'Active';
  const installDate = discoveredFields?.has('assign_date')
    ? asString(raw.assign_date, '').slice(0, 10)
    : '';
  const warrantyDate = discoveredFields?.has('warranty_date')
    ? asString(raw.warranty_date, '').slice(0, 10)
    : '';

  return {
    id: `odoo_ast_${String(raw.id ?? '0')}`,
    assetTag: discoveredFields?.has('x_asset_tag')
      ? asString(raw.x_asset_tag, '')
      : '',
    serialNumber: discoveredFields?.has('serial_no')
      ? asString(raw.serial_no, '')
      : '',
    productId: matchedProd?.id || (productVariantId ? `odoo_prod_${productVariantId}` : ''),
    sku: matchedProd?.sku || asString(raw.x_sku, 'UNMAPPED-SKU'),
    brand: matchedProd?.brand || asString(raw.x_brand, 'Unconfirmed (Odoo)'),
    model: asString(raw.name, matchedProd?.model || 'Hardware Asset'),
    customerId: customerOdooId ? `odoo_cust_${customerOdooId}` : '',
    customerName,
    branchId,
    installationLocation: asString(raw.location, 'Unconfirmed Location'),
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

export function mapOdooServiceToRecord(params: {
  raw: Record<string, unknown>;
  assetsById: Map<string, Asset>;
  discoveredFields: Set<string> | null | undefined;
  warnings: Set<string>;
}): ServiceRecord {
  const { raw, assetsById, discoveredFields, warnings } = params;
  const stageName = extractMany2OneName(raw.stage_id, 'Open').toLowerCase();
  const resolutionStatus: ServiceRecord['resolutionStatus'] =
    stageName.includes('done') || stageName.includes('repaired') || stageName.includes('resolved')
      ? 'Resolved'
      : stageName.includes('progress')
        ? 'In Progress'
        : 'Open';

  const equipmentId = extractMany2OneId(raw.equipment_id);
  const assetId = equipmentId ? `odoo_ast_${equipmentId}` : '';
  const linkedAsset = assetId ? assetsById.get(assetId) : undefined;

  const hasCustomerField =
    Boolean(discoveredFields?.has('x_customer_id')) ||
    Boolean(discoveredFields?.has('partner_id'));
  const customerRaw = discoveredFields?.has('x_customer_id')
    ? raw.x_customer_id
    : hasCustomerField
      ? raw.partner_id
      : undefined;

  const customerOdooId = extractMany2OneId(customerRaw);
  const customerId = customerOdooId
    ? `odoo_cust_${customerOdooId}`
    : linkedAsset?.customerId || '';
  const customerName = extractMany2OneName(
    customerRaw,
    linkedAsset?.customerName || 'Unconfirmed (Odoo Maintenance)',
  );

  if (!hasCustomerField && !linkedAsset?.customerId) {
    warnings.add(
      'maintenance.request has no standard customer field (`partner_id` omitted); customer association remains unconfirmed.',
    );
  }

  return {
    id: `odoo_srv_${String(raw.id ?? '0')}`,
    assetId,
    serialNumber: asString(
      raw.x_serial_no,
      linkedAsset?.serialNumber || (equipmentId ? `EQ-${equipmentId}` : 'UNCONFIRMED-SN'),
    ),
    customerId,
    customerName,
    faultDescription: asString(raw.name, 'Maintenance request'),
    diagnosis: asString(raw.description, '') || undefined,
    partsReplaced: asString(raw.x_parts_replaced, '') || undefined,
    laborCost: Math.max(0, asNumber(raw.x_labor_cost, 0)),
    serviceCost: Math.max(0, asNumber(raw.x_service_cost, 0)),
    warrantyClaimStatus: 'Claim Pending',
    technicianName: extractMany2OneName(raw.user_id, 'Assigned Technician'),
    serviceDate: discoveredFields?.has('request_date')
      ? asString(raw.request_date, '').slice(0, 10)
      : '',
    nextMaintenanceDate: asString(raw.schedule_date, '')?.slice(0, 10) || undefined,
    resolutionStatus,
    createdByUid: 'odoo',
  };
}

export function mapOdooCustomReplenishment(
  raw: Record<string, unknown>,
  warnings: Set<string>,
): ReplenishmentOpportunity | null {
  const custId = extractMany2OneId(raw.customer_id ?? raw.partner_id ?? raw.customerId);
  const sku = asString(raw.consumable_sku ?? raw.consumableSku ?? raw.sku, '');
  if (!custId || !sku) {
    warnings.add('Custom replenishment record skipped due to missing customer or consumable SKU.');
    return null;
  }

  const rawStatus = asString(raw.status ?? raw.state, 'Identified');
  const status: ReplenishmentStatus =
    rawStatus === 'Queued for Approval' ||
    rawStatus === 'Approved & Sent' ||
    rawStatus === 'Converted' ||
    rawStatus === 'Dismissed'
      ? rawStatus
      : 'Identified';

  return {
    id: `odoo_rep_${String(raw.id ?? '0')}`,
    customerId: `odoo_cust_${custId}`,
    customerName: extractMany2OneName(
      raw.customer_id ?? raw.partner_id,
      asString(raw.customerName, 'Odoo Customer'),
    ),
    consumableSku: sku,
    consumableName: asString(
      raw.consumable_name ?? raw.consumableName,
      sku,
    ),
    installedModel: asString(raw.installed_model ?? raw.installedModel, '') || undefined,
    predictionBasis: 'Historical Interval',
    expectedDate: asString(
      raw.expected_date ?? raw.expectedDate,
      new Date().toISOString().slice(0, 10),
    ).slice(0, 10),
    recommendedQty: Math.max(1, Math.round(asNumber(raw.recommended_qty ?? raw.recommendedQty, 1))),
    confidencePct: Math.max(0, Math.min(100, Math.round(asNumber(raw.confidence_pct ?? raw.confidencePct, 75)))),
    estimatedValue: asNumber(raw.estimated_value ?? raw.estimatedValue, 0) || undefined,
    channel: 'Email',
    status,
    ownerUid: extractMany2OneId(raw.user_id) || 'odoo',
  };
}

export function mapOdooKnowledgeDoc(raw: Record<string, unknown>): KnowledgeDoc {
  const rawCat = asString(raw.category ?? raw.x_category, 'Sales Playbook');
  const category: KnowledgeDoc['category'] =
    rawCat === 'Product Manual' ||
    rawCat === 'Warranty Policy' ||
    rawCat === 'Pricing Policy' ||
    rawCat === 'Service SOP'
      ? rawCat
      : 'Sales Playbook';

  return {
    id: `odoo_kb_${String(raw.id ?? '0')}`,
    title: asString(raw.name ?? raw.title, `Knowledge Doc ${String(raw.id ?? '0')}`),
    category,
    contentText: asString(raw.body ?? raw.content_text ?? raw.description, '').slice(0, 12000),
    uploadedByUid: 'odoo',
  };
}

export function buildLiveOdooIntegrationRecord(healthy: boolean, lastSyncAt?: string): IntegrationConfig {
  return {
    id: 'int_odoo18_readonly',
    name: 'Odoo 18 ERP Connector (Read-Only)',
    category: 'ERP',
    status: healthy ? 'Connected' : 'Error',
    syncSchedule: 'On-Demand Server Read-Only RPC',
    lastSyncAt: lastSyncAt || 'Not retrieved',
    recordsSynced: 0,
    updatedByUid: 'server-adapter',
  };
}

export function mapOdooCustomQuotationToDto(params: {
  quotation: Record<string, unknown>;
  lines: Array<Record<string, unknown>>;
  productsByVariantId: Map<string, Product>;
  warehouseIdByCompanyId?: Map<string, string>;
  warnings: Set<string>;
}): Quotation {
  const { quotation, lines, productsByVariantId, warehouseIdByCompanyId, warnings } = params;
  const directWh = extractMany2OneId(quotation.warehouse_id);
  const compId = extractMany2OneId(quotation.company_id);
  const derivedWh = directWh || (compId ? warehouseIdByCompanyId?.get(compId) || '' : '');
  const branchId = derivedWh ? `odoo_wh_${derivedWh}` : UNASSIGNED_BRANCH_ID;
  if (!derivedWh) {
    warnings.add(
      'One or more custom.sales.quotation records lack confirmed warehouse ownership and were scoped to unassigned.',
    );
  }

  let netTotal = 0;
  const items: QuotationItem[] = [];
  for (const line of lines) {
    const variantId = extractMany2OneId(line.product_id);
    if (!variantId) continue;
    const matchedProd = productsByVariantId.get(variantId);
    const qty = Math.max(0, asNumber(line.quantity ?? line.product_uom_qty, 0));
    if (qty <= 0) continue;
    const unitPrice = Math.max(0, asNumber(line.price_unit, matchedProd?.sellingPrice ?? 0));
    const discountPct = Math.max(0, Math.min(100, asNumber(line.discount, 0)));
    const lineTotal = Math.max(
      0,
      asNumber(line.price_subtotal, qty * unitPrice * (1 - discountPct / 100)),
    );
    netTotal += lineTotal;
    items.push({
      productId: matchedProd?.id || `odoo_prod_${variantId}`,
      sku: matchedProd?.sku || `ODOO-SKU-${variantId}`,
      name: matchedProd?.name || extractMany2OneName(line.product_id, asString(line.name, 'Product')),
      quantity: Math.round(qty),
      unitPrice,
      lineTotal: Math.round(lineTotal * 100) / 100,
    });
  }

  const rawState = asString(quotation.state, 'draft').toLowerCase();
  const status: Quotation['status'] =
    rawState === 'approved' || rawState === 'confirmed'
      ? 'Approved'
      : rawState === 'sent'
        ? 'Sent'
        : rawState === 'cancel' || rawState === 'cancelled' || rawState === 'rejected'
          ? 'Rejected'
          : rawState === 'converted' || rawState === 'done'
            ? 'Converted'
            : 'Draft';

  return {
    id: `odoo_cqt_${String(quotation.id ?? '0')}`,
    quoteNumber: asString(quotation.name, `CQT-${String(quotation.id ?? '0')}`),
    version: 1,
    customerId: `odoo_cust_${extractMany2OneId(quotation.partner_id) || '0'}`,
    customerName: extractMany2OneName(quotation.partner_id, 'Odoo Customer'),
    branchId,
    status,
    items,
    subtotal: Math.max(0, asNumber(quotation.amount_untaxed, netTotal)),
    discountPct: 0,
    taxAmount: Math.max(0, asNumber(quotation.amount_tax, 0)),
    totalAmount: Math.max(0, asNumber(quotation.amount_total, netTotal)),
    notes: asString(quotation.note, '') || undefined,
    createdByUid: extractMany2OneId(quotation.user_id) || 'odoo',
  };
}

export function mapOdooIctTicketToServiceAndAsset(params: {
  raw: Record<string, unknown>;
  warehouseIdByCompanyId?: Map<string, string>;
}): { serviceRecord: ServiceRecord; asset?: Asset } {
  const { raw, warehouseIdByCompanyId } = params;
  const ticketId = String(raw.id ?? '0');
  const serial = asString(raw.serial_number, 'UNCONFIRMED-SN');
  const productModel = asString(raw.product_model, asString(raw.product_version, ''));
  const customerName = asString(
    raw.customer_name,
    asString(raw.end_user, asString(raw.customer_company_name, asString(raw.company_name, 'Unconfirmed Customer'))),
  );
  const partnerId = extractMany2OneId(raw.customer_account);
  const customerId = partnerId ? `odoo_cust_${partnerId}` : '';

  const compId = extractMany2OneId(raw.company_id);
  const derivedWh = compId ? warehouseIdByCompanyId?.get(compId) || '' : '';
  const branchId = derivedWh ? `odoo_wh_${derivedWh}` : UNASSIGNED_BRANCH_ID;

  const contractStart = asString(raw.contract_start_date, '')?.slice(0, 10) || '';
  const contractEnd = asString(raw.contract_end_date, '')?.slice(0, 10) || '';
  const nowIso = new Date().toISOString().slice(0, 10);
  const warrantyClaimStatus: ServiceRecord['warrantyClaimStatus'] =
    contractEnd
      ? contractEnd >= nowIso
        ? 'Covered Under Warranty'
        : 'Out of Warranty'
      : 'Claim Pending';

  const rawState = asString(raw.state, 'new').toLowerCase();
  const resolutionStatus: ServiceRecord['resolutionStatus'] =
    rawState === 'closed' || rawState === 'resolved' || rawState === 'done'
      ? 'Resolved'
      : rawState === 'in_progress' || rawState === 'assigned' || rawState === 'open'
        ? 'In Progress'
        : 'Open';

  const serviceDate =
    asString(raw.created_date ?? raw.create_date, nowIso).slice(0, 10) || nowIso;
  const escalationRaw = asString(raw.escalation_state, '').toLowerCase();
  const escalated = Boolean(
    escalationRaw && !['normal', 'none', 'false', ''].includes(escalationRaw),
  );
  const contractRef =
    extractMany2OneName(raw.contract_id, '') ||
    asString(raw.contract_number ?? raw.csi_number, '') ||
    undefined;

  const serviceRecord: ServiceRecord = {
    id: `odoo_ict_${ticketId}`,
    assetId: '',
    serialNumber: serial,
    customerId,
    customerName,
    faultDescription: asString(
      raw.issue_summary ?? raw.problem ?? raw.name ?? raw.product_description,
      `ICT Ticket ${ticketId}`,
    ),
    diagnosis: asString(raw.description, '') || undefined,
    laborCost: 0,
    serviceCost: 0,
    warrantyClaimStatus,
    technicianName:
      extractMany2OneName(raw.employee_id, asString(raw.assigned_resource, 'Unassigned')) || 'Unassigned',
    serviceDate,
    nextMaintenanceDate:
      asString(raw.closed_date ?? raw.updated_date, '')?.slice(0, 10) || undefined,
    resolutionStatus,
    createdByUid: 'odoo',
    ticketReference: asString(raw.ticket_no ?? raw.name, `ICT-${ticketId}`),
    vendorName: asString(raw.vendor, '') || undefined,
    productTypeName: asString(raw.product_type, '') || undefined,
    productModel: productModel || undefined,
    serviceTypeName: asString(raw.service_type, '') || undefined,
    contractReference: contractRef,
    escalated,
    priorityLabel: asString(raw.ict_priority ?? raw.priority, '') || undefined,
    branchId,
  };

  // Helpdesk tickets in ict.helpdesk.ticket represent support tickets, NOT confirmed registered physical assets
  // (maintenance.equipment is not installed). Do not fabricate physical assets from tickets.
  return { serviceRecord };
}

export function mapOdooPickingToGoodsReceipt(params: {
  picking: Record<string, unknown>;
  warehouseIdByPickingTypeId: Map<string, string>;
  warehouseIdByCompanyId?: Map<string, string>;
  moves?: Array<Record<string, unknown>>;
  productsByVariantId?: Map<string, Product>;
}): GoodsReceiptRecord {
  const {
    picking,
    warehouseIdByPickingTypeId,
    warehouseIdByCompanyId,
    moves = [],
    productsByVariantId,
  } = params;
  const pickingTypeId = extractMany2OneId(picking.picking_type_id);
  const compId = extractMany2OneId(picking.company_id);
  const companyName = extractMany2OneName(picking.company_id, '') || undefined;
  const whId =
    (pickingTypeId ? warehouseIdByPickingTypeId.get(pickingTypeId) : undefined) ||
    (compId ? warehouseIdByCompanyId?.get(compId) : undefined) ||
    '';

  const receiptLines = moves.map((move) => {
    const variantId = extractMany2OneId(move.product_id);
    const matchedProd = variantId ? productsByVariantId?.get(variantId) : undefined;
    const rawReceived =
      move.quantity !== undefined ? move.quantity : move.quantity_done;
    const receivedQty = Math.max(0, asNumber(rawReceived, 0));
    const demandQty =
      move.product_uom_qty !== undefined
        ? Math.max(0, asNumber(move.product_uom_qty, 0))
        : undefined;
    return {
      ...(matchedProd?.id
        ? { productId: matchedProd.id }
        : variantId
          ? { productId: `odoo_prod_${variantId}` }
          : {}),
      ...(matchedProd?.sku
        ? { sku: matchedProd.sku }
        : variantId
          ? { sku: `ODOO-SKU-${variantId}` }
          : {}),
      productName:
        matchedProd?.name ||
        extractMany2OneName(move.product_id, asString(move.name, 'Receipt Line')),
      ...(demandQty !== undefined ? { demandQty } : {}),
      receivedQty,
      ...(typeof move.state === 'string' && move.state.trim() ? { state: move.state.trim() } : {}),
    };
  });

  const totalReceivedQty =
    receiptLines.length > 0
      ? Math.round(receiptLines.reduce((sum, line) => sum + line.receivedQty, 0) * 100) / 100
      : undefined;

  return {
    id: `odoo_pick_${String(picking.id ?? '0')}`,
    name: asString(picking.name, `PICK-${String(picking.id ?? '0')}`),
    state: asString(picking.state, 'unknown'),
    pickingTypeName: extractMany2OneName(picking.picking_type_id, 'Receipt'),
    sourceLocation: extractMany2OneName(picking.location_id, 'Vendor'),
    destinationLocation: extractMany2OneName(picking.location_dest_id, 'Stock'),
    origin: asString(picking.origin, '') || undefined,
    scheduledDate: asString(picking.scheduled_date, '')?.slice(0, 10) || undefined,
    dateDone: asString(picking.date_done, '')?.slice(0, 10) || undefined,
    branchId: whId ? `odoo_wh_${whId}` : UNASSIGNED_BRANCH_ID,
    ...(companyName ? { companyName } : {}),
    ...(totalReceivedQty !== undefined ? { totalReceivedQty } : {}),
    ...(receiptLines.length > 0 ? { receiptLines } : {}),
  };
}

export type MappedOdooPlaceholderKnowledge = KnowledgeDoc[];
export type MappedOdooPlaceholderReplenishment = ReplenishmentOpportunity[];
