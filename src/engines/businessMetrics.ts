import type {
  Asset,
  BestSellingProductMetric,
  BusinessMetricCategory,
  CategoryPerformanceMetric,
  CustomerContributionMetric,
  CustomerSegment,
  DataProvenance,
  EnterpriseMetricsSummary,
  FilteredCustomer,
  FilteredProduct,
  FilteredQuotation,
  FilteredSalesOrder,
  FilteredServiceRecord,
  InventoryItem,
  MetricDefinition,
  ProductLifecycleStatus,
  ReplenishmentPriorityMetric,
  RetentionTier,
  RevenueTrendPoint,
  RolePermissions,
} from '../types/enterprise';
import { analyzeInventoryItem } from './forecasting';

export interface MetricsSourceInput {
  provenance?: DataProvenance;
  products: FilteredProduct[];
  inventory: InventoryItem[];
  customers: FilteredCustomer[];
  quotations: FilteredQuotation[];
  salesOrders: FilteredSalesOrder[];
  assets: Asset[];
  serviceRecords: FilteredServiceRecord[];
}

/**
 * Canonical definitions for every KPI and intelligence indicator across AMU Sales Intelligence.
 * Kept alongside deterministic calculation code so frontend and backend stay synchronized.
 */
export const BUSINESS_METRIC_DEFINITIONS: MetricDefinition[] = [
  {
    id: 'sales_revenue',
    category: 'Sales',
    name: 'Realized Revenue',
    businessMeaning: 'Total billed or confirmed order value within the authorized branch scope.',
    sourceFields: ['salesOrders[].totalAmount'],
    calculation: 'Sum of totalAmount across all scoped salesOrders.',
    timePeriod: 'Observed order window (derived from min..max salesOrders[].orderDate).',
    missingDataBehavior: 'Returns 0 when no sales orders are present in the selected scope.',
  },
  {
    id: 'sales_order_count',
    category: 'Sales',
    name: 'Order Count',
    businessMeaning: 'Number of distinct sales orders fulfilled or confirmed in scope.',
    sourceFields: ['salesOrders[].id'],
    calculation: 'Count of salesOrders records.',
    timePeriod: 'Observed order window.',
    missingDataBehavior: 'Returns 0 when no sales orders are present.',
  },
  {
    id: 'sales_aov',
    category: 'Sales',
    name: 'Average Order Value (AOV)',
    businessMeaning: 'Mean revenue generated per sales order.',
    sourceFields: ['salesOrders[].totalAmount'],
    calculation: 'Realized Revenue / Order Count.',
    timePeriod: 'Observed order window.',
    missingDataBehavior: 'Returns null when Order Count is 0 to avoid divide-by-zero distortion.',
  },
  {
    id: 'sales_revenue_trend',
    category: 'Sales',
    name: 'Revenue Trend',
    businessMeaning: 'Chronological monthly progression of sales revenue and order volume.',
    sourceFields: ['salesOrders[].orderDate', 'salesOrders[].totalAmount'],
    calculation: 'Group valid YYYY-MM orderDate buckets and sum totalAmount chronologically without interpolation.',
    timePeriod: 'Distinct YYYY-MM periods observed in salesOrders[].orderDate.',
    missingDataBehavior: 'Marks trendStatus as insufficient-history when fewer than 2 distinct months exist; never fabricates months.',
  },
  {
    id: 'sales_customer_contribution',
    category: 'Sales',
    name: 'Customer Revenue Contribution',
    businessMeaning: 'Share of realized revenue attributable to top purchasing accounts.',
    sourceFields: ['salesOrders[].customerId', 'salesOrders[].customerName', 'salesOrders[].totalAmount'],
    calculation: 'Group revenue by customerId, rank descending, compute revenue / totalRevenue * 100.',
    timePeriod: 'Observed order window.',
    missingDataBehavior: 'Returns empty list when revenue is 0.',
  },
  {
    id: 'customers_active',
    category: 'Customers',
    name: 'Active Customers',
    businessMeaning: 'Accounts maintaining active engagement or purchasing activity within 90 days.',
    sourceFields: ['customers[].retentionTier', 'customers[].lastPurchaseDate', 'salesOrders[].orderDate'],
    calculation: 'Count of customers whose retentionTier is not Inactive and either ordered within 90 days or are High-Value/Loyal.',
    timePeriod: 'Rolling 90 days relative to latest observed activity date.',
    missingDataBehavior: 'Uses explicit retentionTier when lastPurchaseDate is omitted.',
  },
  {
    id: 'customers_new',
    category: 'Customers',
    name: 'New Customers',
    businessMeaning: 'Non-inactive accounts with a single recorded order or initial activity within the past 60 days.',
    sourceFields: ['customers[].id', 'customers[].lastPurchaseDate', 'salesOrders[].customerId'],
    calculation: 'Count of non-Inactive customers with <= 1 recorded salesOrder in window (or first activity <= 60 days).',
    timePeriod: 'Observed order window / 60-day initial window.',
    missingDataBehavior: 'Accounts with zero recorded orders are only counted if lastPurchaseDate falls within 60 days.',
  },
  {
    id: 'customers_repeat',
    category: 'Customers',
    name: 'Repeat Customers',
    businessMeaning: 'Accounts demonstrating recurring purchase behavior across multiple orders.',
    sourceFields: ['salesOrders[].customerId', 'customers[].retentionTier'],
    calculation: 'Count of scoped customers with >= 2 recorded salesOrders in the observed window.',
    timePeriod: 'Observed order window.',
    missingDataBehavior: 'Zero if order history contains at most 1 order per account.',
  },
  {
    id: 'customers_declining',
    category: 'Customers',
    name: 'Declining Purchasing Activity',
    businessMeaning: 'Accounts flagged At-Risk/Inactive or overdue beyond 1.5x their expected purchase interval.',
    sourceFields: ['customers[].retentionTier', 'customers[].lastPurchaseDate', 'customers[].purchaseFrequencyDays'],
    calculation: 'Count where retentionTier is At-Risk/Inactive OR days since lastPurchaseDate > max(purchaseFrequencyDays * 1.5, 60).',
    timePeriod: 'Evaluated at referenceDate against customer cadence.',
    missingDataBehavior: 'Falls back to retentionTier when lastPurchaseDate is absent.',
  },
  {
    id: 'customers_frequency',
    category: 'Customers',
    name: 'Average Purchase Frequency',
    businessMeaning: 'Mean expected reorder cycle length in days across active accounts.',
    sourceFields: ['customers[].purchaseFrequencyDays'],
    calculation: 'Arithmetic mean of positive purchaseFrequencyDays values across scoped customers.',
    timePeriod: 'Customer master cadence.',
    missingDataBehavior: 'Returns null if no customer has positive purchaseFrequencyDays.',
  },
  {
    id: 'inventory_stock_on_hand',
    category: 'Inventory',
    name: 'Stock on Hand & Net Available',
    businessMeaning: 'Physical stock units and unallocated units ready to fulfill new orders.',
    sourceFields: ['inventory[].availableQty', 'inventory[].committedQty'],
    calculation: 'Stock on Hand = sum(availableQty); Net Available = sum(max(0, availableQty - committedQty)).',
    timePeriod: 'Point-in-time inventory snapshot.',
    missingDataBehavior: 'Returns 0 across empty warehouse scopes.',
  },
  {
    id: 'inventory_reorder_risk',
    category: 'Inventory',
    name: 'Reorder Risk',
    businessMeaning: 'SKUs whose verified inventory position is at or below a recorded reorder point.',
    sourceFields: ['inventory[].availableQty', 'inventory[].committedQty', 'inventory[].reorderPoint', 'inventory[].safetyStock'],
    calculation: 'Count positions with a recorded reorderPoint where max(0, availableQty - committedQty) + onOrderQty <= reorderPoint.',
    timePeriod: 'Point-in-time snapshot.',
    missingDataBehavior: 'Positions without a recorded reorderPoint are not counted as reorder-risk records.',
  },
  {
    id: 'inventory_stockout_risk',
    category: 'Inventory',
    name: 'Potential Stockout Risk',
    businessMeaning: 'SKUs at or below safety stock buffers requiring urgent replenishment review.',
    sourceFields: ['inventory[].availableQty', 'inventory[].committedQty', 'inventory[].safetyStock'],
    calculation: 'Count where net available is zero or is at/below a recorded safetyStock.',
    timePeriod: 'Point-in-time snapshot.',
    missingDataBehavior: 'Missing safetyStock is not treated as zero; zero net availability remains a direct stockout indicator.',
  },
  {
    id: 'inventory_slow_moving',
    category: 'Inventory',
    name: 'Slow-Moving Inventory',
    businessMeaning: 'Stocked SKUs with over 90 days since last sale.',
    sourceFields: ['inventory[].daysSinceLastSale', 'inventory[].availableQty', 'inventory[].committedQty'],
    calculation: 'Count where daysSinceLastSale > 90 and netAvailable > 0.',
    timePeriod: 'Trailing 90+ days inactivity.',
    missingDataBehavior: 'SKUs without daysSinceLastSale are excluded from slow-moving flags.',
  },
  {
    id: 'inventory_replenishment_priority',
    category: 'Inventory',
    name: 'Replenishment Priority Queue',
    businessMeaning: 'Ranked list of branch SKUs ordered by stockout urgency and lowest days of cover.',
    sourceFields: ['inventory[].availableQty', 'inventory[].committedQty', 'inventory[].avgDailyDemand', 'inventory[].reorderPoint'],
    calculation: 'Classify using zero net availability, recorded safety/reorder thresholds, or known lead time with observed days of cover; sort by urgency then days of cover.',
    timePeriod: 'Point-in-time + avgDailyDemand velocity.',
    missingDataBehavior: 'Policy-dependent alerts are omitted when required thresholds or demand velocity are unavailable.',
  },
  {
    id: 'inventory_observed_sales_velocity',
    category: 'Inventory',
    name: 'Observed 90-Day Sales Velocity',
    businessMeaning: 'Average daily product units sold in the authorized branch over the trailing 90 days.',
    sourceFields: ['salesOrders[].branchId', 'salesOrders[].productId', 'salesOrders[].quantity', 'salesOrders[].orderDate'],
    calculation: 'Sum valid branch-scoped product units dated within 90 days / 90.',
    timePeriod: 'Trailing 90 days from the server reference date.',
    missingDataBehavior: 'Returns unavailable unless valid branch history spans at least 90 days and is not marked partial; never substitutes inventory baseline demand.',
  },
  {
    id: 'inventory_days_of_cover',
    category: 'Inventory',
    name: 'Observed Days of Stock Cover',
    businessMeaning: 'Estimated days current uncommitted stock could support at observed recent sales velocity.',
    sourceFields: ['inventory[].availableQty', 'inventory[].committedQty', 'salesOrders[].quantity', 'salesOrders[].orderDate'],
    calculation: 'max(0, availableQty - committedQty) / observed 90-day daily sales velocity.',
    timePeriod: 'Point-in-time stock and trailing 90-day sales.',
    missingDataBehavior: 'Returns unavailable for incomplete coverage or zero observed sales; does not infer a supplier lead time.',
  },
  {
    id: 'inventory_high_stock_cover',
    category: 'Inventory',
    name: 'Potential Excess / High Stock Cover',
    businessMeaning: 'Positions with an overrun of the recorded warehouse maximum or unusually long cover at recent sales velocity.',
    sourceFields: ['inventory[].availableQty', 'inventory[].maxStockLevel', 'inventory[].committedQty', 'salesOrders[].quantity', 'salesOrders[].orderDate'],
    calculation: 'Flag when availableQty exceeds the recorded maximum, or observed net-stock cover is at least 180 days.',
    timePeriod: 'Current stock policy and trailing 90-day sales velocity.',
    missingDataBehavior: 'No excess-stock conclusion or financial exposure is calculated without a recorded maximum or reliable positive sales velocity.',
  },
  {
    id: 'products_demand_forecast',
    category: 'Products',
    name: 'Advisory Demand Forecast',
    businessMeaning: 'A simple product or category demand estimate from observed monthly sales, for the selected planning horizon.',
    sourceFields: ['salesOrders[].productId', 'salesOrders[].sku', 'salesOrders[].quantity', 'salesOrders[].orderDate'],
    calculation: 'Mean units across the latest 3 complete contiguous observed months × selected horizon days / 30.',
    timePeriod: 'Selected 7 / 30 / 60 / 90 / 180-day horizon; at least 6 contiguous monthly observations.',
    missingDataBehavior: 'Withheld for fewer than 6 months, missing periods in partial data, invalid historical rows, or source datasets marked partial; accompanied by rolling holdout error.',
  },
  {
    id: 'products_demand_trend',
    category: 'Products',
    name: 'Observed Demand Direction',
    businessMeaning: 'A directional comparison of recent product or category unit sales.',
    sourceFields: ['salesOrders[].productId', 'salesOrders[].quantity', 'salesOrders[].orderDate'],
    calculation: 'Compare the latest 3-month average to the preceding 3-month average; increasing / declining thresholds are ±10%.',
    timePeriod: 'Latest 6 contiguous complete monthly observations.',
    missingDataBehavior: 'Returns insufficient history unless all six months are available; not a seasonality or causal claim.',
  },
  {
    id: 'products_seasonality_signal',
    category: 'Products',
    name: 'Possible Recurring Seasonality',
    businessMeaning: 'A cautious signal that monthly sales patterns recur across multiple annual cycles.',
    sourceFields: ['salesOrders[].productId', 'salesOrders[].quantity', 'salesOrders[].orderDate'],
    calculation: 'Requires 36 contiguous months, at least 25% variation among month-of-year averages, and correlation ≥ 0.5 between each pair of annual cycles.',
    timePeriod: 'Three complete annual cycles.',
    missingDataBehavior: 'Seasonality is not assessed with fewer than 36 complete months; detected signal does not adjust the baseline forecast.',
  },
  {
    id: 'products_best_selling',
    category: 'Products',
    name: 'Best-Selling Products',
    businessMeaning: 'Top catalog SKUs ranked by realized sales revenue and unit volume.',
    sourceFields: ['salesOrders[].productId', 'salesOrders[].sku', 'salesOrders[].quantity', 'salesOrders[].totalAmount'],
    calculation: 'Aggregate unitsSold, revenue, and orderCount per productId/SKU, ordered by revenue descending.',
    timePeriod: 'Observed order window.',
    missingDataBehavior: 'Empty list when no salesOrders exist.',
  },
  {
    id: 'products_category_performance',
    category: 'Products',
    name: 'Product Category Performance',
    businessMeaning: 'Catalog depth, stock holding, units sold, and revenue grouped by product category.',
    sourceFields: ['products[].category', 'salesOrders[].totalAmount', 'inventory[].availableQty'],
    calculation: 'Join catalog products, inventory, and salesOrders by productId/SKU grouped under ProductCategory.',
    timePeriod: 'Catalog + observed order window + current stock.',
    missingDataBehavior: 'Categories without sales display 0 revenue while preserving catalog and stock counts.',
  },
  {
    id: 'products_lifecycle_and_relations',
    category: 'Products',
    name: 'Lifecycle & Alternative Coverage',
    businessMeaning: 'Catalog lifecycle distribution and availability of deterministic specifications/alternatives.',
    sourceFields: ['products[].lifecycleStatus', 'products[].specifications', 'products[].compatibleSkus'],
    calculation: 'Count products per lifecycleStatus plus counts with structured specifications and related/compatible SKUs.',
    timePeriod: 'Current catalog snapshot.',
    missingDataBehavior: 'Products missing lifecycleStatus default to Unknown rather than Active.',
  },
];

function parseIsoDayMs(value?: string): number | null {
  if (!value) return null;
  const normalized = value.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return null;
  const ms = Date.parse(`${normalized}T00:00:00Z`);
  return Number.isNaN(ms) ? null : ms;
}

function resolveReferenceDate(dataset: MetricsSourceInput, explicitReferenceDate?: string): string {
  const explicitMs = parseIsoDayMs(explicitReferenceDate);
  if (explicitMs !== null) {
    return explicitReferenceDate!.trim().slice(0, 10);
  }

  let latestMs: number | null = null;
  for (const order of dataset.salesOrders) {
    const ms = parseIsoDayMs(order.orderDate);
    if (ms !== null && (latestMs === null || ms > latestMs)) latestMs = ms;
  }
  for (const cust of dataset.customers) {
    const ms = parseIsoDayMs(cust.lastPurchaseDate);
    if (ms !== null && (latestMs === null || ms > latestMs)) latestMs = ms;
  }

  if (latestMs !== null) {
    return new Date(latestMs).toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

function daysBetweenIso(earlierIso: string | undefined, laterIso: string): number | null {
  const earlyMs = parseIsoDayMs(earlierIso);
  const lateMs = parseIsoDayMs(laterIso);
  if (earlyMs === null || lateMs === null) return null;
  return Math.max(0, Math.round((lateMs - earlyMs) / (1000 * 60 * 60 * 24)));
}

function computeSalesSummary(
  salesOrders: FilteredSalesOrder[],
  quotations: FilteredQuotation[],
  missingDataWarnings: string[],
  permissions: RolePermissions,
): EnterpriseMetricsSummary['sales'] {
  const revenue = Math.round(salesOrders.reduce((acc, o) => acc + (Number(o.totalAmount) || 0), 0));
  const orderCount = salesOrders.length;
  const averageOrderValue = orderCount > 0 ? Math.round(revenue / orderCount) : null;

  const monthlyMap = new Map<string, { revenue: number; orderCount: number }>();
  const validDates: string[] = [];
  let undatedOrders = 0;

  for (const order of salesOrders) {
    const dateStr = typeof order.orderDate === 'string' ? order.orderDate.trim() : '';
    if (/^\d{4}-\d{2}-\d{2}/.test(dateStr)) {
      const day = dateStr.slice(0, 10);
      validDates.push(day);
      const monthKey = day.slice(0, 7);
      const prev = monthlyMap.get(monthKey) ?? { revenue: 0, orderCount: 0 };
      monthlyMap.set(monthKey, {
        revenue: prev.revenue + (Number(order.totalAmount) || 0),
        orderCount: prev.orderCount + 1,
      });
    } else {
      undatedOrders += 1;
    }
  }

  if (undatedOrders > 0) {
    missingDataWarnings.push(`${undatedOrders} sales order(s) lack valid ISO orderDate and were omitted from chronological trend buckets.`);
  }

  validDates.sort();
  const revenueTrend: RevenueTrendPoint[] = Array.from(monthlyMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([period, stats]) => ({
      period,
      revenue: Math.round(stats.revenue),
      orderCount: stats.orderCount,
    }));

  const monthsCovered = revenueTrend.length;
  const trendStatus = monthsCovered >= 2 ? 'sufficient' : 'insufficient-history';
  if (orderCount > 0 && trendStatus === 'insufficient-history') {
    missingDataWarnings.push('Fewer than 2 distinct months of sales history exist in scope; trend history is limited.');
  }

  const custRevMap = new Map<string, { customerName: string; revenue: number; orderCount: number }>();
  for (const order of salesOrders) {
    const prev = custRevMap.get(order.customerId) ?? {
      customerName: order.customerName,
      revenue: 0,
      orderCount: 0,
    };
    custRevMap.set(order.customerId, {
      customerName: order.customerName || prev.customerName,
      revenue: prev.revenue + (Number(order.totalAmount) || 0),
      orderCount: prev.orderCount + 1,
    });
  }

  const customerContribution: CustomerContributionMetric[] = permissions.viewCostsAndMargins
    ? Array.from(custRevMap.entries())
        .map(([customerId, info]) => ({
          customerId,
          customerName: info.customerName,
          revenue: Math.round(info.revenue),
          orderCount: info.orderCount,
          sharePct: revenue > 0 ? Number(((info.revenue / revenue) * 100).toFixed(1)) : 0,
        }))
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 10)
    : [];

  const openQuotes = quotations.filter((q) =>
    ['Draft', 'Pending Approval', 'Approved', 'Sent'].includes(q.status),
  );
  const openQuotationsValue = permissions.viewCostsAndMargins
    ? Math.round(openQuotes.reduce((acc, q) => acc + (Number(q.totalAmount) || 0), 0))
    : 0;
  const convertedCount = quotations.filter((q) =>
    ['Accepted', 'Converted'].includes(q.status),
  ).length;
  const quotationConversionPct =
    quotations.length > 0 ? Number(((convertedCount / quotations.length) * 100).toFixed(1)) : null;

  return {
    revenue,
    orderCount,
    averageOrderValue,
    revenueTrend,
    trendStatus,
    periodRange: {
      start: validDates[0] ?? null,
      end: validDates[validDates.length - 1] ?? null,
      monthsCovered,
    },
    customerContribution,
    openQuotationsValue,
    openQuotationsCount: openQuotes.length,
    quotationConversionPct,
  };
}

function computeCustomersSummary(
  customers: FilteredCustomer[],
  salesOrders: FilteredSalesOrder[],
  referenceDate: string,
  missingDataWarnings: string[],
  permissions: RolePermissions,
): EnterpriseMetricsSummary['customers'] {
  const ordersByCustomer = new Map<string, number>();
  for (const order of salesOrders) {
    ordersByCustomer.set(order.customerId, (ordersByCustomer.get(order.customerId) ?? 0) + 1);
  }

  let activeCustomers = 0;
  let newCustomers = 0;
  let repeatCustomers = 0;
  let decliningCustomers = 0;
  let freqSum = 0;
  let freqCount = 0;
  let missingLastPurchase = 0;

  const retentionMap = new Map<RetentionTier, { count: number; totalLtv: number }>();
  const segmentMap = new Map<CustomerSegment, { count: number; totalLtv: number }>();

  for (const cust of customers) {
    const orderCount = ordersByCustomer.get(cust.id) ?? 0;
    const daysSincePurchase = daysBetweenIso(cust.lastPurchaseDate, referenceDate);
    if (daysSincePurchase === null) {
      missingLastPurchase += 1;
    }

    const isInactiveTier = cust.retentionTier === 'Inactive';
    const isAtRiskOrInactive = cust.retentionTier === 'At-Risk' || cust.retentionTier === 'Inactive';
    const isRecentOrder = daysSincePurchase !== null && daysSincePurchase <= 90;

    if (!isInactiveTier && (isRecentOrder || cust.retentionTier === 'High-Value' || cust.retentionTier === 'Loyal')) {
      activeCustomers += 1;
    }

    if (orderCount >= 2) {
      repeatCustomers += 1;
    } else if (
      !isInactiveTier &&
      (orderCount === 1 || (daysSincePurchase !== null && daysSincePurchase <= 60))
    ) {
      newCustomers += 1;
    }

    const expectedWindow = Math.max((cust.purchaseFrequencyDays || 30) * 1.5, 60);
    const isOverdue = daysSincePurchase !== null && daysSincePurchase > expectedWindow;
    if (isAtRiskOrInactive || isOverdue) {
      decliningCustomers += 1;
    }

    if (typeof cust.purchaseFrequencyDays === 'number' && cust.purchaseFrequencyDays > 0) {
      freqSum += cust.purchaseFrequencyDays;
      freqCount += 1;
    }

    const prevRet = retentionMap.get(cust.retentionTier) ?? { count: 0, totalLtv: 0 };
    retentionMap.set(cust.retentionTier, {
      count: prevRet.count + 1,
      totalLtv: prevRet.totalLtv + (Number(cust.lifetimeValue) || 0),
    });

    const prevSeg = segmentMap.get(cust.segment) ?? { count: 0, totalLtv: 0 };
    segmentMap.set(cust.segment, {
      count: prevSeg.count + 1,
      totalLtv: prevSeg.totalLtv + (Number(cust.lifetimeValue) || 0),
    });
  }

  if (missingLastPurchase > 0) {
    missingDataWarnings.push(`${missingLastPurchase} customer(s) lack lastPurchaseDate; retention tier alone governs inactivity checks for those accounts.`);
  }

  const orderedTiers: RetentionTier[] = ['High-Value', 'Loyal', 'At-Risk', 'Inactive'];
  const retentionDistribution = orderedTiers.map((tier) => {
    const val = retentionMap.get(tier) ?? { count: 0, totalLtv: 0 };
    return {
      tier,
      count: val.count,
      ...(permissions.viewCostsAndMargins ? { totalLtv: Math.round(val.totalLtv) } : {}),
    };
  });

  const segmentDistribution = Array.from(segmentMap.entries())
    .map(([segment, val]) => ({
      segment,
      count: val.count,
      ...(permissions.viewCostsAndMargins ? { totalLtv: Math.round(val.totalLtv) } : {}),
    }))
    .sort((a, b) => (b.totalLtv ?? 0) - (a.totalLtv ?? 0));

  return {
    totalCustomers: customers.length,
    activeCustomers,
    newCustomers,
    repeatCustomers,
    decliningCustomers,
    averagePurchaseFrequencyDays: freqCount > 0 ? Math.round(freqSum / freqCount) : null,
    customersWithOrderHistory: Array.from(ordersByCustomer.keys()).filter((cid) =>
      customers.some((c) => c.id === cid),
    ).length,
    retentionDistribution,
    segmentDistribution,
  };
}

function computeInventorySummary(
  inventory: InventoryItem[],
  products: FilteredProduct[],
  permissions: RolePermissions,
): EnterpriseMetricsSummary['inventory'] {
  const productMap = new Map<string, FilteredProduct>();
  for (const p of products) {
    productMap.set(p.id, p);
  }

  const costsRedacted = !permissions.viewCostsAndMargins;
  let totalStockOnHand = 0;
  let totalNetAvailable = 0;
  let totalCommitted = 0;
  let totalOnOrder = 0;
  let stockValuationSum = 0;
  let excessCapitalSum = 0;
  let healthyStockCount = 0;
  let insufficientDataCount = 0;
  let reorderRiskCount = 0;
  let potentialStockoutCount = 0;
  let slowMovingCount = 0;

  const priorityCandidates: ReplenishmentPriorityMetric[] = [];

  for (const item of inventory) {
    const availableQty = Number(item.availableQty) || 0;
    const committedQty = Number(item.committedQty) || 0;
    const onOrderQty = Number(item.onOrderQty) || 0;
    const netAvailable = Math.max(0, availableQty - committedQty);
    const prod = productMap.get(item.productId);
    const health = analyzeInventoryItem(item, prod);

    totalStockOnHand += availableQty;
    totalNetAvailable += netAvailable;
    totalCommitted += committedQty;
    totalOnOrder += onOrderQty;

    if (!costsRedacted && typeof prod?.costPrice === 'number') {
      stockValuationSum += availableQty * prod.costPrice;
      excessCapitalSum += health.excessStockValue ?? 0;
    }

    const hasSafetyStock = typeof item.safetyStock === 'number' && Number.isFinite(item.safetyStock);
    const hasReorderPoint = typeof item.reorderPoint === 'number' && Number.isFinite(item.reorderPoint);
    if (netAvailable <= 0 || (hasSafetyStock && netAvailable <= (item.safetyStock ?? 0))) {
      potentialStockoutCount += 1;
    } else if (hasReorderPoint && netAvailable + onOrderQty <= (item.reorderPoint ?? 0)) {
      reorderRiskCount += 1;
    } else if (
      hasSafetyStock ||
      hasReorderPoint ||
      (typeof item.avgDailyDemand === 'number' && item.avgDailyDemand > 0)
    ) {
      healthyStockCount += 1;
    } else {
      insufficientDataCount += 1;
    }

    if (typeof item.daysSinceLastSale === 'number' && item.daysSinceLastSale > 90 && netAvailable > 0) {
      slowMovingCount += 1;
    }

    const daysOfCover =
      typeof item.avgDailyDemand === 'number' && item.avgDailyDemand > 0
        ? Number((netAvailable / item.avgDailyDemand).toFixed(1))
        : null;

    let urgency: ReplenishmentPriorityMetric['urgency'] | null = null;
    if (netAvailable <= 0 || (hasSafetyStock && netAvailable <= (item.safetyStock ?? 0))) {
      urgency = 'Stockout Risk';
    } else if (hasReorderPoint && netAvailable + onOrderQty <= (item.reorderPoint ?? 0)) {
      urgency = 'Reorder Now';
    } else if (
      daysOfCover !== null &&
      typeof item.leadTimeDays === 'number' &&
      daysOfCover <= item.leadTimeDays
    ) {
      urgency = 'Watch';
    }

    if (urgency) {
      priorityCandidates.push({
        inventoryId: item.id,
        productId: item.productId,
        sku: item.sku,
        productName: prod?.name || item.sku,
        branchId: item.branchId,
        netAvailable,
        reorderPoint: hasReorderPoint ? item.reorderPoint! : null,
        safetyStock: hasSafetyStock ? item.safetyStock! : null,
        onOrderQty,
        daysOfCover,
        urgency,
      });
    }
  }

  const urgencyRank: Record<ReplenishmentPriorityMetric['urgency'], number> = {
    'Stockout Risk': 0,
    'Reorder Now': 1,
    Watch: 2,
  };

  priorityCandidates.sort((a, b) => {
    const rankDiff = urgencyRank[a.urgency] - urgencyRank[b.urgency];
    if (rankDiff !== 0) return rankDiff;
    const coverA = a.daysOfCover ?? Number.MAX_SAFE_INTEGER;
    const coverB = b.daysOfCover ?? Number.MAX_SAFE_INTEGER;
    return coverA - coverB;
  });

  return {
    totalSkusTracked: inventory.length,
    totalStockOnHand,
    totalNetAvailable,
    totalCommitted,
    totalOnOrder,
    stockValuation: costsRedacted ? null : Math.round(stockValuationSum),
    excessCapital: costsRedacted ? null : Math.round(excessCapitalSum),
    costsRedacted,
    healthyStockCount,
    insufficientDataCount,
    reorderRiskCount,
    potentialStockoutCount,
    slowMovingCount,
    replenishmentPriority: priorityCandidates.slice(0, 10),
  };
}

function computeProductsSummary(
  products: FilteredProduct[],
  salesOrders: FilteredSalesOrder[],
  inventory: InventoryItem[],
): EnterpriseMetricsSummary['products'] {
  const byProductId = new Map<string, FilteredProduct>();
  const bySku = new Map<string, FilteredProduct>();
  for (const p of products) {
    byProductId.set(p.id, p);
    bySku.set(p.sku, p);
  }

  const productSalesMap = new Map<
    string,
    { productId: string; sku: string; name: string; category: string; unitsSold: number; revenue: number; orderCount: number }
  >();

  for (const order of salesOrders) {
    const prod = byProductId.get(order.productId) || bySku.get(order.sku);
    const key = prod?.id || order.productId || order.sku;
    const prev = productSalesMap.get(key) ?? {
      productId: key,
      sku: prod?.sku || order.sku,
      name: prod?.name || order.sku,
      category: prod?.category || 'Uncategorized',
      unitsSold: 0,
      revenue: 0,
      orderCount: 0,
    };
    productSalesMap.set(key, {
      ...prev,
      unitsSold: prev.unitsSold + (Number(order.quantity) || 0),
      revenue: prev.revenue + (Number(order.totalAmount) || 0),
      orderCount: prev.orderCount + 1,
    });
  }

  const bestSellingProducts: BestSellingProductMetric[] = Array.from(productSalesMap.values())
    .map((entry) => ({
      ...entry,
      revenue: Math.round(entry.revenue),
    }))
    .sort((a, b) => b.revenue - a.revenue || b.unitsSold - a.unitsSold)
    .slice(0, 8);

  const categoryMap = new Map<
    string,
    { catalogCount: number; unitsSold: number; revenue: number; stockOnHand: number }
  >();

  const ensureCategory = (cat: string) => {
    const existing = categoryMap.get(cat);
    if (existing) return existing;
    const init = { catalogCount: 0, unitsSold: 0, revenue: 0, stockOnHand: 0 };
    categoryMap.set(cat, init);
    return init;
  };

  for (const p of products) {
    const bucket = ensureCategory(p.category);
    bucket.catalogCount += 1;
  }

  for (const order of salesOrders) {
    const prod = byProductId.get(order.productId) || bySku.get(order.sku);
    const bucket = ensureCategory(prod?.category || 'Uncategorized');
    bucket.unitsSold += Number(order.quantity) || 0;
    bucket.revenue += Number(order.totalAmount) || 0;
  }

  for (const inv of inventory) {
    const prod = byProductId.get(inv.productId) || bySku.get(inv.sku);
    const bucket = ensureCategory(prod?.category || 'Uncategorized');
    bucket.stockOnHand += Number(inv.availableQty) || 0;
  }

  const categoryPerformance: CategoryPerformanceMetric[] = Array.from(categoryMap.entries())
    .map(([category, stats]) => ({
      category,
      catalogCount: stats.catalogCount,
      unitsSold: stats.unitsSold,
      revenue: Math.round(stats.revenue),
      stockOnHand: stats.stockOnHand,
    }))
    .sort((a, b) => b.revenue - a.revenue || b.catalogCount - a.catalogCount);

  const lifecycleCounts = new Map<ProductLifecycleStatus, number>();
  let productsWithSpecsCount = 0;
  let productsWithRelatedSkusCount = 0;

  for (const p of products) {
    const status: ProductLifecycleStatus = p.lifecycleStatus || 'Unknown';
    lifecycleCounts.set(status, (lifecycleCounts.get(status) ?? 0) + 1);
    if (p.specifications && Object.keys(p.specifications).length > 0) {
      productsWithSpecsCount += 1;
    }
    if (
      (p.compatibleSkus && p.compatibleSkus.length > 0) ||
      (p.specifications?.compatibleWithSkus && p.specifications.compatibleWithSkus.length > 0)
    ) {
      productsWithRelatedSkusCount += 1;
    }
  }

  const lifecycleDistribution = Array.from(lifecycleCounts.entries())
    .map(([status, count]) => ({ status, count }))
    .sort((a, b) => b.count - a.count);

  return {
    totalCatalogProducts: products.length,
    activeCatalogProducts: products.filter((p) => p.active).length,
    bestSellingProducts,
    categoryPerformance,
    lifecycleDistribution,
    productsWithSpecsCount,
    productsWithRelatedSkusCount,
  };
}

/**
 * Computes canonical, branch-scoped business intelligence indicators for the AMU workspace.
 * Pure, database-independent function safe for both server endpoints and deterministic tests.
 */
export function computeEnterpriseMetricsSummary(
  dataset: MetricsSourceInput,
  permissions: RolePermissions,
  referenceDateOverride?: string,
): EnterpriseMetricsSummary {
  const missingDataWarnings: string[] = [];
  const referenceDate = resolveReferenceDate(dataset, referenceDateOverride);

  const sales = computeSalesSummary(
    dataset.salesOrders,
    dataset.quotations,
    missingDataWarnings,
    permissions,
  );
  const customers = computeCustomersSummary(
    dataset.customers,
    dataset.salesOrders,
    referenceDate,
    missingDataWarnings,
    permissions,
  );
  const inventory = computeInventorySummary(dataset.inventory, dataset.products, permissions);
  const products = computeProductsSummary(dataset.products, dataset.salesOrders, dataset.inventory);

  const activeAssets = dataset.assets.filter((a) => a.status === 'Active').length;
  const serviceRequiredAssets = dataset.assets.filter((a) => a.status === 'Service Required').length;
  const openServiceRecords = dataset.serviceRecords.filter((s) => s.resolutionStatus !== 'Resolved').length;
  const outOfWarrantyServiceCount = dataset.serviceRecords.filter(
    (s) => s.warrantyClaimStatus === 'Out of Warranty',
  ).length;

  const provenanceSource = dataset.provenance?.source ?? 'synthetic-demo';
  const isSynthetic = dataset.provenance?.isSynthetic ?? provenanceSource === 'synthetic-demo';
  const provenanceLabel =
    dataset.provenance?.label ||
    (isSynthetic ? 'Synthetic Demo Dataset (Not Authoritative AMU Data)' : 'Odoo 18 Read-Only Live');

  return {
    provenance: {
      source: provenanceSource,
      isSynthetic,
      label: provenanceLabel,
      referenceDate,
      missingDataWarnings,
    },
    sales,
    customers,
    inventory,
    products,
    assetsAndService: {
      totalAssets: dataset.assets.length,
      activeAssets,
      serviceRequiredAssets,
      openServiceRecords,
      outOfWarrantyServiceCount,
    },
    definitions: BUSINESS_METRIC_DEFINITIONS,
  };
}

export function getMetricDefinitionsByCategory(category?: BusinessMetricCategory): MetricDefinition[] {
  if (!category) return BUSINESS_METRIC_DEFINITIONS;
  return BUSINESS_METRIC_DEFINITIONS.filter((def) => def.category === category);
}
