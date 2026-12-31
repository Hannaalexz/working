import type {
  Asset,
  Customer,
  FilteredCustomer,
  FilteredProduct,
  FilteredServiceRecord,
  InventoryItem,
  Product,
  RolePermissions,
  QuotationItem,
  ServiceRecord,
} from '../types/enterprise.ts';

export interface QuotationCalculation {
  items: QuotationItem[];
  subtotal: number;
  discountPct: number;
  discountAmount: number;
  taxAmount: number;
  deliveryFee: number;
  totalAmount: number;
  estimatedMarginPct?: number;
  requiresApproval: boolean;
  approvalReasons: string[];
  stockWarnings: string[];
}

export function calculateQuotationDeterministic(
  requestedItems: Array<{ productId: string; quantity: number; unitPrice?: number }>,
  products: Array<Product | FilteredProduct>,
  inventory: InventoryItem[],
  branchId: string,
  discountPct: number,
  deliveryFee = 0,
  taxRate = 0.15,
): QuotationCalculation {
  const safeDiscount = Math.max(0, Math.min(50, Number(discountPct) || 0));
  const safeDelivery = Math.max(0, Number(deliveryFee) || 0);
  const approvalReasons: string[] = [];
  const stockWarnings: string[] = [];

  let subtotal = 0;
  let totalCost = 0;
  let allItemsHaveCost = true;
  const lineItems: QuotationItem[] = [];

  for (const req of requestedItems) {
    const product = products.find((p) => p.id === req.productId);
    if (!product) continue;
    const qty = Math.max(1, Math.floor(req.quantity));
    const effectiveUnitPrice =
      typeof req.unitPrice === 'number' &&
      Number.isFinite(req.unitPrice) &&
      req.unitPrice >= 0 &&
      req.unitPrice <= 1_000_000_000
        ? Math.round(req.unitPrice * 100) / 100
        : product.sellingPrice;
    const lineTotal = Math.round(effectiveUnitPrice * qty * 100) / 100;
    subtotal += lineTotal;
    if (!product.costUnknown && typeof product.costPrice === 'number') {
      totalCost += product.costPrice * qty;
    } else {
      allItemsHaveCost = false;
    }

    if (safeDiscount > product.maxDiscountPct) {
      approvalReasons.push(
        `Requested ${safeDiscount}% discount exceeds ${product.sku} policy ceiling (${product.maxDiscountPct}%).`,
      );
    }

    const branchStock = inventory.find(
      (i) => i.productId === product.id && i.branchId === branchId,
    );
    const totalAvailable = inventory
      .filter((i) => i.productId === product.id)
      .reduce((acc, i) => acc + Math.max(0, i.availableQty - i.committedQty), 0);

    const branchAvail = branchStock
      ? Math.max(0, branchStock.availableQty - branchStock.committedQty)
      : 0;

    if (branchAvail < qty) {
      if (totalAvailable >= qty) {
        stockWarnings.push(
          `${product.sku}: ${branchAvail} available in selected branch (${totalAvailable} across network — inter-branch transfer needed).`,
        );
      } else {
        stockWarnings.push(
          `${product.sku}: Only ${totalAvailable} available across all branches for requested ${qty} units.`,
        );
      }
    }

    lineItems.push({
      productId: product.id,
      sku: product.sku,
      name: product.name,
      quantity: qty,
      unitPrice: effectiveUnitPrice,
      lineTotal,
    });
  }

  const discountAmount = Math.round(subtotal * (safeDiscount / 100) * 100) / 100;
  const discountedSubtotal = Math.max(0, subtotal - discountAmount);
  const taxAmount = Math.round(discountedSubtotal * taxRate * 100) / 100;
  const totalAmount = Math.round((discountedSubtotal + taxAmount + safeDelivery) * 100) / 100;
  const estimatedMarginPct =
    allItemsHaveCost && lineItems.length > 0 && discountedSubtotal > 0
      ? Math.round(((discountedSubtotal - totalCost) / discountedSubtotal) * 1000) / 10
      : undefined;

  if (safeDiscount > 5 && approvalReasons.length === 0) {
    approvalReasons.push(`Discount of ${safeDiscount}% exceeds representative self-approval limit (5%).`);
  }
  if (totalAmount >= 15000) {
    approvalReasons.push(`Quotation total (ETB ${totalAmount.toLocaleString()}) requires manager sign-off.`);
  }
  if (estimatedMarginPct !== undefined && estimatedMarginPct < 15 && subtotal > 0) {
    approvalReasons.push(`Net margin (${estimatedMarginPct}%) is below enterprise floor (15%).`);
  }

  return {
    items: lineItems,
    subtotal: Math.round(subtotal * 100) / 100,
    discountPct: safeDiscount,
    discountAmount,
    taxAmount,
    deliveryFee: safeDelivery,
    totalAmount,
    ...(estimatedMarginPct !== undefined ? { estimatedMarginPct } : {}),
    requiresApproval: approvalReasons.length > 0,
    approvalReasons,
    stockWarnings,
  };
}

export type WarrantyStatus =
  | 'active'
  | 'approaching-expiry'
  | 'expired'
  | 'unknown'
  | 'missing'
  | 'invalid';

export type InstalledLifecycleStatus =
  | 'active'
  | 'end-of-sale'
  | 'end-of-support'
  | 'deprecated'
  | 'unknown';

export interface InstalledAssetIntelligence {
  assetId: string;
  customerId: string;
  customerName: string;
  branchId: string;
  location: string;
  manufacturer: string;
  model: string;
  category: string | null;
  sku: string;
  serialNumber: string | null;
  assetTag: string | null;
  installationDate: string | null;
  warrantyStart: string | null;
  warrantyExpiry: string | null;
  warrantyStatus: WarrantyStatus;
  daysUntilWarrantyExpiry: number | null;
  manufacturerWarrantyStart: string | null;
  manufacturerWarrantyExpiry: string | null;
  manufacturerWarrantyStatus: WarrantyStatus;
  manufacturerDaysUntilExpiry: number | null;
  companyWarrantyStart: string | null;
  companyWarrantyExpiry: string | null;
  companyWarrantyStatus: WarrantyStatus | 'pending-invoice' | 'none';
  companyDaysUntilExpiry: number | null;
  customerWarrantyStatus?: 'Pending Invoice' | 'Active' | 'Expired' | 'Not Applicable';
  invoiceNumber?: string | null;
  invoiceDate?: string | null;
  equipmentAgeYears: number | null;
  assetStatus: string;
  lifecycleStatus: InstalledLifecycleStatus;
  lifecycleEvidence: string[];
  serviceCount: number;
  openServiceCount: number;
  repeatService: boolean;
  repeatServiceEvidence: string[];
  missingInformation: string[];
  dataSource: 'synthetic' | 'odoo-readonly' | 'platform-managed';
}

export interface InstalledBaseOpportunity {
  id: string;
  customerId: string;
  customerName: string;
  assetId: string;
  serialNumber: string | null;
  branchId: string;
  opportunityType:
    | 'warranty-follow-up'
    | 'replacement-planning'
    | 'end-of-sale-review'
    | 'end-of-support-review'
    | 'deprecated-product-review'
    | 'consumables-review'
    | 'repeat-service-review';
  evidence: string[];
  recommendedNextAction: string;
  evidenceQuality: 'strong' | 'moderate' | 'limited';
  missingInformation: string[];
  priority: 'high' | 'medium' | 'low';
  advisoryOnly: true;
}

export interface InstalledBaseIntelligence {
  referenceDate: string;
  provenance: {
    source: string;
    isSynthetic: boolean;
    label: string;
  };
  summary: {
    assetCount: number;
    customerLinkedAssetCount: number;
    activeWarrantyCount: number;
    unknownWarrantyCount: number;
    approachingWarrantyCount: number;
    expiredWarrantyCount: number;
    lifecycleConcernCount: number;
    repeatServiceCount: number;
    incompleteRecordCount: number;
  };
  assets: InstalledAssetIntelligence[];
  opportunities: InstalledBaseOpportunity[];
  missingDataWarnings: string[];
}

function normalizeDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || /^un(set|confirmed)|unknown/i.test(trimmed)) return null;
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!isoMatch) return null;
  const [, year, month, day] = isoMatch;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (
    date.getUTCFullYear() !== Number(year) ||
    date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day)
  ) return null;
  return trimmed;
}

function meaningfulText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || /^(unconfirmed|unknown|unset|unmapped)/i.test(trimmed)) return null;
  return trimmed;
}

export function buildInstalledBaseIntelligence(params: {
  assets: Asset[];
  serviceRecords: Array<ServiceRecord | FilteredServiceRecord>;
  products: Array<Product | FilteredProduct>;
  customers: Array<Customer | FilteredCustomer>;
  provenance: {
    source: string;
    isSynthetic: boolean;
    label: string;
  };
  permissions: RolePermissions;
  referenceDate?: string;
  attentionDays?: number;
  branchScopeLabel?: string;
}): InstalledBaseIntelligence {
  const referenceDate = normalizeDate(params.referenceDate) ?? new Date().toISOString().slice(0, 10);
  const attentionDays = Math.max(1, Math.min(365, Number(params.attentionDays) || 90));
  const refTime = Date.parse(`${referenceDate}T00:00:00Z`);
  const productById = new Map(params.products.map((product) => [product.id, product]));
  const customerById = new Map(params.customers.map((customer) => [customer.id, customer]));
  const warnings = new Set<string>();
  const assets: InstalledAssetIntelligence[] = [];
  const opportunities: InstalledBaseOpportunity[] = [];

  for (const asset of params.assets) {
    const serial = meaningfulText(asset.serialNumber);
    const assetTag = meaningfulText(asset.assetTag);
    const rawInstallDate = meaningfulText(asset.installationDate);
    const rawWarrantyStart = meaningfulText(asset.warrantyStart);
    const rawWarrantyExpiry = meaningfulText(asset.warrantyExpiry);
    const installDate = normalizeDate(asset.installationDate);
    const warrantyStart = normalizeDate(asset.warrantyStart);
    const warrantyExpiry = normalizeDate(asset.warrantyExpiry);
    const product = productById.get(asset.productId);
    const customer = customerById.get(asset.customerId);
    const customerName =
      params.permissions.viewCustomerPii
        ? meaningfulText(customer?.name) ?? meaningfulText(asset.customerName) ?? 'Unverified customer'
        : 'Customer PII restricted';
    const missingInformation: string[] = [];

    if (!serial) missingInformation.push('Serial number is missing or unverified.');
    if (!assetTag) missingInformation.push('Asset identifier.');
    if (!installDate) {
      missingInformation.push(
        rawInstallDate
          ? 'Recorded installation/acquisition date is invalid.'
          : 'Installation/acquisition date is missing.',
      );
    }
    if (!warrantyExpiry) {
      missingInformation.push(
        rawWarrantyExpiry ? 'Recorded warranty expiry date is invalid.' : 'Warranty expiry date is missing.',
      );
    }
    if (!customer) missingInformation.push('Customer ownership is missing or unconfirmed.');
    if (!product) missingInformation.push('Confirmed catalog/product relationship.');
    const rawMfrStart = meaningfulText(asset.manufacturerWarrantyStart) ?? rawWarrantyStart;
    const rawMfrExpiry = meaningfulText(asset.manufacturerWarrantyExpiry) ?? rawWarrantyExpiry;
    const mfrStart = normalizeDate(asset.manufacturerWarrantyStart) ?? warrantyStart;
    const mfrExpiry = normalizeDate(asset.manufacturerWarrantyExpiry) ?? warrantyExpiry;

    const rawCompanyStart = meaningfulText(asset.companyWarrantyStart);
    const rawCompanyExpiry = meaningfulText(asset.companyWarrantyExpiry);
    const companyStart = normalizeDate(asset.companyWarrantyStart);
    const companyExpiry = normalizeDate(asset.companyWarrantyExpiry);

    const evaluateWarrantyWindow = (
      rawStart: string | null,
      start: string | null,
      rawExpiry: string | null,
      expiry: string | null,
      label: string,
    ): { status: WarrantyStatus; daysLeft: number | null } => {
      const badStart = rawStart !== null && start === null;
      if (badStart) {
        missingInformation.push(`Recorded ${label} start date is invalid.`);
      }
      if (expiry) {
        const expiryTime = Date.parse(`${expiry}T00:00:00Z`);
        if (!Number.isFinite(expiryTime) || badStart) {
          return { status: 'invalid', daysLeft: null };
        }
        if (start && Date.parse(`${start}T00:00:00Z`) > expiryTime) {
          missingInformation.push(`${label} start is inconsistent with expiry.`);
          return { status: 'invalid', daysLeft: null };
        }
        const daysLeft = Math.round((expiryTime - refTime) / 86400000);
        return {
          status: daysLeft < 0 ? 'expired' : daysLeft <= attentionDays ? 'approaching-expiry' : 'active',
          daysLeft,
        };
      }
      if (!rawExpiry) return { status: 'unknown', daysLeft: null };
      return { status: 'invalid', daysLeft: null };
    };

    const mfrEval = evaluateWarrantyWindow(rawMfrStart, mfrStart, rawMfrExpiry, mfrExpiry, 'manufacturer warranty');
    const explicitPendingInvoice = asset.customerWarrantyStatus === 'Pending Invoice';
    const hasCompanyWarranty = Boolean(
      explicitPendingInvoice || rawCompanyExpiry || rawCompanyStart || (asset.companyWarrantyMonths ?? 0) > 0,
    );
    const companyEval: { status: WarrantyStatus | 'pending-invoice' | 'none'; daysLeft: number | null } =
      explicitPendingInvoice
        ? { status: 'pending-invoice', daysLeft: null }
        : hasCompanyWarranty
          ? evaluateWarrantyWindow(rawCompanyStart, companyStart, rawCompanyExpiry, companyExpiry, 'company warranty')
          : { status: 'none', daysLeft: null };

    const pickLatest =
      companyExpiry && (!mfrExpiry || companyExpiry >= mfrExpiry) && companyEval.status !== 'none'
        ? {
            start: companyStart,
            expiry: companyExpiry,
            status: companyEval.status,
            daysLeft: companyEval.daysLeft,
          }
        : {
            start: mfrStart,
            expiry: mfrExpiry,
            status: mfrEval.status,
            daysLeft: mfrEval.daysLeft,
          };

    const effectiveWarrantyStart = pickLatest.start ?? warrantyStart;
    const effectiveWarrantyExpiry = pickLatest.expiry ?? warrantyExpiry;
    const warrantyStatus: WarrantyStatus =
      pickLatest.status === 'pending-invoice' ? mfrEval.status : pickLatest.status;
    const daysUntilWarrantyExpiry: number | null = pickLatest.daysLeft;

    const lifecycleStatus: InstalledLifecycleStatus =
      !product || !product.lifecycleStatus || product.lifecycleStatus === 'Unknown'
        ? 'unknown'
        : product.lifecycleStatus === 'End of Sale'
          ? 'end-of-sale'
          : product.lifecycleStatus === 'End of Support'
            ? 'end-of-support'
            : product.lifecycleStatus === 'Deprecated'
              ? 'deprecated'
              : 'active';
    const lifecycleEvidence: string[] = [];
    if (!product) {
      lifecycleEvidence.push('Catalog relationship is unconfirmed; lifecycle status is unavailable.');
    } else if (product.lifecycleStatus && product.lifecycleStatus !== 'Active' && product.lifecycleStatus !== 'Unknown') {
      lifecycleEvidence.push(`Catalog lifecycle status: ${product.lifecycleStatus}.`);
    } else if (!product.lifecycleStatus || product.lifecycleStatus === 'Unknown') {
      lifecycleEvidence.push('Catalog lifecycle status is unknown.');
    } else {
      lifecycleEvidence.push('Catalog lifecycle status: Active.');
    }

    let equipmentAgeYears: number | null = null;
    if (installDate) {
      const installTime = Date.parse(`${installDate}T00:00:00Z`);
      if (installTime <= refTime) {
        equipmentAgeYears = Number(((refTime - installTime) / (365.25 * 86400000)).toFixed(1));
      } else {
        missingInformation.push('Installation/acquisition date is in the future.');
      }
    }

    const relatedServices = params.serviceRecords.filter(
      (record) =>
        record.assetId === asset.id ||
        (serial !== null && record.serialNumber === serial),
    );
    const openServiceCount = relatedServices.filter(
      (record) => record.resolutionStatus !== 'Resolved',
    ).length;
    const repeatService = relatedServices.length >= 2;
    const repeatServiceEvidence =
      repeatService
        ? [`${relatedServices.length} recorded service entries are linked to this asset.`]
        : [];

    const dataSource: InstalledAssetIntelligence['dataSource'] =
      params.provenance.isSynthetic
        ? 'synthetic'
        : params.provenance.source === 'odoo-readonly'
          ? 'odoo-readonly'
          : 'platform-managed';

    const position: InstalledAssetIntelligence = {
      assetId: asset.id,
      customerId: customer ? customer.id : '',
      customerName,
      branchId: asset.branchId,
      location: params.permissions.viewCustomerPii
        ? meaningfulText(asset.installationLocation) ?? 'Location unavailable'
        : 'Location restricted',
      manufacturer: meaningfulText(asset.brand) ?? 'Unknown manufacturer',
      model: meaningfulText(asset.model) ?? 'Unknown model',
      category: product?.category ?? null,
      sku: meaningfulText(asset.sku) ?? 'Unmapped SKU',
      serialNumber: serial,
      assetTag,
      installationDate: installDate,
      warrantyStart: effectiveWarrantyStart,
      warrantyExpiry: effectiveWarrantyExpiry,
      warrantyStatus,
      daysUntilWarrantyExpiry,
      manufacturerWarrantyStart: mfrStart,
      manufacturerWarrantyExpiry: mfrExpiry,
      manufacturerWarrantyStatus: mfrEval.status,
      manufacturerDaysUntilExpiry: mfrEval.daysLeft,
      companyWarrantyStart: hasCompanyWarranty ? companyStart : null,
      companyWarrantyExpiry: hasCompanyWarranty ? companyExpiry : null,
      companyWarrantyStatus: companyEval.status,
      companyDaysUntilExpiry: companyEval.daysLeft,
      customerWarrantyStatus:
        asset.customerWarrantyStatus ??
        (companyEval.status === 'pending-invoice'
          ? 'Pending Invoice'
          : companyEval.status === 'active' || companyEval.status === 'approaching-expiry'
            ? 'Active'
            : companyEval.status === 'expired'
              ? 'Expired'
              : 'Not Applicable'),
      invoiceNumber: meaningfulText(asset.invoiceNumber),
      invoiceDate: normalizeDate(asset.invoiceDate),
      equipmentAgeYears,
      assetStatus: asset.status,
      lifecycleStatus,
      lifecycleEvidence,
      serviceCount: relatedServices.length,
      openServiceCount,
      repeatService,
      repeatServiceEvidence,
      missingInformation,
      dataSource,
    };
    assets.push(position);

    if (warrantyStatus === 'expired' || warrantyStatus === 'approaching-expiry') {
      opportunities.push({
        id: `warranty-${asset.id}`,
        customerId: position.customerId,
        customerName,
        assetId: asset.id,
        serialNumber: serial,
        branchId: asset.branchId,
        opportunityType: 'warranty-follow-up',
        evidence: [
          warrantyStatus === 'expired'
            ? `Warranty expired on ${effectiveWarrantyExpiry}.`
            : `Warranty expires on ${effectiveWarrantyExpiry} (${daysUntilWarrantyExpiry} days remaining).`,
        ],
        recommendedNextAction: 'Confirm current equipment status and discuss authorized warranty or replacement options.',
        evidenceQuality: 'strong',
        missingInformation: missingInformation.filter((item) => item.includes('serial') || item.includes('customer')),
        priority: warrantyStatus === 'expired' ? 'high' : 'medium',
        advisoryOnly: true,
      });
    }
    if (lifecycleStatus === 'end-of-sale' || lifecycleStatus === 'end-of-support' || lifecycleStatus === 'deprecated') {
      const opportunityType: InstalledBaseOpportunity['opportunityType'] =
        lifecycleStatus === 'end-of-sale'
          ? 'end-of-sale-review'
          : lifecycleStatus === 'end-of-support'
            ? 'end-of-support-review'
            : 'deprecated-product-review';
      opportunities.push({
        id: `lifecycle-${asset.id}`,
        customerId: position.customerId,
        customerName,
        assetId: asset.id,
        serialNumber: serial,
        branchId: asset.branchId,
        opportunityType,
        evidence: lifecycleEvidence,
        recommendedNextAction: 'Review the documented lifecycle status and suitable successor or support options with the customer.',
        evidenceQuality: 'moderate',
        missingInformation: missingInformation.filter((item) =>
          item.includes('serial') || item.includes('catalog') || item.includes('customer'),
        ),
        priority: lifecycleStatus === 'end-of-support' ? 'high' : 'medium',
        advisoryOnly: true,
      });
    }
    if (repeatService) {
      opportunities.push({
        id: `repeat-service-${asset.id}`,
        customerId: position.customerId,
        customerName,
        assetId: asset.id,
        serialNumber: serial,
        branchId: asset.branchId,
        opportunityType: 'repeat-service-review',
        evidence: repeatServiceEvidence,
        recommendedNextAction: 'Review the repeated service pattern and determine whether a technical or replacement discussion is appropriate.',
        evidenceQuality: relatedServices.length >= 3 ? 'moderate' : 'limited',
        missingInformation: ['Issue category and resolution evidence for each event.'],
        priority: relatedServices.length >= 3 ? 'high' : 'medium',
        advisoryOnly: true,
      });
    }
  }

  const unknownWarrantyCount = assets.filter((asset) =>
    ['unknown', 'missing', 'invalid'].includes(asset.warrantyStatus),
  ).length;
  const summary = {
    assetCount: assets.length,
    customerLinkedAssetCount: assets.filter((asset) => asset.customerId !== '').length,
    activeWarrantyCount: assets.filter((asset) => asset.warrantyStatus === 'active').length,
    unknownWarrantyCount,
    approachingWarrantyCount: assets.filter((asset) => asset.warrantyStatus === 'approaching-expiry').length,
    expiredWarrantyCount: assets.filter((asset) => asset.warrantyStatus === 'expired').length,
    lifecycleConcernCount: assets.filter((asset) =>
      ['end-of-sale', 'end-of-support', 'deprecated'].includes(asset.lifecycleStatus),
    ).length,
    repeatServiceCount: assets.filter((asset) => asset.repeatService).length,
    incompleteRecordCount: assets.filter((asset) => asset.missingInformation.length > 0).length,
  };

  if (params.provenance.isSynthetic) {
    warnings.add('Synthetic demonstration assets are not authoritative installed-base records.');
  } else {
    warnings.add('The asset model has no per-record verification field; imported records require confirmation before being treated as installed equipment.');
  }
  if (assets.some((asset) => asset.customerId === '')) {
    warnings.add('One or more asset records lack confirmed customer ownership.');
  }
  if (assets.some((asset) => asset.serialNumber === null)) {
    warnings.add('One or more asset records lack a serial number or serial verification.');
  }

  return {
    referenceDate,
    provenance: params.provenance,
    summary,
    assets,
    opportunities,
    missingDataWarnings: Array.from(warnings),
  };
}
