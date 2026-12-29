import type {
  AmuQuotationDraft,
  InventoryItem,
  ProductCategory,
  Quotation,
  ReplenishmentOpportunity,
  SavedOpportunityRecord,
} from '../types/enterprise.ts';
import type {
  CategoryDemandAnalysis,
  DemandInventoryIntelligence,
  DemandReliability,
  DemandTrend,
  ForecastHorizon,
  ProductDemandAnalysis,
} from './forecasting.ts';

export type ExternalDirection = 'tailwind' | 'neutral' | 'headwind';
export type ExternalSignalCategory =
  | 'Macro & FX'
  | 'Seasonal'
  | 'Industry Demand'
  | 'Supply & Logistics'
  | 'Public Tenders'
  | 'Custom';

export interface ExternalSourceLink {
  title: string;
  url: string;
}

export interface ExternalMarketDriver {
  id: string;
  title: string;
  signalCategory: ExternalSignalCategory;
  scope: 'ALL' | string; // 'ALL' or ProductCategory name or SKU
  direction: ExternalDirection;
  impactPct: number; // e.g. +12 or -8
  rationale: string;
  sourceType: 'live-search' | 'custom';
  sourceNote?: string;
  createdAt: string;
}

export interface ExternalCategoryAdjustment {
  category: string;
  impactPct: number;
  direction: ExternalDirection;
  rationale: string;
}

export interface ExternalMarketAnalysis {
  status: 'live-search-grounded' | 'live-ai-synthesis' | 'not-run' | 'not-configured';
  region: string;
  horizonDays: ForecastHorizon;
  analyzedAt: string | null;
  summary: string;
  overallImpactPct: number;
  supplyRiskNote: string;
  seasonalityNote: string;
  categoryAdjustments: ExternalCategoryAdjustment[];
  drivers: ExternalMarketDriver[];
  sources: ExternalSourceLink[];
  modelUsed?: string;
}

export interface PipelineSignalItem {
  id: string;
  sourceType: 'quotation' | 'draft' | 'replenishment' | 'opportunity';
  label: string;
  customerName: string;
  quantity: number;
  weightPct: number;
  weightedQty: number;
  status: string;
}

export interface InternalPipelineSummary {
  rawUnits: number;
  weightedUnits: number;
  items: PipelineSignalItem[];
}

export type CombinedRiskStatus =
  | 'reorder-now'
  | 'watch'
  | 'healthy'
  | 'overstock'
  | 'slow-moving'
  | 'insufficient-data';

export interface CombinedProductForecast {
  productId: string;
  sku: string;
  productName: string;
  category: ProductCategory;
  horizonDays: ForecastHorizon;
  trendDirection: DemandTrend;
  reliability: DemandReliability;
  reliabilityExplanation: string;
  historyMonths: number;
  monthlyHistory: ProductDemandAnalysis['monthlyHistory'];
  backtest: ProductDemandAnalysis['backtest'];
  seasonality: ProductDemandAnalysis['seasonality'];
  // Internal
  internalBaselineUnits: number | null;
  internalDailyRate: number | null;
  pipeline: InternalPipelineSummary;
  // External
  externalImpactPct: number;
  externalDeltaUnits: number | null;
  externalDrivers: ExternalMarketDriver[];
  // Combined
  combinedUnits: number | null;
  combinedDailyRate: number | null;
  // Stock & action
  netAvailableQty: number;
  committedQty: number;
  onOrderQty: number;
  leadTimeDays: number | null;
  reorderPoint: number | null;
  daysOfCover: number | null;
  recommendedOrderQty: number | null;
  riskStatus: CombinedRiskStatus;
  riskReason: string;
}

export interface CombinedCategoryForecast {
  category: ProductCategory;
  productCount: number;
  unitsSold: number;
  trendDirection: DemandTrend;
  reliability: DemandReliability;
  reliabilityExplanation: string;
  internalBaselineUnits: number | null;
  pipelineUnits: number;
  weightedPipelineUnits: number;
  externalImpactPct: number;
  externalDeltaUnits: number | null;
  combinedUnits: number | null;
  netAvailableQty: number;
  onOrderQty: number;
  recommendedOrderQty: number;
  drivers: ExternalMarketDriver[];
}

export interface CombinedForecastSummary {
  productCount: number;
  forecastableProductCount: number;
  increasingDemandCount: number;
  totalInternalBaselineUnits: number;
  totalPipelineRawUnits: number;
  totalPipelineWeightedUnits: number;
  avgExternalImpactPct: number;
  totalExternalDeltaUnits: number;
  totalCombinedUnits: number;
  reorderNowCount: number;
  watchCount: number;
  totalRecommendedOrderUnits: number;
}

export interface CombinedForecastResponse {
  referenceDate: string;
  horizonDays: ForecastHorizon;
  hasAiKey: boolean;
  provenance?: DemandInventoryIntelligence['provenance'];
  intelligence: DemandInventoryIntelligence;
  externalAnalysis: ExternalMarketAnalysis;
  customSignals: ExternalMarketDriver[];
  summary: CombinedForecastSummary;
  products: CombinedProductForecast[];
  categories: CombinedCategoryForecast[];
  relatedOpportunities: Array<{
    id: string;
    title: string;
    organization: string;
    status: string;
    deadline?: string;
    matchedCategories: string[];
  }>;
}

function round(value: number, precision = 1): number {
  const factor = 10 ** precision;
  return Math.round(value * factor) / factor;
}

export function clampExternalPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return round(Math.max(-35, Math.min(50, value)), 1);
}

export function classifyDirection(pct: number): ExternalDirection {
  if (pct >= 2) return 'tailwind';
  if (pct <= -2) return 'headwind';
  return 'neutral';
}

function quotationWeight(status: Quotation['status']): number {
  if (status === 'Approved') return 0.75;
  if (status === 'Sent') return 0.5;
  if (status === 'Pending Approval') return 0.35;
  if (status === 'Draft') return 0.2;
  return 0;
}

function draftWeight(status: AmuQuotationDraft['status']): number {
  if (status === 'Official Odoo Quotation') return 0.75;
  if (status === 'Handoff Queued (Odoo Pending)') return 0.6;
  if (status === 'Pending Review') return 0.35;
  if (status === 'AMU Advisory Draft') return 0.2;
  return 0;
}

function matchesScope(scope: string, sku: string, category: string): boolean {
  const clean = scope.trim().toLowerCase();
  if (!clean || clean === 'all') return true;
  return clean === sku.trim().toLowerCase() || clean === category.trim().toLowerCase();
}

export function buildCombinedForecast(params: {
  intelligence: DemandInventoryIntelligence;
  inventory: InventoryItem[];
  quotations: Quotation[];
  drafts: AmuQuotationDraft[];
  replenishments: ReplenishmentOpportunity[];
  savedOpportunities: SavedOpportunityRecord[];
  externalAnalysis: ExternalMarketAnalysis;
  customSignals: ExternalMarketDriver[];
  hasAiKey: boolean;
}): CombinedForecastResponse {
  const {
    intelligence,
    inventory,
    quotations,
    drafts,
    replenishments,
    savedOpportunities,
    externalAnalysis,
    customSignals,
    hasAiKey,
  } = params;

  const horizonScale = Math.min(1, intelligence.horizonDays / 90);
  const allExternalDrivers: ExternalMarketDriver[] = [
    ...externalAnalysis.drivers.filter((d) => d.sourceType === 'live-search'),
    ...customSignals,
  ];

  // Aggregate inventory per product across the authorized branch scope
  const invByProduct = new Map<
    string,
    {
      availableQty: number;
      committedQty: number;
      onOrderQty: number;
      leadTimeDays: number | null;
      reorderPoint: number | null;
      safetyStock: number;
    }
  >();
  for (const item of inventory) {
    const existing = invByProduct.get(item.productId) ?? {
      availableQty: 0,
      committedQty: 0,
      onOrderQty: 0,
      leadTimeDays: null,
      reorderPoint: null,
      safetyStock: 0,
    };
    existing.availableQty += item.availableQty;
    existing.committedQty += item.committedQty;
    existing.onOrderQty += item.onOrderQty;
    if (typeof item.leadTimeDays === 'number' && Number.isFinite(item.leadTimeDays)) {
      existing.leadTimeDays =
        existing.leadTimeDays === null
          ? item.leadTimeDays
          : Math.max(existing.leadTimeDays, item.leadTimeDays);
    }
    if (typeof item.reorderPoint === 'number' && Number.isFinite(item.reorderPoint)) {
      existing.reorderPoint = (existing.reorderPoint ?? 0) + item.reorderPoint;
    }
    if (typeof item.safetyStock === 'number' && Number.isFinite(item.safetyStock)) {
      existing.safetyStock += item.safetyStock;
    }
    invByProduct.set(item.productId, existing);
  }

  // Aggregate internal pipeline signals per product SKU / ID
  const pipelineBySku = new Map<string, PipelineSignalItem[]>();
  const pushPipeline = (sku: string, item: PipelineSignalItem) => {
    const key = sku.trim().toLowerCase();
    if (!key || item.quantity <= 0) return;
    const list = pipelineBySku.get(key) ?? [];
    list.push(item);
    pipelineBySku.set(key, list);
  };

  for (const qt of quotations) {
    const w = quotationWeight(qt.status);
    if (w <= 0) continue;
    for (const line of qt.items ?? []) {
      const qty = Number(line.quantity) || 0;
      if (qty <= 0) continue;
      pushPipeline(line.sku, {
        id: `qt_${qt.id}_${line.sku}`,
        sourceType: 'quotation',
        label: qt.quoteNumber,
        customerName: qt.customerName,
        quantity: qty,
        weightPct: Math.round(w * 100),
        weightedQty: round(qty * w * horizonScale, 1),
        status: qt.status,
      });
    }
  }

  for (const dr of drafts) {
    const w = draftWeight(dr.status);
    if (w <= 0) continue;
    for (const line of dr.lines ?? []) {
      const qty = Number(line.quantity) || 0;
      if (qty <= 0) continue;
      pushPipeline(line.sku, {
        id: `dr_${dr.id}_${line.sku}`,
        sourceType: 'draft',
        label: dr.draftNumber,
        customerName: dr.customerName,
        quantity: qty,
        weightPct: Math.round(w * 100),
        weightedQty: round(qty * w * horizonScale, 1),
        status: dr.status.replace(/_/g, ' '),
      });
    }
  }

  for (const rep of replenishments) {
    if (rep.status === 'Approved & Sent' || rep.status === 'Converted') continue;
    const qty = Number(rep.recommendedQty) || 0;
    if (qty <= 0) continue;
    const w = rep.status === 'Queued for Approval' ? 0.6 : 0.45;
    pushPipeline(rep.consumableSku, {
      id: `rep_${rep.id}`,
      sourceType: 'replenishment',
      label: `Replenishment (${rep.predictionBasis})`,
      customerName: rep.customerName,
      quantity: qty,
      weightPct: Math.round(w * 100),
      weightedQty: round(qty * w * horizonScale, 1),
      status: rep.status,
    });
  }

  const categoryNames = intelligence.categories.map((c) => c.category);
  const relatedOpportunities = savedOpportunities
    .filter((op) => !['Not Suitable', 'Lost', 'Expired'].includes(op.internalStatus))
    .slice(0, 12)
    .map((op) => {
      const matchedSkus = (op.relevantProductMatches ?? []).map((m) => m.sku).join(' ');
      const haystack = `${op.title} ${op.description ?? ''} ${op.category ?? ''} ${matchedSkus}`.toLowerCase();
      const matchedCategories = categoryNames.filter((cat) => {
        const keywords = cat.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 4);
        return keywords.some((kw) => haystack.includes(kw));
      });
      return {
        id: op.id,
        title: op.title,
        organization: op.procuringOrganization,
        status: op.internalStatus,
        deadline: op.deadline,
        matchedCategories,
      };
    });

  // External category adjustment map from AI/grounded analysis
  const aiCatAdjMap = new Map<string, ExternalCategoryAdjustment>();
  for (const adj of externalAnalysis.categoryAdjustments ?? []) {
    aiCatAdjMap.set(adj.category.trim().toLowerCase(), adj);
  }

  const products: CombinedProductForecast[] = intelligence.products.map(
    (prod: ProductDemandAnalysis) => {
      const inv = invByProduct.get(prod.productId) ?? {
        availableQty: 0,
        committedQty: 0,
        onOrderQty: 0,
        leadTimeDays: null,
        reorderPoint: null,
        safetyStock: 0,
      };
      const netAvailableQty = Math.max(0, inv.availableQty - inv.committedQty);
      const pipelineItems = pipelineBySku.get(prod.sku.toLowerCase()) ?? [];
      const rawPipelineUnits = round(
        pipelineItems.reduce((sum, item) => sum + item.quantity, 0),
        1,
      );
      const weightedPipelineUnits = round(
        pipelineItems.reduce((sum, item) => sum + item.weightedQty, 0),
        1,
      );

      // Compute combined external % from category AI adjustment + matching custom signals
      const matchingCustom = customSignals.filter((s) =>
        matchesScope(s.scope, prod.sku, prod.category),
      );
      const matchingAiDrivers = externalAnalysis.drivers.filter(
        (d) => d.sourceType === 'live-search' && matchesScope(d.scope, prod.sku, prod.category),
      );
      const catAdj = aiCatAdjMap.get(prod.category.toLowerCase());
      const aiBasePct = catAdj ? catAdj.impactPct : externalAnalysis.overallImpactPct;
      const customPct = matchingCustom.reduce((sum, s) => sum + s.impactPct, 0);
      const externalImpactPct = clampExternalPct(aiBasePct + customPct);

      const internalBaselineUnits = prod.predictedTotalUnits;
      const externalDeltaUnits =
        internalBaselineUnits !== null
          ? round(internalBaselineUnits * (externalImpactPct / 100), 1)
          : null;
      const combinedUnits =
        internalBaselineUnits !== null
          ? Math.max(0, round(internalBaselineUnits + (externalDeltaUnits ?? 0) + weightedPipelineUnits, 1))
          : weightedPipelineUnits > 0
            ? weightedPipelineUnits
            : null;
      const combinedDailyRate =
        combinedUnits !== null ? round(combinedUnits / intelligence.horizonDays, 3) : null;
      const daysOfCover =
        combinedDailyRate !== null && combinedDailyRate > 0
          ? round(netAvailableQty / combinedDailyRate, 1)
          : null;
      const recommendedOrderQty =
        combinedUnits !== null
          ? Math.max(
              0,
              Math.ceil(combinedUnits + inv.safetyStock - netAvailableQty - inv.onOrderQty),
            )
          : null;

      let riskStatus: CombinedRiskStatus;
      let riskReason: string;
      if (internalBaselineUnits === null && weightedPipelineUnits <= 0) {
        riskStatus = 'insufficient-data';
        riskReason = prod.reliabilityExplanation;
      } else if (
        (combinedUnits !== null && combinedUnits <= 0.2) &&
        netAvailableQty > 0
      ) {
        riskStatus = 'slow-moving';
        riskReason = `Minimal recent demand with ${netAvailableQty} uncommitted unit(s) on hand.`;
      } else if (
        netAvailableQty <= 0 && (combinedUnits ?? 0) > 0 ||
        (recommendedOrderQty !== null && recommendedOrderQty > 0 && inv.reorderPoint !== null && netAvailableQty + inv.onOrderQty <= inv.reorderPoint) ||
        (daysOfCover !== null && inv.leadTimeDays !== null && daysOfCover <= inv.leadTimeDays)
      ) {
        riskStatus = 'reorder-now';
        riskReason =
          netAvailableQty <= 0
            ? 'No uncommitted stock available to meet combined demand.'
            : daysOfCover !== null && inv.leadTimeDays !== null && daysOfCover <= inv.leadTimeDays
              ? `Est. ${daysOfCover} days of cover at combined rate vs ${inv.leadTimeDays}-day lead time.`
              : `Projected demand + safety stock exceeds available and on-order supply (order ${recommendedOrderQty} units).`;
      } else if (recommendedOrderQty !== null && recommendedOrderQty > 0) {
        riskStatus = 'watch';
        riskReason = `Supply gap of ${recommendedOrderQty} unit(s) projected over ${intelligence.horizonDays} days.`;
      } else if (daysOfCover !== null && daysOfCover >= 180) {
        riskStatus = 'overstock';
        riskReason = `Current stock covers roughly ${daysOfCover} days at combined demand rate.`;
      } else {
        riskStatus = 'healthy';
        riskReason = 'Available and on-order stock covers combined internal & external demand.';
      }

      return {
        productId: prod.productId,
        sku: prod.sku,
        productName: prod.productName,
        category: prod.category,
        horizonDays: intelligence.horizonDays,
        trendDirection: prod.trendDirection,
        reliability: prod.reliability,
        reliabilityExplanation: prod.reliabilityExplanation,
        historyMonths: prod.historyMonths,
        monthlyHistory: prod.monthlyHistory,
        backtest: prod.backtest,
        seasonality: prod.seasonality,
        internalBaselineUnits,
        internalDailyRate: prod.predictedDailyRate,
        pipeline: {
          rawUnits: rawPipelineUnits,
          weightedUnits: weightedPipelineUnits,
          items: pipelineItems,
        },
        externalImpactPct,
        externalDeltaUnits,
        externalDrivers: [...matchingAiDrivers, ...matchingCustom],
        combinedUnits,
        combinedDailyRate,
        netAvailableQty,
        committedQty: inv.committedQty,
        onOrderQty: inv.onOrderQty,
        leadTimeDays: inv.leadTimeDays,
        reorderPoint: inv.reorderPoint,
        daysOfCover,
        recommendedOrderQty,
        riskStatus,
        riskReason,
      };
    },
  );

  // Category rollup
  const categories: CombinedCategoryForecast[] = intelligence.categories.map(
    (cat: CategoryDemandAnalysis) => {
      const catProducts = products.filter((p) => p.category === cat.category);
      const internalBaselineUnits = cat.predictedTotalUnits;
      const pipelineUnits = round(
        catProducts.reduce((sum, p) => sum + p.pipeline.rawUnits, 0),
        1,
      );
      const weightedPipelineUnits = round(
        catProducts.reduce((sum, p) => sum + p.pipeline.weightedUnits, 0),
        1,
      );
      const catAdj = aiCatAdjMap.get(cat.category.toLowerCase());
      const matchingCustom = customSignals.filter((s) =>
        matchesScope(s.scope, '', cat.category),
      );
      const matchingAiDrivers = externalAnalysis.drivers.filter(
        (d) => d.sourceType === 'live-search' && matchesScope(d.scope, '', cat.category),
      );
      const externalImpactPct = clampExternalPct(
        (catAdj ? catAdj.impactPct : externalAnalysis.overallImpactPct) +
          matchingCustom.reduce((sum, s) => sum + s.impactPct, 0),
      );
      const externalDeltaUnits =
        internalBaselineUnits !== null
          ? round(internalBaselineUnits * (externalImpactPct / 100), 1)
          : null;
      const combinedUnits =
        internalBaselineUnits !== null
          ? Math.max(0, round(internalBaselineUnits + (externalDeltaUnits ?? 0) + weightedPipelineUnits, 1))
          : weightedPipelineUnits > 0
            ? weightedPipelineUnits
            : null;

      return {
        category: cat.category,
        productCount: cat.productCount,
        unitsSold: cat.unitsSold,
        trendDirection: cat.trendDirection,
        reliability: cat.reliability,
        reliabilityExplanation: cat.reliabilityExplanation,
        internalBaselineUnits,
        pipelineUnits,
        weightedPipelineUnits,
        externalImpactPct,
        externalDeltaUnits,
        combinedUnits,
        netAvailableQty: catProducts.reduce((sum, p) => sum + p.netAvailableQty, 0),
        onOrderQty: catProducts.reduce((sum, p) => sum + p.onOrderQty, 0),
        recommendedOrderQty: catProducts.reduce(
          (sum, p) => sum + (p.recommendedOrderQty ?? 0),
          0,
        ),
        drivers: [...matchingAiDrivers, ...matchingCustom],
      };
    },
  );

  const totalInternalBaselineUnits = round(
    products.reduce((sum, p) => sum + (p.internalBaselineUnits ?? 0), 0),
    1,
  );
  const totalPipelineRawUnits = round(
    products.reduce((sum, p) => sum + p.pipeline.rawUnits, 0),
    1,
  );
  const totalPipelineWeightedUnits = round(
    products.reduce((sum, p) => sum + p.pipeline.weightedUnits, 0),
    1,
  );
  const totalExternalDeltaUnits = round(
    products.reduce((sum, p) => sum + (p.externalDeltaUnits ?? 0), 0),
    1,
  );
  const totalCombinedUnits = round(
    products.reduce((sum, p) => sum + (p.combinedUnits ?? 0), 0),
    1,
  );
  const avgExternalImpactPct =
    totalInternalBaselineUnits > 0
      ? round((totalExternalDeltaUnits / totalInternalBaselineUnits) * 100, 1)
      : externalAnalysis.overallImpactPct;

  return {
    referenceDate: intelligence.referenceDate,
    horizonDays: intelligence.horizonDays,
    hasAiKey,
    provenance: intelligence.provenance,
    intelligence,
    externalAnalysis: {
      ...externalAnalysis,
      drivers: allExternalDrivers,
    },
    customSignals,
    summary: {
      productCount: products.length,
      forecastableProductCount: products.filter((p) => p.internalBaselineUnits !== null).length,
      increasingDemandCount: products.filter((p) => p.trendDirection === 'increasing').length,
      totalInternalBaselineUnits,
      totalPipelineRawUnits,
      totalPipelineWeightedUnits,
      avgExternalImpactPct,
      totalExternalDeltaUnits,
      totalCombinedUnits,
      reorderNowCount: products.filter((p) => p.riskStatus === 'reorder-now').length,
      watchCount: products.filter((p) => p.riskStatus === 'watch').length,
      totalRecommendedOrderUnits: products.reduce(
        (sum, p) => sum + (p.recommendedOrderQty ?? 0),
        0,
      ),
    },
    products,
    categories,
    relatedOpportunities,
  };
}
