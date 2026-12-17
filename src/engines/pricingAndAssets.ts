import type {
  Asset,
  Customer,
  FilteredCustomer,
  FilteredProduct,
  FilteredServiceRecord,
  InventoryItem,
  Product,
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
