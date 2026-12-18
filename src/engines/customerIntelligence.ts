import type {
  Asset,
  Branch,
  Customer,
  DataProvenance,
  FilteredProduct,
  Product,
  ProductCategory,
  ProductType,
  RolePermissions,
  SalesOrder,
  ServiceRecord,
} from '../types/enterprise.ts';
import { findAlternativeProducts, findRelatedProducts, normalizeCatalogProduct } from './productIntelligence.ts';

export type RetentionClassification =
  | 'healthy'
  | 'monitor'
  | 'declining'
  | 'inactive'
  | 'insufficient-history';

export type RelationshipClassification =
  | 'new'
  | 'repeat'
  | 'single-purchase'
  | 'inactive'
  | 'insufficient-history';

export type IntelligencePriority = 'high' | 'medium' | 'low' | 'none';
export type EvidenceStrength = 'strong' | 'moderate' | 'limited';
export type CustomerOpportunityType = 'cross-sell' | 'up-sell' | 'replacement' | 'category-expansion';

export interface CustomerPurchaseItem {
  productId: string;
  sku: string;
  productName: string;
  category?: ProductCategory;
  productType?: ProductType;
  quantity: number;
  observedRevenue?: number;
}

export interface CustomerPurchase {
  orderNumber: string;
  orderDate: string | null;
  items: CustomerPurchaseItem[];
  observedRevenue?: number;
}

export interface CustomerProductInterest {
  productId: string;
  sku: string;
  name: string;
  category: ProductCategory;
  quantityPurchased: number;
  orderCount: number;
  firstPurchasedOn: string | null;
  lastPurchasedOn: string | null;
}

export interface Customer360Profile {
  id: string;
  name: string;
  segment: Customer['segment'];
  city: string;
  branchId: string;
  branchName?: string;
  crmRetentionTier: Customer['retentionTier'];
  contact?: {
    name: string;
    email: string;
    phone?: string;
    consentChannels: Array<'Email' | 'SMS' | 'WhatsApp'>;
  };
  firstPurchaseDate: string | null;
  lastPurchaseDate: string | null;
  purchaseCount: number;
  totalObservedRevenue?: number | null;
  averageOrderValue?: number | null;
  revenueContributionPct?: number | null;
  purchaseFrequencyDays: number | null;
  recencyDays: number | null;
  relationshipClassification: RelationshipClassification;
  retentionClassification: RetentionClassification;
  retentionExplanation: string;
  activityChange: 'increasing' | 'stable' | 'declining' | 'insufficient-history';
  activityExplanation: string;
  followUpPriority: IntelligencePriority;
  productCategories: ProductCategory[];
  productInterests: CustomerProductInterest[];
  purchaseHistory: CustomerPurchase[];
}

export interface ReplenishmentRecommendation {
  id: string;
  customerId: string;
  customerName: string;
  branchId: string;
  productId: string;
  productSku: string;
  productName: string;
  category: ProductCategory;
  lastPurchaseDate: string;
  historicalIntervalDays: number;
  expectedNextPurchaseDate: string;
  daysUntilExpected: number;
  purchaseCount: number;
  compatibilityEvidence: string;
  evidence: string;
  evidenceStrength: EvidenceStrength;
  priority: Exclude<IntelligencePriority, 'none'>;
}

export interface CustomerOpportunity {
  id: string;
  customerId: string;
  customerName: string;
  branchId: string;
  type: CustomerOpportunityType;
  sourceProductSku: string;
  suggestedProductId: string;
  suggestedProductSku: string;
  suggestedProductName: string;
  suggestedCategory: ProductCategory;
  evidence: string[];
  rationale: string;
  evidenceStrength: EvidenceStrength;
  priority: Exclude<IntelligencePriority, 'none'>;
}

export interface CustomerIntelligenceResult {
  referenceDate: string;
  provenance: DataProvenance;
  summary: {
    customerCount: number;
    customersWithOrderHistory: number;
    repeatCustomerCount: number;
    repeatCustomerRatePct: number | null;
    totalObservedRevenue?: number | null;
    retentionDistribution: Record<RetentionClassification, number>;
    highPriorityFollowUps: number;
  };
  profiles: Customer360Profile[];
  replenishmentRecommendations: ReplenishmentRecommendation[];
  opportunities: CustomerOpportunity[];
}

export interface SalesCopilotOpportunity {
  id: string;
  customerId: string;
  customerName: string;
  branchId: string;
  opportunityType: CustomerOpportunityType;
  relevantProductSku: string;
  relevantProductName: string;
  evidence: string[];
  recommendedNextAction: string;
  evidenceQuality: EvidenceStrength;
  missingInformation: string[];
  priority: Exclude<IntelligencePriority, 'none'>;
  advisoryOnly: true;
}

export interface CustomerIntelligenceSource {
  provenance: DataProvenance;
  branches: Branch[];
  customers: Customer[];
  salesOrders: SalesOrder[];
  products: Product[];
  assets: Asset[];
  serviceRecords: ServiceRecord[];
}

interface NormalizedOrderLine {
  customerId: string;
  orderNumber: string;
  orderDate: string | null;
  productId: string;
  sku: string;
  productName: string;
  category?: ProductCategory;
  productType?: ProductType;
  quantity: number;
  observedRevenue?: number;
}

interface AggregatedCustomerOrders {
  history: CustomerPurchase[];
  purchaseDates: string[];
  purchaseCount: number;
  totalObservedRevenue: number | null;
  revenueComplete: boolean;
  productInterests: CustomerProductInterest[];
  lineItems: NormalizedOrderLine[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

function normalizeIsoDay(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const day = value.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day ? day : null;
}

function daysBetween(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00.000Z`) - Date.parse(`${start}T00:00:00.000Z`)) / DAY_MS);
}

function mean(values: number[]): number | null {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function round(value: number, precision = 1): number {
  const factor = 10 ** precision;
  return Math.round(value * factor) / factor;
}

function orderReference(order: SalesOrder): string {
  return order.orderNumber.trim() || order.id.trim();
}

function normalizeOrderLines(
  dataset: CustomerIntelligenceSource,
  referenceDate: string,
  warnings: Set<string>,
): NormalizedOrderLine[] {
  const customerIds = new Set(dataset.customers.map((customer) => customer.id));
  const productsById = new Map(dataset.products.map((product) => [product.id, product]));
  const productsBySku = new Map(dataset.products.map((product) => [product.sku.toLowerCase(), product]));
  const seenIds = new Set<string>();
  const seenFingerprints = new Set<string>();
  const lines: NormalizedOrderLine[] = [];

  for (const order of dataset.salesOrders) {
    if (!customerIds.has(order.customerId)) {
      warnings.add('Sales history includes records without a customer in the authorized dataset; those rows were omitted.');
      continue;
    }

    const id = order.id.trim();
    const date = normalizeIsoDay(order.orderDate);
    if (id && seenIds.has(id)) {
      warnings.add('Duplicate sales-order IDs were omitted from customer history.');
      continue;
    }
    if (id) seenIds.add(id);

    if (date && date > referenceDate) {
      warnings.add('Future-dated sales rows were omitted from realized purchase history.');
      continue;
    }
    if (!date) {
      warnings.add('Undated or invalidly dated sales rows are included in revenue only and omitted from cadence calculations.');
    }

    const product =
      productsById.get(order.productId) || productsBySku.get(order.sku.trim().toLowerCase());
    const sku = product?.sku || order.sku.trim();
    const productId = product?.id || order.productId.trim() || sku;
    const quantity = Number.isFinite(order.quantity) && order.quantity > 0 ? order.quantity : 0;
    const amount =
      Number.isFinite(order.totalAmount) && order.totalAmount >= 0 ? order.totalAmount : undefined;
    const fingerprint = [
      order.customerId,
      orderReference(order),
      date || 'undated',
      productId,
      sku,
      quantity,
      amount ?? 'unknown',
    ].join('|');
    if (seenFingerprints.has(fingerprint)) {
      warnings.add('Duplicate sales-order lines were omitted from customer history.');
      continue;
    }
    seenFingerprints.add(fingerprint);

    lines.push({
      customerId: order.customerId,
      orderNumber: orderReference(order),
      orderDate: date,
      productId,
      sku,
      productName: product?.name || sku || 'Unmapped product',
      category: product?.category,
      productType: product
        ? normalizeCatalogProduct(product).productType
        : undefined,
      quantity,
      ...(amount !== undefined ? { observedRevenue: amount } : {}),
    });
  }

  return lines;
}

function aggregateCustomerOrders(lines: NormalizedOrderLine[]): AggregatedCustomerOrders {
  const orderGroups = new Map<string, NormalizedOrderLine[]>();
  const purchaseRefs = new Set<string>();
  const productGroups = new Map<string, NormalizedOrderLine[]>();
  let revenueComplete = true;
  let totalObservedRevenue = 0;

  for (const line of lines) {
    const ref = `${line.orderNumber}|${line.orderDate || 'undated'}`;
    const group = orderGroups.get(ref) ?? [];
    group.push(line);
    orderGroups.set(ref, group);
    purchaseRefs.add(line.orderNumber);

    const productKey = line.productId || line.sku;
    const productGroup = productGroups.get(productKey) ?? [];
    productGroup.push(line);
    productGroups.set(productKey, productGroup);

    if (line.observedRevenue === undefined) {
      revenueComplete = false;
    } else {
      totalObservedRevenue += line.observedRevenue;
    }
  }

  const history: CustomerPurchase[] = Array.from(orderGroups.values())
    .map((orderLines) => {
      const observedRevenue =
        orderLines.every((line) => line.observedRevenue !== undefined)
          ? orderLines.reduce((sum, line) => sum + (line.observedRevenue ?? 0), 0)
          : undefined;
      return {
        orderNumber: orderLines[0].orderNumber,
        orderDate: orderLines[0].orderDate,
        items: orderLines.map((line) => ({
          productId: line.productId,
          sku: line.sku,
          productName: line.productName,
          ...(line.category ? { category: line.category } : {}),
          ...(line.productType ? { productType: line.productType } : {}),
          quantity: line.quantity,
          ...(line.observedRevenue !== undefined ? { observedRevenue: line.observedRevenue } : {}),
        })),
        ...(observedRevenue !== undefined ? { observedRevenue } : {}),
      };
    })
    .sort((a, b) => (a.orderDate || '').localeCompare(b.orderDate || '') || a.orderNumber.localeCompare(b.orderNumber));

  const productInterests = Array.from(productGroups.entries())
    .map(([productId, productLines]) => {
      const dates = productLines.map((line) => line.orderDate).filter((date): date is string => Boolean(date));
      const orders = new Set(productLines.map((line) => line.orderNumber));
      return {
        productId,
        sku: productLines[0].sku,
        name: productLines[0].productName,
        category: productLines[0].category,
        quantityPurchased: productLines.reduce((sum, line) => sum + line.quantity, 0),
        orderCount: orders.size,
        firstPurchasedOn: dates.length ? dates.sort()[0] : null,
        lastPurchasedOn: dates.length ? dates.sort()[dates.length - 1] : null,
      };
    })
    .filter((interest): interest is CustomerProductInterest => Boolean(interest.category))
    .sort((a, b) => b.quantityPurchased - a.quantityPurchased || a.sku.localeCompare(b.sku));

  const purchaseDates = Array.from(
    new Set(lines.map((line) => line.orderDate).filter((date): date is string => Boolean(date))),
  ).sort();

  return {
    history,
    purchaseDates,
    purchaseCount: purchaseRefs.size,
    totalObservedRevenue: lines.length === 0 ? 0 : revenueComplete ? round(totalObservedRevenue, 2) : null,
    revenueComplete,
    productInterests,
    lineItems: lines,
  };
}

function analyzeActivity(
  purchaseDates: string[],
  referenceDate: string,
): {
  intervals: number[];
  averageInterval: number | null;
  recencyDays: number | null;
  activityChange: Customer360Profile['activityChange'];
  activityExplanation: string;
  retentionClassification: RetentionClassification;
  retentionExplanation: string;
} {
  const intervals = purchaseDates.slice(1).map((date, index) => daysBetween(purchaseDates[index], date));
  const averageInterval = mean(intervals);
  const lastPurchaseDate = purchaseDates[purchaseDates.length - 1] ?? null;
  const recencyDays = lastPurchaseDate ? daysBetween(lastPurchaseDate, referenceDate) : null;

  if (intervals.length < 2 || averageInterval === null || recencyDays === null) {
    const description =
      purchaseDates.length === 0
        ? 'No dated sales-order history is available.'
        : `Only ${purchaseDates.length} distinct purchase date(s) are recorded; at least three dates are needed to compare purchasing cadence.`;
    return {
      intervals,
      averageInterval: averageInterval === null ? null : round(averageInterval),
      recencyDays,
      activityChange: 'insufficient-history',
      activityExplanation: description,
      retentionClassification: 'insufficient-history',
      retentionExplanation: `${description} No churn or decline conclusion is made.`,
    };
  }

  const priorAverage = mean(intervals.slice(0, -1));
  const mostRecentInterval = intervals[intervals.length - 1];
  let activityChange: Customer360Profile['activityChange'] = 'stable';
  if (priorAverage !== null && mostRecentInterval > priorAverage * 1.25) {
    activityChange = 'declining';
  } else if (priorAverage !== null && mostRecentInterval < priorAverage * 0.75) {
    activityChange = 'increasing';
  }
  const activityExplanation =
    priorAverage === null
      ? 'Not enough prior intervals to compare purchasing pace.'
      : `Most recent purchase gap was ${mostRecentInterval} days; prior average gap was ${round(priorAverage)} days.`;

  const inactiveThreshold = Math.max(90, averageInterval * 2.5);
  let retentionClassification: RetentionClassification;
  if (recencyDays >= inactiveThreshold) {
    retentionClassification = 'inactive';
  } else if (recencyDays >= averageInterval * 1.5 || activityChange === 'declining') {
    retentionClassification = 'declining';
  } else if (recencyDays >= averageInterval * 1.25) {
    retentionClassification = 'monitor';
  } else {
    retentionClassification = 'healthy';
  }

  const retentionExplanation =
    retentionClassification === 'inactive'
      ? `Inactive purchasing signal — last purchase was ${recencyDays} days ago versus a ${round(averageInterval)}-day historical average; this is not a churn determination.`
      : retentionClassification === 'declining'
        ? `Declining activity — last purchase was ${recencyDays} days ago versus a ${round(averageInterval)}-day historical average${activityChange === 'declining' ? `; the latest gap (${mostRecentInterval} days) also exceeds the earlier pace` : ''}.`
        : retentionClassification === 'monitor'
          ? `Monitor — last purchase was ${recencyDays} days ago versus a ${round(averageInterval)}-day historical average.`
          : `Healthy purchasing activity — last purchase was ${recencyDays} days ago versus a ${round(averageInterval)}-day historical average.`;

  return {
    intervals,
    averageInterval: round(averageInterval),
    recencyDays,
    activityChange,
    activityExplanation,
    retentionClassification,
    retentionExplanation,
  };
}

function relationshipClassification(
  purchaseCount: number,
  recencyDays: number | null,
  retention: RetentionClassification,
): RelationshipClassification {
  if (purchaseCount === 0 || recencyDays === null) return 'insufficient-history';
  if (retention === 'inactive') return 'inactive';
  if (purchaseCount >= 2) return 'repeat';
  if (recencyDays <= 60) return 'new';
  return 'single-purchase';
}

function followUpPriority(retention: RetentionClassification): IntelligencePriority {
  if (retention === 'inactive' || retention === 'declining') return 'high';
  if (retention === 'monitor') return 'medium';
  if (retention === 'healthy') return 'low';
  return 'none';
}

function numericSpecificationImprovements(
  existing: Product | FilteredProduct,
  candidate: Product | FilteredProduct,
): Array<{ name: string; from: number; to: number }> {
  const improvements: Array<{ name: string; from: number; to: number }> = [];
  const directFields: Array<[string, number | undefined, number | undefined]> = [
    ['yield pages', existing.yieldPages, candidate.yieldPages],
    ['monthly duty cycle', existing.monthlyDutyCycle, candidate.monthlyDutyCycle],
  ];
  for (const [name, from, to] of directFields) {
    if (typeof from === 'number' && typeof to === 'number' && to > from) {
      improvements.push({ name, from, to });
    }
  }

  const currentAttributes = existing.specifications?.customAttributes ?? {};
  const candidateAttributes = candidate.specifications?.customAttributes ?? {};
  for (const [name, from] of Object.entries(currentAttributes)) {
    const to = candidateAttributes[name];
    if (
      typeof from === 'number' &&
      typeof to === 'number' &&
      to > from &&
      /capacity|memory|storage|throughput|speed|yield|duty|ports|cores/i.test(name)
    ) {
      improvements.push({ name, from, to });
    }
  }
  return improvements;
}

function hasDirectCompatibility(source: Product, candidate: Product): boolean {
  return findRelatedProducts(source, [source, candidate], 10).some(
    (related) => related.id === candidate.id,
  );
}

function createReplenishmentRecommendations(
  dataset: CustomerIntelligenceSource,
  profiles: Customer360Profile[],
  linesByCustomer: Map<string, NormalizedOrderLine[]>,
  referenceDate: string,
): ReplenishmentRecommendation[] {
  const productById = new Map(dataset.products.map((product) => [product.id, product]));
  const productBySku = new Map(dataset.products.map((product) => [product.sku.toLowerCase(), product]));
  const recommendations: ReplenishmentRecommendation[] = [];

  for (const profile of profiles) {
    const lines = linesByCustomer.get(profile.id) ?? [];
    const profileAssets = dataset.assets.filter((asset) => asset.customerId === profile.id);
    const productGroups = new Map<string, NormalizedOrderLine[]>();
    for (const line of lines) {
      const group = productGroups.get(line.productId) ?? [];
      group.push(line);
      productGroups.set(line.productId, group);
    }

    for (const [productId, productLines] of productGroups) {
      const product =
        productById.get(productId) || productBySku.get(productLines[0].sku.toLowerCase());
      if (!product || normalizeCatalogProduct(product).lifecycleStatus !== 'Active') continue;
      const normalizedType = normalizeCatalogProduct(product).productType;
      if (normalizedType !== 'Consumable' && normalizedType !== 'Accessory') continue;

      const dates = Array.from(
        new Set(productLines.map((line) => line.orderDate).filter((date): date is string => Boolean(date))),
      ).sort();
      const intervals = dates.slice(1).map((date, index) => daysBetween(dates[index], date));
      const averageInterval = mean(intervals);
      if (dates.length < 2 || averageInterval === null) continue;

      const assetCompatibility = profileAssets.some((asset) =>
        asset.compatibleConsumableSkus?.includes(product.sku),
      );
      const relatedPurchase = profile.productInterests.find((interest) => {
        const source = productById.get(interest.productId);
        return source && source.id !== product.id && hasDirectCompatibility(source, product);
      });
      const catalogCompatibility = Boolean(relatedPurchase);
      const hasAssetCompatibilityData = profileAssets.some(
        (asset) => (asset.compatibleConsumableSkus?.length ?? 0) > 0,
      );
      if (
        normalizedType === 'Consumable' &&
        hasAssetCompatibilityData &&
        !assetCompatibility &&
        !catalogCompatibility
      ) {
        continue;
      }

      const lastPurchaseDate = dates[dates.length - 1];
      const daysSincePurchase = daysBetween(lastPurchaseDate, referenceDate);
      if (daysSincePurchase < averageInterval * 0.75) continue;

      const expectedNextMs =
        Date.parse(`${lastPurchaseDate}T00:00:00.000Z`) + averageInterval * DAY_MS;
      const expectedNextPurchaseDate = new Date(expectedNextMs).toISOString().slice(0, 10);
      const daysUntilExpected = daysBetween(referenceDate, expectedNextPurchaseDate);
      const distinctOrders = new Set(productLines.map((line) => line.orderNumber)).size;
      const evidenceStrength: EvidenceStrength = distinctOrders >= 3 ? 'strong' : 'moderate';
      const compatibilityEvidence = assetCompatibility
        ? 'Installed-asset records explicitly list this SKU as compatible.'
        : catalogCompatibility
          ? `Catalog compatibility links it to previously purchased ${relatedPurchase?.sku}.`
          : 'Repeat purchases of the same SKU are observed; no explicit compatibility link was available.';
      const duePhrase =
        daysSincePurchase >= averageInterval
          ? `The ${round(averageInterval)}-day historical interval has elapsed.`
          : `The next historical interval is approaching (${Math.ceil(averageInterval - daysSincePurchase)} days remaining).`;

      recommendations.push({
        id: `${profile.id}:${product.sku}:replenishment`,
        customerId: profile.id,
        customerName: profile.name,
        branchId: profile.branchId,
        productId: product.id,
        productSku: product.sku,
        productName: product.name,
        category: product.category,
        lastPurchaseDate,
        historicalIntervalDays: round(averageInterval),
        expectedNextPurchaseDate,
        daysUntilExpected,
        purchaseCount: distinctOrders,
        compatibilityEvidence,
        evidence: `Purchased on ${dates.join(', ')} (${distinctOrders} distinct order(s)); ${duePhrase}`,
        evidenceStrength,
        priority:
          daysUntilExpected <= 0
            ? 'high'
            : daysUntilExpected <= 14
              ? 'medium'
              : 'low',
      });
    }
  }

  const priorityRank: Record<ReplenishmentRecommendation['priority'], number> = {
    high: 0,
    medium: 1,
    low: 2,
  };
  return recommendations.sort(
    (a, b) => priorityRank[a.priority] - priorityRank[b.priority] || a.daysUntilExpected - b.daysUntilExpected,
  );
}

function createCustomerOpportunities(
  dataset: CustomerIntelligenceSource,
  profiles: Customer360Profile[],
  referenceDate: string,
): CustomerOpportunity[] {
  const catalog = dataset.products;
  const productsById = new Map(catalog.map((product) => [product.id, product]));
  const opportunities = new Map<string, CustomerOpportunity>();

  const addOpportunity = (opportunity: CustomerOpportunity) => {
    const key = `${opportunity.customerId}|${opportunity.type}|${opportunity.suggestedProductId}`;
    if (!opportunities.has(key)) opportunities.set(key, opportunity);
  };

  for (const profile of profiles) {
    const purchasedIds = new Set(profile.productInterests.map((interest) => interest.productId));
    const purchasedSkus = new Set(profile.productInterests.map((interest) => interest.sku.toLowerCase()));
    for (const interest of profile.productInterests) {
      const source = productsById.get(interest.productId);
      if (!source) continue;
      const sourceLifecycle = normalizeCatalogProduct(source).lifecycleStatus;
      const sourceDate = interest.lastPurchasedOn
        ? `Last observed purchase: ${interest.lastPurchasedOn}.`
        : 'Purchase date is unavailable.';

      for (const candidate of findRelatedProducts(source, catalog, 12)) {
        if (
          purchasedIds.has(candidate.id) ||
          purchasedSkus.has(candidate.sku.toLowerCase()) ||
          normalizeCatalogProduct(candidate).lifecycleStatus !== 'Active'
        ) {
          continue;
        }
        const type: CustomerOpportunityType = profile.productCategories.includes(candidate.category)
          ? 'cross-sell'
          : 'category-expansion';
        addOpportunity({
          id: `${profile.id}:${type}:${candidate.id}`,
          customerId: profile.id,
          customerName: profile.name,
          branchId: profile.branchId,
          type,
          sourceProductSku: source.sku,
          suggestedProductId: candidate.id,
          suggestedProductSku: candidate.sku,
          suggestedProductName: candidate.name,
          suggestedCategory: candidate.category,
          evidence: [
            `${source.sku} was purchased ${interest.orderCount} time(s).`,
            `The catalog explicitly relates ${source.sku} to ${candidate.sku}.`,
            `The customer has no observed purchase of ${candidate.sku}.`,
          ],
          rationale: `Advisory only: the catalog relationship supports reviewing ${candidate.name} as a complementary option; it is not evidence of a confirmed customer requirement.`,
          evidenceStrength: 'strong',
          priority: 'medium',
        });
      }

      for (const candidate of findAlternativeProducts(source, catalog, [], undefined, 8)) {
        if (
          candidate.category !== source.category ||
          purchasedIds.has(candidate.id) ||
          normalizeCatalogProduct(candidate).lifecycleStatus !== 'Active'
        ) {
          continue;
        }
        const improvements = numericSpecificationImprovements(source, candidate);
        if (!improvements.length) continue;
        const evidence = improvements.map(
          (item) => `${item.name}: ${item.from} → ${item.to}.`,
        );
        addOpportunity({
          id: `${profile.id}:up-sell:${candidate.id}`,
          customerId: profile.id,
          customerName: profile.name,
          branchId: profile.branchId,
          type: 'up-sell',
          sourceProductSku: source.sku,
          suggestedProductId: candidate.id,
          suggestedProductSku: candidate.sku,
          suggestedProductName: candidate.name,
          suggestedCategory: candidate.category,
          evidence: [`${source.sku} was purchased ${interest.orderCount} time(s).`, ...evidence],
          rationale: `Advisory only: the catalog contains a higher structured ${improvements[0].name} specification. Confirm fit, availability, and customer need before proposing an upgrade.`,
          evidenceStrength: 'strong',
          priority: 'low',
        });
      }

      if (sourceLifecycle === 'Active') continue;
      for (const candidate of findAlternativeProducts(source, catalog, [], undefined, 8)) {
        if (
          candidate.category !== source.category ||
          purchasedIds.has(candidate.id) ||
          normalizeCatalogProduct(candidate).lifecycleStatus !== 'Active'
        ) {
          continue;
        }
        addOpportunity({
          id: `${profile.id}:replacement:${candidate.id}`,
          customerId: profile.id,
          customerName: profile.name,
          branchId: profile.branchId,
          type: 'replacement',
          sourceProductSku: source.sku,
          suggestedProductId: candidate.id,
          suggestedProductSku: candidate.sku,
          suggestedProductName: candidate.name,
          suggestedCategory: candidate.category,
          evidence: [
            `${source.sku} is marked ${sourceLifecycle} in the catalog.`,
            sourceDate,
            `The suggested model ${candidate.sku} is marked Active.`,
          ],
          rationale: 'Advisory lifecycle review only; catalog status does not establish a customer replacement requirement.',
          evidenceStrength: 'strong',
          priority: sourceLifecycle === 'End of Support' || sourceLifecycle === 'Deprecated' ? 'high' : 'medium',
        });
      }
    }

    for (const asset of dataset.assets.filter((item) => item.customerId === profile.id)) {
      const source = productsById.get(asset.productId) || catalog.find((product) => product.sku === asset.sku);
      if (!source) continue;
      const installedOn = normalizeIsoDay(asset.installationDate);
      const ageDays = installedOn ? daysBetween(installedOn, referenceDate) : null;
      const recentServices = dataset.serviceRecords.filter((record) => {
        if (record.assetId !== asset.id && record.serialNumber !== asset.serialNumber) return false;
        const serviceDay = normalizeIsoDay(record.serviceDate);
        return serviceDay !== null && daysBetween(serviceDay, referenceDate) >= 0 &&
          daysBetween(serviceDay, referenceDate) <= 365;
      }).length;
      if ((ageDays ?? 0) < 365 * 5 && recentServices < 3) continue;

      for (const candidate of findAlternativeProducts(source, catalog, [], undefined, 8)) {
        if (
          candidate.category !== source.category ||
          purchasedIds.has(candidate.id) ||
          normalizeCatalogProduct(candidate).lifecycleStatus !== 'Active'
        ) {
          continue;
        }
        const evidence = [
          ageDays !== null && ageDays >= 365 * 5
            ? `Installed on ${installedOn}; the asset is at least five years old.`
            : `The asset has ${recentServices} recorded service events in the last 365 days.`,
          `${candidate.sku} is marked Active in the catalog.`,
        ];
        addOpportunity({
          id: `${profile.id}:replacement:${candidate.id}`,
          customerId: profile.id,
          customerName: profile.name,
          branchId: profile.branchId,
          type: 'replacement',
          sourceProductSku: source.sku,
          suggestedProductId: candidate.id,
          suggestedProductSku: candidate.sku,
          suggestedProductName: candidate.name,
          suggestedCategory: candidate.category,
          evidence,
          rationale: 'Advisory asset lifecycle review only; age or service history does not establish a confirmed refresh requirement.',
          evidenceStrength: recentServices >= 3 ? 'strong' : 'moderate',
          priority: recentServices >= 3 ? 'high' : 'medium',
        });
      }
    }
  }

  const priorityRank: Record<CustomerOpportunity['priority'], number> = {
    high: 0,
    medium: 1,
    low: 2,
  };
  return Array.from(opportunities.values()).sort(
    (a, b) => priorityRank[a.priority] - priorityRank[b.priority] ||
      a.customerName.localeCompare(b.customerName) ||
      a.suggestedProductName.localeCompare(b.suggestedProductName),
  );
}

export function buildCustomerIntelligence(
  dataset: CustomerIntelligenceSource,
  referenceDateValue = new Date().toISOString().slice(0, 10),
): CustomerIntelligenceResult {
  const referenceDate = normalizeIsoDay(referenceDateValue) ?? new Date().toISOString().slice(0, 10);
  const warnings = new Set<string>();
  const lines = normalizeOrderLines(dataset, referenceDate, warnings);
  const linesByCustomer = new Map<string, NormalizedOrderLine[]>();
  for (const line of lines) {
    const customerLines = linesByCustomer.get(line.customerId) ?? [];
    customerLines.push(line);
    linesByCustomer.set(line.customerId, customerLines);
  }

  const branchNames = new Map(dataset.branches.map((branch) => [branch.id, branch.name]));
  const aggregates = new Map<string, AggregatedCustomerOrders>();
  for (const customer of dataset.customers) {
    aggregates.set(customer.id, aggregateCustomerOrders(linesByCustomer.get(customer.id) ?? []));
  }

  const knownRevenue = Array.from(aggregates.values()).every(
    (aggregate) => aggregate.revenueComplete || aggregate.history.length === 0,
  );
  const totalObservedRevenue = knownRevenue
    ? round(Array.from(aggregates.values()).reduce((sum, aggregate) => sum + (aggregate.totalObservedRevenue ?? 0), 0), 2)
    : null;

  const profiles: Customer360Profile[] = dataset.customers.map((customer) => {
    const aggregate = aggregates.get(customer.id)!;
    const activity = analyzeActivity(aggregate.purchaseDates, referenceDate);
    const observedRevenue = aggregate.totalObservedRevenue;
    const revenueContributionPct =
      observedRevenue !== null && totalObservedRevenue !== null && totalObservedRevenue > 0
        ? round((observedRevenue / totalObservedRevenue) * 100)
        : null;
    const avgOrderValue =
      observedRevenue !== null && aggregate.purchaseCount > 0
        ? round(observedRevenue / aggregate.purchaseCount, 2)
        : null;
    const contact = {
      name: customer.contactName,
      email: customer.contactEmail,
      ...(customer.contactPhone ? { phone: customer.contactPhone } : {}),
      consentChannels: [
        ...(customer.consentEmail ? (['Email'] as const) : []),
        ...(customer.consentSms ? (['SMS'] as const) : []),
        ...(customer.consentWhatsapp ? (['WhatsApp'] as const) : []),
      ],
    };
    const relationship = relationshipClassification(
      aggregate.purchaseCount,
      activity.recencyDays,
      activity.retentionClassification,
    );
    return {
      id: customer.id,
      name: customer.name,
      segment: customer.segment,
      city: customer.city,
      branchId: customer.branchId,
      ...(branchNames.has(customer.branchId) ? { branchName: branchNames.get(customer.branchId)! } : {}),
      crmRetentionTier: customer.retentionTier,
      contact,
      firstPurchaseDate: aggregate.purchaseDates[0] ?? null,
      lastPurchaseDate: aggregate.purchaseDates[aggregate.purchaseDates.length - 1] ?? null,
      purchaseCount: aggregate.purchaseCount,
      totalObservedRevenue: observedRevenue,
      averageOrderValue: avgOrderValue,
      revenueContributionPct,
      purchaseFrequencyDays: activity.averageInterval,
      recencyDays: activity.recencyDays,
      relationshipClassification: relationship,
      retentionClassification: activity.retentionClassification,
      retentionExplanation: activity.retentionExplanation,
      activityChange: activity.activityChange,
      activityExplanation: activity.activityExplanation,
      followUpPriority: followUpPriority(activity.retentionClassification),
      productCategories: Array.from(new Set(aggregate.productInterests.map((interest) => interest.category))),
      productInterests: aggregate.productInterests,
      purchaseHistory: aggregate.history,
    };
  });

  const retentionDistribution: Record<RetentionClassification, number> = {
    healthy: 0,
    monitor: 0,
    declining: 0,
    inactive: 0,
    'insufficient-history': 0,
  };
  for (const profile of profiles) {
    retentionDistribution[profile.retentionClassification] += 1;
  }

  const repeatCustomerCount = profiles.filter((profile) => profile.purchaseCount >= 2).length;
  const provenance = {
    ...dataset.provenance,
    mappingWarnings: [...(dataset.provenance.mappingWarnings ?? []), ...warnings],
  };

  return {
    referenceDate,
    provenance,
    summary: {
      customerCount: profiles.length,
      customersWithOrderHistory: profiles.filter((profile) => profile.purchaseCount > 0).length,
      repeatCustomerCount,
      repeatCustomerRatePct:
        profiles.length > 0 ? round((repeatCustomerCount / profiles.length) * 100) : null,
      totalObservedRevenue,
      retentionDistribution,
      highPriorityFollowUps: profiles.filter((profile) => profile.followUpPriority === 'high').length,
    },
    profiles,
    replenishmentRecommendations: createReplenishmentRecommendations(
      dataset,
      profiles,
      linesByCustomer,
      referenceDate,
    ),
    opportunities: createCustomerOpportunities(dataset, profiles, referenceDate),
  };
}

export function buildSalesCopilotOpportunities(
  result: CustomerIntelligenceResult,
): SalesCopilotOpportunity[] {
  const replenishmentByCustomer = new Map(
    result.replenishmentRecommendations.map((recommendation) => [
      recommendation.customerId,
      recommendation,
    ]),
  );

  const combined = result.opportunities.map((opportunity) => {
    const replenishment = replenishmentByCustomer.get(opportunity.customerId);
    const missingInformation: string[] = [];
    if (!opportunity.evidence.length) missingInformation.push('Supporting purchase or lifecycle evidence.');
    if (!replenishment) missingInformation.push('A confirmed replenishment window.');
    if (opportunity.evidenceStrength === 'limited') {
      missingInformation.push('Stronger technical or purchase-history evidence.');
    }

    return {
      id: opportunity.id,
      customerId: opportunity.customerId,
      customerName: opportunity.customerName,
      branchId: opportunity.branchId,
      opportunityType: opportunity.type,
      relevantProductSku: opportunity.suggestedProductSku,
      relevantProductName: opportunity.suggestedProductName,
      evidence: opportunity.evidence,
      recommendedNextAction:
        opportunity.type === 'replacement'
          ? 'Review the lifecycle evidence and confirm a suitable replacement with the customer.'
          : opportunity.type === 'up-sell'
            ? 'Discuss the required capability and confirm specifications before recommending an upgrade.'
            : 'Validate the customer requirement and related product compatibility.',
      evidenceQuality: opportunity.evidenceStrength,
      missingInformation,
      priority: opportunity.priority,
      advisoryOnly: true as const,
    };
  });

  const replenishmentOnly = result.replenishmentRecommendations
    .filter((recommendation) =>
      !combined.some((opportunity) =>
        opportunity.customerId === recommendation.customerId &&
        opportunity.relevantProductSku === recommendation.productSku,
      ),
    )
    .map((recommendation): SalesCopilotOpportunity => ({
      id: `replenishment-${recommendation.id}`,
      customerId: recommendation.customerId,
      customerName: recommendation.customerName,
      branchId: recommendation.branchId,
      opportunityType: 'cross-sell',
      relevantProductSku: recommendation.productSku,
      relevantProductName: recommendation.productName,
      evidence: [recommendation.evidence],
      recommendedNextAction: 'Confirm the customer still uses the product and their required quantity.',
      evidenceQuality: recommendation.evidenceStrength,
      missingInformation: ['Confirmed current requirement.', 'Confirmed quantity and delivery date.'],
      priority: recommendation.priority,
      advisoryOnly: true,
    }));

  const priorityRank = { high: 0, medium: 1, low: 2, none: 3 };
  return [...combined, ...replenishmentOnly].sort(
    (left, right) =>
      priorityRank[left.priority] - priorityRank[right.priority] ||
      left.customerName.localeCompare(right.customerName),
  );
}

export function filterCustomerIntelligenceForPermissions(
  result: CustomerIntelligenceResult,
  permissions: RolePermissions,
): CustomerIntelligenceResult {
  const profiles = result.profiles.map((profile) => {
    const {
      contact,
      totalObservedRevenue,
      averageOrderValue,
      revenueContributionPct,
      purchaseHistory,
      ...nonSensitive
    } = profile;
    return {
      ...nonSensitive,
      ...(permissions.viewCustomerPii && contact ? { contact } : {}),
      ...(permissions.viewCostsAndMargins
        ? {
            totalObservedRevenue,
            averageOrderValue,
            revenueContributionPct,
            purchaseHistory: purchaseHistory.map((purchase) => ({ ...purchase })),
          }
        : {
            purchaseHistory: purchaseHistory.map(({ observedRevenue: _amount, items, ...purchase }) => ({
              ...purchase,
              items: items.map(({ observedRevenue: _itemAmount, ...item }) => item),
            })),
          }),
    };
  });

  if (permissions.viewCostsAndMargins) {
    return {
      ...result,
      profiles,
    };
  }

  const { totalObservedRevenue: _totalObservedRevenue, ...summary } = result.summary;
  return {
    ...result,
    summary,
    profiles,
  };
}
