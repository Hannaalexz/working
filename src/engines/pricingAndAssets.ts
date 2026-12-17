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
  requestedItems: Array<{ productId: string; quantity: number }>,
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
    const lineTotal = Math.round(product.sellingPrice * qty * 100) / 100;
    subtotal += lineTotal;
    if (typeof product.costPrice === 'number') {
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
      unitPrice: product.sellingPrice,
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
    approvalReasons.push(`Quotation total ($${totalAmount.toLocaleString()}) requires manager sign-off.`);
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

export interface WarrantyEvaluation {
  assetId: string;
  serialNumber: string;
  daysUntilExpiry: number;
  alertTier: 'Expired' | '7-Day Critical' | '30-Day Urgent' | '60-Day Upcoming' | '90-Day Watch' | 'Active';
  serviceCount: number;
  totalServiceCost?: number;
  ageYears: number;
  refreshScore: number;
  refreshPriority: 'Urgent Refresh' | 'Plan Upgrade' | 'Monitor' | 'Healthy';
  refreshReason: string;
}

export function evaluateAssetLifecycle(
  asset: Asset,
  records: Array<ServiceRecord | FilteredServiceRecord>,
  referenceDate = new Date('2026-12-15T00:00:00Z'),
): WarrantyEvaluation {
  const expiryMs = new Date(asset.warrantyExpiry).getTime();
  const installMs = new Date(asset.installationDate).getTime();
  const refMs = referenceDate.getTime();

  const daysUntilExpiry = Number.isNaN(expiryMs)
    ? 0
    : Math.round((expiryMs - refMs) / (1000 * 60 * 60 * 24));
  const ageYears = Number.isNaN(installMs)
    ? 1
    : Math.max(0.1, Math.round(((refMs - installMs) / (1000 * 60 * 60 * 24 * 365)) * 10) / 10);

  let alertTier: WarrantyEvaluation['alertTier'] = 'Active';
  if (daysUntilExpiry < 0) alertTier = 'Expired';
  else if (daysUntilExpiry <= 7) alertTier = '7-Day Critical';
  else if (daysUntilExpiry <= 30) alertTier = '30-Day Urgent';
  else if (daysUntilExpiry <= 60) alertTier = '60-Day Upcoming';
  else if (daysUntilExpiry <= 90) alertTier = '90-Day Watch';

  const assetServices = records.filter((r) => r.assetId === asset.id || r.serialNumber === asset.serialNumber);
  const serviceCount = assetServices.length;
  const hasVisibleServiceCosts =
    serviceCount === 0 ||
    assetServices.every(
      (r) => typeof r.laborCost === 'number' && typeof r.serviceCost === 'number',
    );
  const totalServiceCost = hasVisibleServiceCosts
    ? Math.round(
        assetServices.reduce((acc, r) => acc + (r.laborCost ?? 0) + (r.serviceCost ?? 0), 0) * 100,
      ) / 100
    : undefined;

  let refreshScore = 0;
  const reasons: string[] = [];

  if (ageYears >= 5) {
    refreshScore += 40;
    reasons.push(`${ageYears} yrs old (exceeds 5-yr lifecycle)`);
  } else if (ageYears >= 3.5) {
    refreshScore += 20;
    reasons.push(`${ageYears} yrs in service`);
  }

  if (daysUntilExpiry < 0) {
    refreshScore += 25;
    reasons.push('Out of warranty');
  } else if (daysUntilExpiry <= 60) {
    refreshScore += 12;
  }

  if (serviceCount >= 3) {
    refreshScore += 30;
    reasons.push(`${serviceCount} recurring service tickets`);
  } else if (serviceCount === 2) {
    refreshScore += 15;
    reasons.push('2 service interventions');
  }

  if (totalServiceCost !== undefined && totalServiceCost >= 600) {
    refreshScore += 20;
    reasons.push(`$${totalServiceCost.toLocaleString()} cumulative repair cost`);
  }

  let refreshPriority: WarrantyEvaluation['refreshPriority'] = 'Healthy';
  if (refreshScore >= 65) refreshPriority = 'Urgent Refresh';
  else if (refreshScore >= 40) refreshPriority = 'Plan Upgrade';
  else if (refreshScore >= 20) refreshPriority = 'Monitor';

  return {
    assetId: asset.id,
    serialNumber: asset.serialNumber,
    daysUntilExpiry,
    alertTier,
    serviceCount,
    ...(totalServiceCost !== undefined ? { totalServiceCost } : {}),
    ageYears,
    refreshScore,
    refreshPriority,
    refreshReason: reasons.length > 0 ? reasons.join(' · ') : 'Operating within nominal lifecycle bounds',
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
    | 'end-of-support-review'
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
    verifiedCustomerAssetCount: number;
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

    if (!serial) missingInformation.push('Verified serial number.');
    if (!assetTag) missingInformation.push('Asset identifier.');
    if (!installDate) missingInformation.push('Verified installation/acquisition date.');
    if (!warrantyExpiry) missingInformation.push('Verified warranty expiry date.');
    if (!customer) missingInformation.push('Confirmed customer ownership.');
    if (!product) missingInformation.push('Confirmed catalog/product relationship.');

    let warrantyStatus: WarrantyStatus = 'missing';
    let daysUntilWarrantyExpiry: number | null = null;
    if (warrantyExpiry) {
      const expiryTime = Date.parse(`${warrantyExpiry}T00:00:00Z`);
      if (!Number.isFinite(expiryTime)) {
        warrantyStatus = 'invalid';
      } else if (warrantyStart && Date.parse(`${warrantyStart}T00:00:00Z`) > expiryTime) {
        warrantyStatus = 'invalid';
        missingInformation.push('Warranty start is inconsistent with warranty expiry.');
      } else {
        daysUntilWarrantyExpiry = Math.round((expiryTime - refTime) / 86400000);
        warrantyStatus =
          daysUntilWarrantyExpiry < 0
            ? 'expired'
            : daysUntilWarrantyExpiry <= attentionDays
              ? 'approaching-expiry'
              : 'active';
      }
    } else if (!meaningfulText(asset.warrantyExpiry)) {
      warrantyStatus = 'unknown';
    }

    const lifecycleStatus: InstalledLifecycleStatus =
      product?.lifecycleStatus === 'End of Sale'
        ? 'end-of-sale'
        : product?.lifecycleStatus === 'End of Support'
          ? 'end-of-support'
          : product?.lifecycleStatus === 'Deprecated'
            ? 'deprecated'
            : 'active';
    const lifecycleEvidence: string[] = [];
    if (product?.lifecycleStatus && product.lifecycleStatus !== 'Active' && product.lifecycleStatus !== 'Unknown') {
      lifecycleEvidence.push(`Catalog lifecycle status: ${product.lifecycleStatus}.`);
    } else if (product?.lifecycleStatus === 'Unknown') {
      lifecycleEvidence.push('Catalog lifecycle status is unknown.');
    } else {
      lifecycleEvidence.push('No end-of-sale, end-of-support, or deprecated lifecycle status is documented.');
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
      warrantyStart,
      warrantyExpiry,
      warrantyStatus,
      daysUntilWarrantyExpiry,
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
            ? `Warranty expired on ${warrantyExpiry}.`
            : `Warranty expires on ${warrantyExpiry} (${daysUntilWarrantyExpiry} days remaining).`,
        ],
        recommendedNextAction: 'Confirm current equipment status and discuss authorized warranty or replacement options.',
        evidenceQuality: 'strong',
        missingInformation: missingInformation.filter((item) => item.includes('serial') || item.includes('customer')),
        priority: warrantyStatus === 'expired' ? 'high' : 'medium',
        advisoryOnly: true,
      });
    }
    if (lifecycleStatus === 'end-of-sale' || lifecycleStatus === 'end-of-support' || lifecycleStatus === 'deprecated') {
      opportunities.push({
        id: `lifecycle-${asset.id}`,
        customerId: position.customerId,
        customerName,
        assetId: asset.id,
        serialNumber: serial,
        branchId: asset.branchId,
        opportunityType: 'end-of-support-review',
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
    verifiedCustomerAssetCount: assets.filter((asset) =>
      asset.customerId !== '' && asset.serialNumber !== null,
    ).length,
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
    warnings.add('Synthetic demonstration assets are not authoritative AMU installed-base records.');
  }
  if (assets.some((asset) => asset.customerId === '')) {
    warnings.add('One or more asset records lack confirmed customer ownership.');
  }
  if (assets.some((asset) => asset.serialNumber === null)) {
    warnings.add('One or more asset records lack a verified serial number.');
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

export function predictCustomerConsumablesWindow(
  customer: Customer | FilteredCustomer,
  customerAssets: Asset[],
  products: Array<Product | FilteredProduct>,
  referenceDate = new Date('2026-12-15T00:00:00Z'),
): {
  recommendedConsumable: Product | FilteredProduct | undefined;
  expectedDate: string;
  daysRemaining: number;
  basis: 'Device Telemetry' | 'Historical Interval' | 'Estimated Volume';
  confidencePct: number;
  recommendedQty: number;
} {
  const consumables = products.filter(
    (p) => p.category === 'Toner Cartridge' || p.category === 'Ink & Supplies',
  );
  let matchedConsumable = consumables[0];
  let basis: 'Device Telemetry' | 'Historical Interval' | 'Estimated Volume' = 'Historical Interval';

  if (customerAssets.length > 0) {
    const firstAsset = customerAssets[0];
    const compatSku = firstAsset.compatibleConsumableSkus?.[0];
    const found = consumables.find((c) => c.sku === compatSku);
    if (found) matchedConsumable = found;
    if ((firstAsset.monthlyPageVolume ?? 0) > 0) {
      basis = 'Estimated Volume';
    }
  }

  const lastPurchaseMs = customer.lastPurchaseDate
    ? new Date(customer.lastPurchaseDate).getTime()
    : referenceDate.getTime() - 45 * 86400000;
  const nextMs = lastPurchaseMs + customer.purchaseFrequencyDays * 86400000;
  const daysRemaining = Math.round((nextMs - referenceDate.getTime()) / 86400000);
  const expectedDate = new Date(nextMs).toISOString().slice(0, 10);

  const totalMonthlyPages = customerAssets.reduce((sum, a) => sum + (a.monthlyPageVolume ?? 2500), 0);
  const yieldPages = matchedConsumable?.yieldPages ?? 8500;
  const recommendedQty = Math.max(1, Math.min(12, Math.ceil((totalMonthlyPages * 2) / yieldPages)));
  const confidencePct = basis === 'Estimated Volume' ? 86 : 78;

  return {
    recommendedConsumable: matchedConsumable,
    expectedDate,
    daysRemaining,
    basis,
    confidencePct,
    recommendedQty,
  };
}
