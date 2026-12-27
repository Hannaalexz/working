import type {
  DataProvenance,
  FilteredProduct,
  InventoryItem,
  Product,
  ProductCategory,
  SalesOrder,
} from '../types/enterprise.ts';

export type ForecastHorizon = 7 | 30 | 60 | 90 | 180;
export type ForecastAlgorithm = 'SMA';
export type DemandTrend = 'increasing' | 'declining' | 'stable' | 'insufficient-history';
export type DemandReliability = 'high' | 'moderate' | 'limited' | 'unavailable';

export interface MonthlyDemandPoint {
  period: string;
  actual: number | null;
}

export interface ForecastBacktest {
  observations: Array<{ period: string; actual: number; forecast: number }>;
  meanAbsoluteError: number;
  weightedAbsolutePercentageError: number | null;
}

export interface ProductForecastResult {
  productId: string;
  sku: string;
  productName: string;
  bestAlgorithm: ForecastAlgorithm | null;
  trendDirection: DemandTrend;
  horizonDays: ForecastHorizon;
  predictedTotalUnits: number | null;
  predictedDailyRate: number | null;
  forecastMethod: string | null;
  reliability: DemandReliability;
  reliabilityExplanation: string;
  historyMonths: number;
  monthlyHistory: MonthlyDemandPoint[];
  missingPeriods: string[];
  backtest: ForecastBacktest | null;
  seasonality: 'possible-recurring-pattern' | 'no-recurring-pattern-observed' | 'not-assessed';
}

export interface ProductDemandAnalysis extends ProductForecastResult {
  category: ProductCategory;
  lastObservedSaleDate: string | null;
}

export interface CategoryDemandAnalysis extends ProductForecastResult {
  category: ProductCategory;
  unitsSold: number;
  productCount: number;
}

export type InventoryAttentionStatus =
  | 'potential-shortage'
  | 'slow-moving'
  | 'high-stock-cover'
  | 'rising-demand'
  | 'declining-demand'
  | 'monitor'
  | 'insufficient-data';

export interface InventoryPositionAnalysis {
  inventoryId: string;
  productId: string;
  sku: string;
  productName: string;
  category: ProductCategory | null;
  branchId: string;
  availableQty: number;
  committedQty: number;
  netAvailableQty: number;
  onOrderQty: number;
  dailySalesVelocity: number | null;
  velocityCoverageDays: number;
  daysOfCover: number | null;
  daysSinceLastSale: number | null;
  maxStockLevel: number | null;
  excessUnits: number | null;
  trendDirection: DemandTrend;
  status: InventoryAttentionStatus;
  reliability: DemandReliability;
  reason: string;
  evidence: string[];
  missingInformation: string[];
}

export interface DemandInventoryIntelligence {
  referenceDate: string;
  horizonDays: ForecastHorizon;
  provenance?: DataProvenance;
  summary: {
    productCount: number;
    categoryCount: number;
    inventoryPositionCount: number;
    forecastableProductCount: number;
    increasingDemandProductCount: number;
    potentialShortageCount: number;
    slowMovingCount: number;
    highStockCoverCount: number;
    needsAttentionCount: number;
    insufficientHistoryProductCount: number;
  };
  products: ProductDemandAnalysis[];
  categories: CategoryDemandAnalysis[];
  inventoryPositions: InventoryPositionAnalysis[];
}

export interface InventoryHealthAnalysis {
  inventoryId: string;
  productId: string;
  sku: string;
  productName: string;
  branchId: string;
  availableQty: number;
  committedQty: number;
  netAvailableQty: number;
  onOrderQty: number;
  avgDailyDemand: number | null;
  safetyStock: number | null;
  reorderPoint: number | null;
  eoq: number | null;
  minStockLevel: number | null;
  maxStockLevel: number | null;
  daysOfInventoryOnHand: number | null;
  stockCoverageDays: number | null;
  inventoryTurnoverAnnual: number | null;
  recommendedOrderQty: number | null;
  stockValue?: number;
  excessStockValue?: number;
  healthStatus:
    | 'Critical Stockout Risk'
    | 'Reorder Now'
    | 'Healthy'
    | 'Excess Stock'
    | 'Slow-Moving'
    | 'Dead Stock'
    | 'Insufficient Data';
}

type DemandOrder = Pick<
  SalesOrder,
  'id' | 'productId' | 'sku' | 'branchId' | 'quantity' | 'orderDate'
>;

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_FORECAST_MONTHS = 6;

function round(value: number, precision = 1): number {
  const factor = 10 ** precision;
  return Math.round(value * factor) / factor;
}

function normalizeDay(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const date = value.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const timestamp = Date.parse(`${date}T00:00:00.000Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date
    ? date
    : null;
}

function daysBetween(start: string, end: string): number {
  return Math.floor(
    (Date.parse(`${end}T00:00:00.000Z`) - Date.parse(`${start}T00:00:00.000Z`)) / DAY_MS,
  );
}

function monthOf(date: string): string {
  return date.slice(0, 7);
}

function nextMonth(period: string): string {
  const [year, month] = period.split('-').map(Number);
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
}

function periodsBetween(first: string, last: string): string[] {
  const periods: string[] = [];
  for (let period = first; period <= last; period = nextMonth(period)) {
    periods.push(period);
  }
  return periods;
}

function pearsonCorrelation(left: number[], right: number[]): number | null {
  const count = Math.min(left.length, right.length);
  if (count < 3) return null;
  const leftMean = left.slice(0, count).reduce((sum, value) => sum + value, 0) / count;
  const rightMean = right.slice(0, count).reduce((sum, value) => sum + value, 0) / count;
  let numerator = 0;
  let leftVariance = 0;
  let rightVariance = 0;
  for (let index = 0; index < count; index += 1) {
    const leftDiff = left[index] - leftMean;
    const rightDiff = right[index] - rightMean;
    numerator += leftDiff * rightDiff;
    leftVariance += leftDiff ** 2;
    rightVariance += rightDiff ** 2;
  }
  if (leftVariance === 0 || rightVariance === 0) return null;
  return numerator / Math.sqrt(leftVariance * rightVariance);
}

function inspectSeasonality(history: MonthlyDemandPoint[]): ProductForecastResult['seasonality'] {
  if (history.length < 36 || history.some((point) => point.actual === null)) {
    return 'not-assessed';
  }
  const values = history.map((point) => point.actual ?? 0);
  const cycles = [values.slice(0, 12), values.slice(12, 24), values.slice(24, 36)];
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  if (mean === 0) return 'no-recurring-pattern-observed';
  const monthMeans = Array.from({ length: 12 }, (_, month) =>
    cycles.reduce((sum, cycle) => sum + cycle[month], 0) / cycles.length,
  );
  const monthMean = monthMeans.reduce((sum, value) => sum + value, 0) / monthMeans.length;
  const seasonalVariation =
    monthMean === 0
      ? 0
      : Math.sqrt(
          monthMeans.reduce((sum, value) => sum + (value - monthMean) ** 2, 0) /
            monthMeans.length,
        ) / monthMean;
  const firstCorrelation = pearsonCorrelation(cycles[0], cycles[1]);
  const secondCorrelation = pearsonCorrelation(cycles[1], cycles[2]);
  return seasonalVariation >= 0.25 &&
    (firstCorrelation ?? 0) >= 0.5 &&
    (secondCorrelation ?? 0) >= 0.5
    ? 'possible-recurring-pattern'
    : 'no-recurring-pattern-observed';
}

function makeMonthlyHistory(
  orders: DemandOrder[],
  referenceDate: string,
  partialDataset: boolean,
): MonthlyDemandPoint[] {
  const quantitiesByMonth = new Map<string, number>();
  const seenIds = new Set<string>();
  for (const order of orders) {
    const date = normalizeDay(order.orderDate);
    if (!date || date > referenceDate || !Number.isFinite(order.quantity) || order.quantity < 0) {
      continue;
    }
    if (order.id && seenIds.has(order.id)) continue;
    if (order.id) seenIds.add(order.id);
    const period = monthOf(date);
    quantitiesByMonth.set(period, (quantitiesByMonth.get(period) ?? 0) + order.quantity);
  }
  const months = Array.from(quantitiesByMonth.keys()).sort();
  if (months.length === 0) return [];
  return periodsBetween(months[0], months[months.length - 1]).map((period) => ({
    period,
    actual: quantitiesByMonth.has(period)
      ? round(quantitiesByMonth.get(period) ?? 0, 2)
      : partialDataset
        ? null
        : 0,
  }));
}

function makeBacktest(history: MonthlyDemandPoint[]): ForecastBacktest | null {
  if (history.length < MIN_FORECAST_MONTHS || history.some((point) => point.actual === null)) {
    return null;
  }
  const observations: ForecastBacktest['observations'] = [];
  for (let index = Math.max(3, history.length - 6); index < history.length; index += 1) {
    const prior = history
      .slice(Math.max(0, index - 3), index)
      .map((point) => point.actual)
      .filter((actual): actual is number => actual !== null);
    if (prior.length !== 3) return null;
    observations.push({
      period: history[index].period,
      actual: history[index].actual ?? 0,
      forecast: round(prior.reduce((sum, value) => sum + value, 0) / prior.length, 2),
    });
  }
  if (observations.length === 0) return null;
  const absoluteError = observations.reduce(
    (sum, point) => sum + Math.abs(point.actual - point.forecast),
    0,
  );
  const actualTotal = observations.reduce((sum, point) => sum + point.actual, 0);
  return {
    observations,
    meanAbsoluteError: round(absoluteError / observations.length, 2),
    weightedAbsolutePercentageError:
      actualTotal > 0 ? round((absoluteError / actualTotal) * 100, 1) : null,
  };
}

function classifyTrend(history: MonthlyDemandPoint[]): DemandTrend {
  if (history.length < MIN_FORECAST_MONTHS || history.some((point) => point.actual === null)) {
    return 'insufficient-history';
  }
  const values = history.map((point) => point.actual ?? 0);
  const prior = values.slice(-6, -3).reduce((sum, value) => sum + value, 0) / 3;
  const recent = values.slice(-3).reduce((sum, value) => sum + value, 0) / 3;
  if (prior === 0) return recent > 0 ? 'increasing' : 'stable';
  if (recent >= prior * 1.1) return 'increasing';
  if (recent <= prior * 0.9) return 'declining';
  return 'stable';
}

function buildForecast(
  identity: Pick<ProductForecastResult, 'productId' | 'sku' | 'productName'>,
  orders: DemandOrder[],
  referenceDate: string,
  horizonDays: ForecastHorizon,
  incompleteDataset: boolean,
): ProductForecastResult {
  const monthlyHistory = makeMonthlyHistory(orders, referenceDate, incompleteDataset);
  const missingPeriods = monthlyHistory
    .filter((point) => point.actual === null)
    .map((point) => point.period);
  const historyMonths = monthlyHistory.filter((point) => point.actual !== null).length;
  const seasonality = inspectSeasonality(monthlyHistory);
  const trendDirection = classifyTrend(monthlyHistory);
  const hasCompleteHistory =
    monthlyHistory.length >= MIN_FORECAST_MONTHS &&
    missingPeriods.length === 0 &&
    !incompleteDataset;
  const backtest = hasCompleteHistory ? makeBacktest(monthlyHistory) : null;

  if (!hasCompleteHistory || !backtest) {
    const reliabilityExplanation = incompleteDataset
      ? 'Sales data is marked partial or contains invalid rows; forecasts are withheld.'
      : missingPeriods.length > 0
        ? `Sales history has ${missingPeriods.length} month(s) without observed rows; missing periods are not treated as zero demand.`
        : `Only ${historyMonths} complete monthly observation(s) are available; at least ${MIN_FORECAST_MONTHS} are required.`;
    return {
      ...identity,
      bestAlgorithm: null,
      trendDirection,
      horizonDays,
      predictedTotalUnits: null,
      predictedDailyRate: null,
      forecastMethod: null,
      reliability: 'unavailable',
      reliabilityExplanation,
      historyMonths,
      monthlyHistory,
      missingPeriods,
      backtest,
      seasonality,
    };
  }

  const recent = monthlyHistory.slice(-3).map((point) => point.actual ?? 0);
  const monthlyRate = recent.reduce((sum, value) => sum + value, 0) / recent.length;
  const predictedTotalUnits = round((monthlyRate / 30) * horizonDays, 1);
  const wape = backtest.weightedAbsolutePercentageError;
  const reliability: DemandReliability =
    monthlyHistory.length >= 36 &&
    backtest.observations.length >= 6 &&
    wape !== null &&
    wape <= 25
      ? 'high'
      : monthlyHistory.length >= 12 &&
          backtest.observations.length >= 6 &&
          wape !== null &&
          wape <= 40
        ? 'moderate'
        : 'limited';
  const reliabilityExplanation =
    reliability === 'high'
      ? 'At least 36 contiguous months and six rolling backtest periods are available; WAPE is 25% or lower.'
      : reliability === 'moderate'
        ? 'At least 12 contiguous months and six rolling backtest periods are available; WAPE is 40% or lower.'
        : 'A provisional forecast is available, but history length or backtest error limits confidence.';

  return {
    ...identity,
    bestAlgorithm: 'SMA',
    trendDirection,
    horizonDays,
    predictedTotalUnits,
    predictedDailyRate: round(predictedTotalUnits / horizonDays, 3),
    forecastMethod: 'Trailing 3-month average scaled to the selected day horizon',
    reliability,
    reliabilityExplanation,
    historyMonths,
    monthlyHistory,
    missingPeriods,
    backtest,
    seasonality,
  };
}

function validQuantity(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

function analyzePosition(params: {
  item: InventoryItem;
  product?: Product | FilteredProduct;
  orders: DemandOrder[];
  productDemand?: ProductDemandAnalysis;
  referenceDate: string;
  historyCoverageDays: number;
  partialDataset: boolean;
}): InventoryPositionAnalysis {
  const { item, product, orders, productDemand, referenceDate, historyCoverageDays, partialDataset } =
    params;
  const netAvailableQty = Math.max(0, item.availableQty - item.committedQty);
  const latestSaleDate = orders
    .map((order) => normalizeDay(order.orderDate))
    .filter((date): date is string => date !== null && date <= referenceDate)
    .sort()
    .at(-1) ?? null;
  const daysSinceLastSale = latestSaleDate ? daysBetween(latestSaleDate, referenceDate) : null;
  const velocitySupported = historyCoverageDays >= 90 && !partialDataset;
  const unitsInLast90Days = orders.reduce((sum, order) => {
    const date = normalizeDay(order.orderDate);
    return date && date <= referenceDate && daysBetween(date, referenceDate) < 90
      ? sum + order.quantity
      : sum;
  }, 0);
  const dailySalesVelocity = velocitySupported ? round(unitsInLast90Days / 90, 3) : null;
  const daysOfCover =
    dailySalesVelocity !== null && dailySalesVelocity > 0
      ? round(netAvailableQty / dailySalesVelocity, 1)
      : null;
  const knownSafetyStock =
    typeof item.safetyStock === 'number' && Number.isFinite(item.safetyStock)
      ? item.safetyStock
      : null;
  const knownReorderPoint =
    typeof item.reorderPoint === 'number' && Number.isFinite(item.reorderPoint)
      ? item.reorderPoint
      : null;
  const knownLeadTime =
    typeof item.leadTimeDays === 'number' && Number.isFinite(item.leadTimeDays)
      ? item.leadTimeDays
      : null;
  const knownMaxStock =
    typeof item.maxStockLevel === 'number' && Number.isFinite(item.maxStockLevel)
      ? item.maxStockLevel
      : null;
  const excessUnits =
    knownMaxStock !== null ? Math.max(0, item.availableQty - knownMaxStock) : null;
  const inventoryPosition = netAvailableQty + item.onOrderQty;
  const shortage =
    netAvailableQty <= 0 ||
    (knownSafetyStock !== null && knownSafetyStock > 0 && netAvailableQty <= knownSafetyStock) ||
    (knownReorderPoint !== null &&
      knownReorderPoint > 0 &&
      inventoryPosition <= knownReorderPoint) ||
    (daysOfCover !== null && knownLeadTime !== null && daysOfCover <= knownLeadTime);
  const slowMoving =
    velocitySupported &&
    item.availableQty > 0 &&
    (daysSinceLastSale === null || daysSinceLastSale >= 90);
  const highStockCover =
    (excessUnits !== null && excessUnits > 0) ||
    (daysOfCover !== null && daysOfCover >= 180);
  const trendDirection = productDemand?.trendDirection ?? 'insufficient-history';
  const missingInformation: string[] = [];
  if (!velocitySupported) {
    missingInformation.push('At least 90 days of complete authorized sales history are unavailable.');
  }
  if (knownLeadTime === null) missingInformation.push('Supplier lead time is not present in the authorized inventory record.');
  if (knownReorderPoint === null && knownSafetyStock === null) {
    missingInformation.push('No verified reorder point or safety-stock policy is available.');
  }
  const evidence = [
    `Current stock: ${item.availableQty}; committed: ${item.committedQty}; net available: ${netAvailableQty}; on order: ${item.onOrderQty}.`,
    velocitySupported
      ? `Observed sales in the last 90 days: ${round(unitsInLast90Days, 2)} units (${dailySalesVelocity} units/day).`
      : `Sales history coverage: ${historyCoverageDays} day(s); 90-day velocity is unavailable.`,
    latestSaleDate ? `Last observed sale: ${latestSaleDate}.` : 'No valid sales date is available for this position.',
  ];

  let status: InventoryAttentionStatus;
  let reason: string;
  if (shortage) {
    status = 'potential-shortage';
    reason =
      netAvailableQty <= 0
        ? 'No uncommitted units are currently available.'
        : knownSafetyStock !== null && knownSafetyStock > 0 && netAvailableQty <= knownSafetyStock
          ? 'Net available stock is at or below the recorded safety-stock level.'
          : knownReorderPoint !== null &&
              knownReorderPoint > 0 &&
              inventoryPosition <= knownReorderPoint
            ? 'Inventory position is at or below the recorded reorder point.'
            : 'Observed stock cover is at or below the recorded supplier lead time.';
  } else if (slowMoving) {
    status = 'slow-moving';
    reason =
      daysSinceLastSale === null
        ? 'No sale was observed in the complete 90-day history window.'
        : `No sale has been observed for ${daysSinceLastSale} days.`;
  } else if (highStockCover) {
    status = 'high-stock-cover';
    reason = excessUnits !== null && excessUnits > 0
      ? `Available stock is ${excessUnits} units above the recorded maximum of ${knownMaxStock}.`
      : `Current net stock covers approximately ${daysOfCover} days at observed recent sales velocity (180-day review threshold).`;
  } else if (trendDirection === 'increasing') {
    status = 'rising-demand';
    reason = 'Recent three-month sales are at least 10% above the preceding three-month average.';
  } else if (trendDirection === 'declining') {
    status = 'declining-demand';
    reason = 'Recent three-month sales are at least 10% below the preceding three-month average.';
  } else if (velocitySupported || knownReorderPoint !== null || knownSafetyStock !== null) {
    status = 'monitor';
    reason = 'No shortage or slow-moving threshold is currently indicated by the available records.';
  } else {
    status = 'insufficient-data';
    reason = 'Available records do not support a reliable demand or stock-policy assessment.';
  }

  const reliability: DemandReliability =
    velocitySupported && !missingInformation.some((entry) => entry.includes('policy'))
      ? 'moderate'
      : velocitySupported || knownReorderPoint !== null || knownSafetyStock !== null
        ? 'limited'
        : 'unavailable';

  return {
    inventoryId: item.id,
    productId: item.productId,
    sku: item.sku,
    productName: product?.name ?? item.productName ?? item.sku,
    category: product?.category ?? null,
    branchId: item.branchId,
    availableQty: item.availableQty,
    committedQty: item.committedQty,
    netAvailableQty,
    onOrderQty: item.onOrderQty,
    dailySalesVelocity,
    velocityCoverageDays: Math.min(90, historyCoverageDays),
    daysOfCover,
    daysSinceLastSale,
    maxStockLevel: knownMaxStock,
    excessUnits,
    trendDirection,
    status,
    reliability,
    reason,
    evidence,
    missingInformation,
  };
}

export function buildDemandInventoryIntelligence(
  dataset: {
    provenance?: DataProvenance;
    products: Array<Product | FilteredProduct>;
    inventory: InventoryItem[];
    salesOrders: DemandOrder[];
  },
  horizonDays: ForecastHorizon,
  referenceDateValue = new Date().toISOString().slice(0, 10),
  branchId?: string,
): DemandInventoryIntelligence {
  const referenceDate = normalizeDay(referenceDateValue) ?? new Date().toISOString().slice(0, 10);
  const products = dataset.products;
  const scopedOrders = dataset.salesOrders.filter((order) => !branchId || order.branchId === branchId);
  const productById = new Map(products.map((product) => [product.id, product]));
  const productBySku = new Map(products.map((product) => [product.sku.toLowerCase(), product]));
  const dataWarnings = new Set<string>();
  const seenOrderIds = new Set<string>();
  let invalidHistoricalRow = false;
  const validOrders: DemandOrder[] = [];
  for (const order of scopedOrders) {
    const date = normalizeDay(order.orderDate);
    if (!date) {
      dataWarnings.add('Sales rows with invalid or missing order dates were excluded; forecasts require valid monthly history.');
      invalidHistoricalRow = true;
      continue;
    }
    if (date > referenceDate) {
      dataWarnings.add('Future-dated sales rows were excluded from historical demand.');
      continue;
    }
    if (!validQuantity(order.quantity)) {
      dataWarnings.add('Sales rows with invalid or negative quantities were excluded; forecasts require complete quantities.');
      invalidHistoricalRow = true;
      continue;
    }
    if (order.id && seenOrderIds.has(order.id)) {
      dataWarnings.add('Duplicate sales row IDs were omitted from demand and inventory calculations.');
      continue;
    }
    if (order.id) seenOrderIds.add(order.id);
    if (!productById.get(order.productId) && !productBySku.get(order.sku.toLowerCase())) {
      dataWarnings.add('Sales rows without a product in the authorized catalog were excluded.');
      invalidHistoricalRow = true;
      continue;
    }
    validOrders.push(order);
  }
  const incompleteSource =
    Boolean(dataset.provenance?.partialDataset || !dataset.provenance) || invalidHistoricalRow;
  const ordersByProduct = new Map<string, DemandOrder[]>();
  const ordersByCategory = new Map<ProductCategory, DemandOrder[]>();
  for (const order of validOrders) {
    const product =
      productById.get(order.productId) || productBySku.get(order.sku.toLowerCase());
    if (!product) continue;
    const productOrders = ordersByProduct.get(product.id) ?? [];
    productOrders.push(order);
    ordersByProduct.set(product.id, productOrders);
    const categoryOrders = ordersByCategory.get(product.category) ?? [];
    categoryOrders.push(order);
    ordersByCategory.set(product.category, categoryOrders);
  }

  const productAnalyses: ProductDemandAnalysis[] = products.map((product) => {
    const orders = ordersByProduct.get(product.id) ?? [];
    const forecast = buildForecast(
      { productId: product.id, sku: product.sku, productName: product.name },
      orders,
      referenceDate,
      horizonDays,
      incompleteSource,
    );
    const lastObservedSaleDate = orders
      .map((order) => normalizeDay(order.orderDate))
      .filter((date): date is string => date !== null)
      .sort()
      .at(-1) ?? null;
    return { ...forecast, category: product.category, lastObservedSaleDate };
  });
  const productAnalysisById = new Map(productAnalyses.map((analysis) => [analysis.productId, analysis]));

  const categories = Array.from(new Set(products.map((product) => product.category))).map(
    (category): CategoryDemandAnalysis => {
      const categoryProducts = products.filter((product) => product.category === category);
      const orders = ordersByCategory.get(category) ?? [];
      const forecast = buildForecast(
        { productId: `category:${category}`, sku: category, productName: category },
        orders,
        referenceDate,
        horizonDays,
        incompleteSource,
      );
      return {
        ...forecast,
        category,
        unitsSold: round(orders.reduce((sum, order) => sum + order.quantity, 0), 2),
        productCount: categoryProducts.length,
      };
    },
  );

  const validDatesByBranch = new Map<string, string[]>();
  for (const order of validOrders) {
    const date = normalizeDay(order.orderDate);
    if (!date) continue;
    const branchDates = validDatesByBranch.get(order.branchId) ?? [];
    branchDates.push(date);
    validDatesByBranch.set(order.branchId, branchDates);
  }
  const inventoryItems = dataset.inventory.filter((item) => !branchId || item.branchId === branchId);
  const inventoryPositions = inventoryItems.map((item) => {
    const productOrders = validOrders.filter(
      (order) => order.branchId === item.branchId &&
        (order.productId === item.productId ||
          order.sku.toLowerCase() === item.sku.toLowerCase()),
    );
    const branchDates = (validDatesByBranch.get(item.branchId) ?? []).sort();
    const historyCoverageDays =
        branchDates.length > 0
          ? Math.max(0, daysBetween(branchDates[0], referenceDate) + 1)
          : 0;
    return analyzePosition({
      item,
      product: productById.get(item.productId),
      orders: productOrders,
      productDemand: productAnalysisById.get(item.productId),
      referenceDate,
      historyCoverageDays,
      partialDataset: incompleteSource,
    });
  });

  const statusCounts = (status: InventoryAttentionStatus) =>
    inventoryPositions.filter((position) => position.status === status).length;
  return {
    referenceDate,
    horizonDays,
    provenance: dataset.provenance
      ? {
          ...dataset.provenance,
          mappingWarnings: [
            ...(dataset.provenance.mappingWarnings ?? []),
            ...dataWarnings,
          ],
        }
      : undefined,
    summary: {
      productCount: products.length,
      categoryCount: categories.length,
      inventoryPositionCount: inventoryPositions.length,
      forecastableProductCount: productAnalyses.filter(
        (analysis) => analysis.predictedTotalUnits !== null,
      ).length,
      increasingDemandProductCount: productAnalyses.filter(
        (analysis) => analysis.trendDirection === 'increasing',
      ).length,
      potentialShortageCount: statusCounts('potential-shortage'),
      slowMovingCount: statusCounts('slow-moving'),
      highStockCoverCount: statusCounts('high-stock-cover'),
      needsAttentionCount: inventoryPositions.filter((position) =>
        ['potential-shortage', 'slow-moving', 'high-stock-cover', 'rising-demand', 'insufficient-data']
          .includes(position.status),
      ).length,
      insufficientHistoryProductCount: productAnalyses.filter(
        (analysis) => analysis.reliability === 'unavailable',
      ).length,
    },
    products: productAnalyses,
    categories,
    inventoryPositions,
  };
}

export function runProductDemandForecast(
  product: Product | FilteredProduct,
  orders: DemandOrder[],
  _inventory: InventoryItem[],
  horizonDays: ForecastHorizon,
  _forcedAlgorithm?: ForecastAlgorithm,
  referenceDateOverride?: string,
): ProductForecastResult {
  const referenceDate =
    (referenceDateOverride && normalizeDay(referenceDateOverride)) ??
    new Date().toISOString().slice(0, 10);
  return buildForecast(
    { productId: product.id, sku: product.sku, productName: product.name },
    orders.filter(
      (order) =>
        order.productId === product.id ||
        order.sku.toLowerCase() === product.sku.toLowerCase(),
    ),
    referenceDate,
    horizonDays,
    false,
  );
}

function validOptionalQuantity(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

export function analyzeInventoryItem(
  item: InventoryItem,
  product?: Product | FilteredProduct,
): InventoryHealthAnalysis {
  const netAvailableQty = Math.max(0, item.availableQty - item.committedQty);
  const avgDailyDemand = validOptionalQuantity(item.avgDailyDemand);
  const safetyStock = validOptionalQuantity(item.safetyStock);
  const reorderPoint = validOptionalQuantity(item.reorderPoint);
  const eoq = validOptionalQuantity(item.eoq);
  const maxStockLevel = validOptionalQuantity(item.maxStockLevel);
  const leadTimeDays = validOptionalQuantity(item.leadTimeDays);
  const daysOfInventoryOnHand =
    avgDailyDemand !== null && avgDailyDemand > 0
      ? round(netAvailableQty / avgDailyDemand, 1)
      : null;
  const stockCoverageDays =
    avgDailyDemand !== null && avgDailyDemand > 0
      ? round((netAvailableQty + item.onOrderQty) / avgDailyDemand, 1)
      : null;
  const inventoryTurnoverAnnual =
    avgDailyDemand !== null && netAvailableQty > 0
      ? round((avgDailyDemand * 365) / netAvailableQty, 2)
      : null;
  const daysInactive = validOptionalQuantity(item.daysSinceLastSale);
  const stockValue =
    !product?.costUnknown && typeof product?.costPrice === 'number' && Number.isFinite(product.costPrice)
      ? round(item.availableQty * product.costPrice, 2)
      : undefined;
  const excessUnits =
    maxStockLevel !== null ? Math.max(0, item.availableQty - maxStockLevel) : null;
  const excessStockValue =
    excessUnits !== null &&
    excessUnits > 0 &&
    !product?.costUnknown && typeof product?.costPrice === 'number' &&
    Number.isFinite(product.costPrice)
      ? round(excessUnits * product.costPrice, 2)
      : undefined;

  let healthStatus: InventoryHealthAnalysis['healthStatus'] = 'Insufficient Data';
  if (netAvailableQty <= 0 || (safetyStock !== null && safetyStock > 0 && netAvailableQty <= safetyStock)) {
    healthStatus = 'Critical Stockout Risk';
  } else if (
    reorderPoint !== null &&
    reorderPoint > 0 &&
    netAvailableQty + item.onOrderQty <= reorderPoint
  ) {
    healthStatus = 'Reorder Now';
  } else if (daysInactive !== null && daysInactive >= 120 && item.availableQty > 0) {
    healthStatus = 'Dead Stock';
  } else if (daysInactive !== null && daysInactive >= 60 && item.availableQty > 0) {
    healthStatus = 'Slow-Moving';
  } else if (excessUnits !== null && excessUnits > 0) {
    healthStatus = 'Excess Stock';
  } else if (
    stockCoverageDays !== null &&
    leadTimeDays !== null &&
    stockCoverageDays <= leadTimeDays
  ) {
    healthStatus = 'Critical Stockout Risk';
  } else if (
    stockCoverageDays !== null ||
    reorderPoint !== null ||
    safetyStock !== null ||
    maxStockLevel !== null
  ) {
    healthStatus = stockCoverageDays !== null && stockCoverageDays >= 180 ? 'Excess Stock' : 'Healthy';
  }

  return {
    inventoryId: item.id,
    productId: item.productId,
    sku: item.sku,
    productName: product?.name ?? item.productName ?? item.sku,
    branchId: item.branchId,
    availableQty: item.availableQty,
    committedQty: item.committedQty,
    netAvailableQty,
    onOrderQty: item.onOrderQty,
    avgDailyDemand,
    safetyStock,
    reorderPoint,
    eoq,
    minStockLevel: safetyStock,
    maxStockLevel,
    daysOfInventoryOnHand,
    stockCoverageDays,
    inventoryTurnoverAnnual,
    recommendedOrderQty: null,
    ...(stockValue !== undefined ? { stockValue } : {}),
    ...(excessStockValue !== undefined ? { excessStockValue } : {}),
    healthStatus,
  };
}
