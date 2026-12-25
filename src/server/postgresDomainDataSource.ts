import type pg from 'pg';
import type {
  Asset,
  AuthContext,
  Branch,
  Customer,
  DataProvenance,
  IntegrationConfig,
  InventoryItem,
  KnowledgeDoc,
  Product,
  PurchaseOrder,
  Quotation,
  ReplenishmentOpportunity,
  SalesOrder,
  ServiceRecord,
} from '../types/enterprise.ts';
import type { DomainDataset, DomainDataSource } from './domainDataSource.ts';

function toDateStr(v: Date | string | null | undefined): string {
  if (!v) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

function toOptDateStr(v: Date | string | null | undefined): string | undefined {
  const s = toDateStr(v);
  return s || undefined;
}

function toOptNum(v: unknown): number | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

const POSTGRES_SYNTHETIC_PROVENANCE: DataProvenance = {
  source: 'synthetic-demo',
  mode: 'synthetic-demo',
  isSynthetic: true,
  authoritativeForBusinessOps: false,
  label: 'AMU PostgreSQL Synthetic Demonstration Dataset',
  note: 'Synthetic demonstration data persisted in PostgreSQL (ETB commercial scenarios). Not official ALTA prices, stock, or live Odoo 18 records.',
};

/**
 * DomainDataSource backed by PostgreSQL synthetic demo tables.
 * Preserves Odoo18DomainDataSource as dormant code and never connects to Odoo.
 */
export class PostgresSyntheticDomainDataSource implements DomainDataSource {
  readonly sourceId = 'amu-postgres-synthetic-demo-v1';
  readonly provenance = POSTGRES_SYNTHETIC_PROVENANCE;
  private readonly pool: pg.Pool;

  constructor(pool: pg.Pool) {
    this.pool = pool;
  }

  async loadDomainDataset(_authContext: AuthContext): Promise<DomainDataset> {
    const [
      branchesRes,
      productsRes,
      inventoryRes,
      poRes,
      customersRes,
      quotesRes,
      ordersRes,
      replRes,
      assetsRes,
      servicesRes,
      kbRes,
      intgRes,
    ] = await Promise.all([
      this.pool.query('SELECT * FROM branches ORDER BY id ASC'),
      this.pool.query('SELECT * FROM products ORDER BY id ASC'),
      this.pool.query('SELECT * FROM inventory_items ORDER BY branch_id ASC, sku ASC'),
      this.pool.query('SELECT * FROM demo_purchase_orders ORDER BY id ASC'),
      this.pool.query('SELECT * FROM customers ORDER BY name ASC'),
      this.pool.query('SELECT * FROM demo_quotations ORDER BY id ASC'),
      this.pool.query('SELECT * FROM demo_sales_orders ORDER BY order_date DESC, id ASC'),
      this.pool.query('SELECT * FROM demo_replenishments ORDER BY expected_date ASC, id ASC'),
      this.pool.query('SELECT * FROM installed_assets ORDER BY id ASC'),
      this.pool.query('SELECT * FROM service_records ORDER BY service_date DESC, id ASC'),
      this.pool.query('SELECT * FROM knowledge_documents ORDER BY updated_at DESC, id ASC'),
      this.pool.query('SELECT * FROM integrations ORDER BY id ASC'),
    ]);

    const branches: Branch[] = branchesRes.rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      city: String(r.city),
      warehouseCode: String(r.warehouse_code),
      managerName: String(r.manager_name),
    }));

    const products: Product[] = productsRes.rows.map((r) => ({
      id: String(r.id),
      sku: String(r.sku),
      name: String(r.name),
      brand: String(r.brand),
      ...(r.manufacturer ? { manufacturer: String(r.manufacturer) } : {}),
      model: String(r.model),
      ...(r.variant ? { variant: String(r.variant) } : {}),
      category: r.category as Product['category'],
      ...(r.subcategory ? { subcategory: String(r.subcategory) } : {}),
      ...(r.product_type ? { productType: r.product_type as Product['productType'] } : {}),
      ...(r.lifecycle_status ? { lifecycleStatus: r.lifecycle_status as Product['lifecycleStatus'] } : {}),
      sellingPrice: Number(r.selling_price) || 0,
      costPrice: Number(r.cost_price) || 0,
      maxDiscountPct: Number(r.max_discount_pct) || 0,
      warrantyMonths: Number(r.warranty_months) || 0,
      ...(toOptNum(r.yield_pages) !== undefined ? { yieldPages: toOptNum(r.yield_pages) } : {}),
      ...(toOptNum(r.monthly_duty_cycle) !== undefined
        ? { monthlyDutyCycle: toOptNum(r.monthly_duty_cycle) }
        : {}),
      ...(r.duplex !== null && r.duplex !== undefined ? { duplex: Boolean(r.duplex) } : {}),
      ...(r.networked !== null && r.networked !== undefined ? { networked: Boolean(r.networked) } : {}),
      supplierName: String(r.supplier_name),
      specsSummary: String(r.specs_summary || ''),
      ...(r.uom_id ? { uomId: String(r.uom_id) } : {}),
      ...(r.uom_name ? { uomName: String(r.uom_name) } : {}),
      ...(Array.isArray(r.tax_ids) ? { taxIds: (r.tax_ids as number[]).map(Number) } : {}),
      compatibleSkus: Array.isArray(r.compatible_skus) ? (r.compatible_skus as string[]) : [],
      ...(r.specifications && typeof r.specifications === 'object'
        ? { specifications: r.specifications as Product['specifications'] }
        : {}),
      ...(r.provenance && typeof r.provenance === 'object'
        ? { provenance: r.provenance as Product['provenance'] }
        : {}),
      active: Boolean(r.active),
    }));

    const inventory: InventoryItem[] = inventoryRes.rows.map((r) => ({
      id: String(r.id),
      productId: String(r.product_id),
      sku: String(r.sku),
      branchId: String(r.branch_id),
      availableQty: Number(r.available_qty) || 0,
      committedQty: Number(r.committed_qty) || 0,
      onOrderQty: Number(r.on_order_qty) || 0,
      ...(toOptNum(r.lead_time_days) !== undefined ? { leadTimeDays: toOptNum(r.lead_time_days) } : {}),
      ...(toOptNum(r.avg_daily_demand) !== undefined ? { avgDailyDemand: toOptNum(r.avg_daily_demand) } : {}),
      ...(toOptNum(r.demand_std_dev) !== undefined ? { demandStdDev: toOptNum(r.demand_std_dev) } : {}),
      ...(toOptNum(r.reorder_point) !== undefined ? { reorderPoint: toOptNum(r.reorder_point) } : {}),
      ...(toOptNum(r.safety_stock) !== undefined ? { safetyStock: toOptNum(r.safety_stock) } : {}),
      ...(toOptNum(r.eoq) !== undefined ? { eoq: toOptNum(r.eoq) } : {}),
      ...(toOptNum(r.max_stock_level) !== undefined ? { maxStockLevel: toOptNum(r.max_stock_level) } : {}),
      ...(toOptNum(r.days_since_last_sale) !== undefined
        ? { daysSinceLastSale: toOptNum(r.days_since_last_sale) }
        : {}),
      updatedBy: String(r.updated_by || 'synthetic_seed'),
    }));

    const purchaseOrders: PurchaseOrder[] = poRes.rows.map((r) => ({
      id: String(r.id),
      poNumber: String(r.po_number),
      productId: String(r.product_id),
      sku: String(r.sku),
      productName: String(r.product_name),
      branchId: String(r.branch_id),
      supplierName: String(r.supplier_name),
      quantity: Number(r.quantity) || 0,
      unitCost: Number(r.unit_cost) || 0,
      totalCost: Number(r.total_cost) || 0,
      status: r.status as PurchaseOrder['status'],
      rationale: String(r.rationale || ''),
      requestedByUid: String(r.requested_by_uid),
      ...(r.approved_by_uid ? { approvedByUid: String(r.approved_by_uid) } : {}),
    }));

    const customers: Customer[] = customersRes.rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      segment: r.segment as Customer['segment'],
      city: String(r.city),
      branchId: String(r.branch_id),
      contactName: String(r.contact_name),
      contactEmail: String(r.contact_email),
      ...(r.contact_phone ? { contactPhone: String(r.contact_phone) } : {}),
      ...(r.assigned_rep_uid ? { assignedRepUid: String(r.assigned_rep_uid) } : {}),
      consentEmail: Boolean(r.consent_email),
      consentSms: Boolean(r.consent_sms),
      consentWhatsapp: Boolean(r.consent_whatsapp),
      lifetimeValue: Number(r.lifetime_value) || 0,
      ...(toOptNum(r.avg_order_value) !== undefined ? { avgOrderValue: toOptNum(r.avg_order_value) } : {}),
      purchaseFrequencyDays: Number(r.purchase_frequency_days) || 60,
      ...(toOptDateStr(r.last_purchase_date)
        ? { lastPurchaseDate: toOptDateStr(r.last_purchase_date) }
        : {}),
      retentionTier: r.retention_tier as Customer['retentionTier'],
    }));

    const quotations: Quotation[] = quotesRes.rows.map((r) => ({
      id: String(r.id),
      quoteNumber: String(r.quote_number),
      version: Number(r.version) || 1,
      customerId: String(r.customer_id),
      customerName: String(r.customer_name),
      branchId: String(r.branch_id),
      status: r.status as Quotation['status'],
      items: Array.isArray(r.items) ? (r.items as Quotation['items']) : [],
      subtotal: Number(r.subtotal) || 0,
      discountPct: Number(r.discount_pct) || 0,
      taxAmount: Number(r.tax_amount) || 0,
      deliveryFee: Number(r.delivery_fee) || 0,
      totalAmount: Number(r.total_amount) || 0,
      currency: String(r.currency || 'ETB'),
      ...(r.payment_terms ? { paymentTerms: String(r.payment_terms) } : {}),
      ...(r.notes ? { notes: String(r.notes) } : {}),
      createdByUid: String(r.created_by_uid),
      ...(r.approved_by_uid ? { approvedByUid: String(r.approved_by_uid) } : {}),
    }));

    const salesOrders: SalesOrder[] = ordersRes.rows.map((r) => ({
      id: String(r.id),
      orderNumber: String(r.order_number),
      customerId: String(r.customer_id),
      customerName: String(r.customer_name),
      branchId: String(r.branch_id),
      productId: String(r.product_id),
      sku: String(r.sku),
      quantity: Number(r.quantity) || 0,
      totalAmount: Number(r.total_amount) || 0,
      orderDate: toDateStr(r.order_date),
      createdByUid: String(r.created_by_uid),
    }));

    const replenishmentOpportunities: ReplenishmentOpportunity[] = replRes.rows.map((r) => ({
      id: String(r.id),
      customerId: String(r.customer_id),
      customerName: String(r.customer_name),
      consumableSku: String(r.consumable_sku),
      consumableName: String(r.consumable_name),
      ...(r.installed_model ? { installedModel: String(r.installed_model) } : {}),
      predictionBasis: r.prediction_basis as ReplenishmentOpportunity['predictionBasis'],
      expectedDate: toDateStr(r.expected_date),
      recommendedQty: Number(r.recommended_qty) || 0,
      confidencePct: Number(r.confidence_pct) || 0,
      ...(toOptNum(r.estimated_value) !== undefined
        ? { estimatedValue: toOptNum(r.estimated_value) }
        : {}),
      channel: r.channel as ReplenishmentOpportunity['channel'],
      ...(r.draft_message ? { draftMessage: String(r.draft_message) } : {}),
      status: r.status as ReplenishmentOpportunity['status'],
      ownerUid: String(r.owner_uid),
    }));

    const assets: Asset[] = assetsRes.rows.map((r) => ({
      id: String(r.id),
      assetTag: String(r.asset_tag),
      serialNumber: String(r.serial_number),
      productId: String(r.product_id),
      sku: String(r.sku),
      brand: String(r.brand),
      model: String(r.model),
      customerId: String(r.customer_id),
      customerName: String(r.customer_name),
      branchId: String(r.branch_id),
      installationLocation: String(r.installation_location),
      installationDate: toDateStr(r.installation_date),
      warrantyStart: toDateStr(r.warranty_start),
      warrantyExpiry: toDateStr(r.warranty_expiry),
      status: r.status as Asset['status'],
      ...(r.assigned_technician ? { assignedTechnician: String(r.assigned_technician) } : {}),
      ...(toOptNum(r.monthly_page_volume) !== undefined
        ? { monthlyPageVolume: toOptNum(r.monthly_page_volume) }
        : {}),
      compatibleConsumableSkus: Array.isArray(r.compatible_consumable_skus)
        ? (r.compatible_consumable_skus as string[])
        : [],
      createdByUid: String(r.created_by_uid),
    }));

    const serviceRecords: ServiceRecord[] = servicesRes.rows.map((r) => ({
      id: String(r.id),
      assetId: String(r.asset_id),
      serialNumber: String(r.serial_number),
      customerId: String(r.customer_id),
      customerName: String(r.customer_name),
      ...(r.branch_id ? { branchId: String(r.branch_id) } : {}),
      faultDescription: String(r.fault_description),
      ...(r.diagnosis ? { diagnosis: String(r.diagnosis) } : {}),
      ...(r.parts_replaced ? { partsReplaced: String(r.parts_replaced) } : {}),
      laborCost: Number(r.labor_cost) || 0,
      serviceCost: Number(r.service_cost) || 0,
      warrantyClaimStatus: r.warranty_claim_status as ServiceRecord['warrantyClaimStatus'],
      technicianName: String(r.technician_name),
      serviceDate: toDateStr(r.service_date),
      ...(toOptDateStr(r.next_maintenance_date)
        ? { nextMaintenanceDate: toOptDateStr(r.next_maintenance_date) }
        : {}),
      resolutionStatus: r.resolution_status as ServiceRecord['resolutionStatus'],
      ...(r.ticket_reference ? { ticketReference: String(r.ticket_reference) } : {}),
      ...(r.priority_label ? { priorityLabel: String(r.priority_label) } : {}),
      createdByUid: String(r.created_by_uid),
    }));

    const knowledgeDocs: KnowledgeDoc[] = kbRes.rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      category: r.category as KnowledgeDoc['category'],
      ...(r.resource_group ? { resourceGroup: r.resource_group as KnowledgeDoc['resourceGroup'] } : {}),
      contentText: String(r.content_text ?? ''),
      uploadedByUid: String(r.uploaded_by_uid),
      ...(r.manufacturer ? { manufacturer: String(r.manufacturer) } : {}),
      ...(r.product_sku ? { productSku: String(r.product_sku) } : {}),
      ...(r.model ? { model: String(r.model) } : {}),
      ...(r.source_filename ? { sourceFilename: String(r.source_filename) } : {}),
      provenance: r.provenance as KnowledgeDoc['provenance'],
      status: r.status as KnowledgeDoc['status'],
      ...(Array.isArray(r.allowed_roles) && r.allowed_roles.length > 0
        ? { allowedRoles: r.allowed_roles as KnowledgeDoc['allowedRoles'] }
        : {}),
      ...(Array.isArray(r.allowed_branch_ids) && r.allowed_branch_ids.length > 0
        ? { allowedBranchIds: r.allowed_branch_ids as string[] }
        : {}),
      ...(r.is_built_in ? { isBuiltIn: true } : {}),
    }));

    const integrations: IntegrationConfig[] = intgRes.rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      category: r.category as IntegrationConfig['category'],
      status: r.status as IntegrationConfig['status'],
      syncSchedule: String(r.sync_schedule),
      ...(r.endpoint_url ? { endpointUrl: String(r.endpoint_url) } : {}),
      ...(r.last_sync_at ? { lastSyncAt: String(r.last_sync_at) } : {}),
      recordsSynced: Number(r.records_synced) || 0,
      updatedByUid: String(r.updated_by_uid),
    }));

    return {
      provenance: { ...this.provenance },
      branches,
      products,
      inventory,
      purchaseOrders,
      customers,
      quotations,
      salesOrders,
      replenishmentOpportunities,
      assets,
      serviceRecords,
      knowledgeDocs,
      integrations,
    };
  }
}
