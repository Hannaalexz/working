import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from './ui/ToastProvider.tsx';
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ExternalLink,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import type {
  CombinedForecastResponse,
  CombinedProductForecast,
  CombinedRiskStatus,
  ExternalMarketAnalysis,
  ExternalMarketDriver,
  ExternalSignalCategory,
} from '../engines/combinedForecast.ts';
import type {
  DemandReliability,
  DemandTrend,
  ForecastHorizon,
} from '../engines/forecasting.ts';
import {
  EmptyState,
  FilterSelect,
  KpiCard,
  LoadingPanel,
  PaginationControls,
  SearchField,
  StatusBadge,
  SystemNotice,
  ViewTabs,
} from './ui/WorkspacePrimitives.tsx';

interface Props {
  branchFilter: string;
  horizon: ForecastHorizon;
  onHorizonChange: (horizon: ForecastHorizon) => void;
  onLoaded?: (payload: CombinedForecastResponse) => void;
}

const HORIZONS: ForecastHorizon[] = [7, 30, 60, 90, 180];
const SIGNAL_CATEGORIES: ExternalSignalCategory[] = [
  'Macro & FX',
  'Seasonal',
  'Industry Demand',
  'Supply & Logistics',
  'Public Tenders',
  'Custom',
];

function reliabilityLabel(reliability: DemandReliability): string {
  if (reliability === 'high') return 'High';
  if (reliability === 'moderate') return 'Moderate';
  if (reliability === 'limited') return 'Limited';
  return 'Insufficient';
}

function trendLabel(trend: DemandTrend): string {
  if (trend === 'increasing') return 'Rising';
  if (trend === 'declining') return 'Declining';
  if (trend === 'stable') return 'Stable';
  return 'Short history';
}

function riskBadge(status: CombinedRiskStatus): {
  label: string;
  tone: 'danger' | 'warning' | 'success' | 'info' | 'neutral';
} {
  switch (status) {
    case 'reorder-now':
      return { label: 'Reorder now', tone: 'danger' };
    case 'watch':
      return { label: 'Watch gap', tone: 'warning' };
    case 'overstock':
      return { label: 'High cover', tone: 'warning' };
    case 'slow-moving':
      return { label: 'Slow-moving', tone: 'neutral' };
    case 'healthy':
      return { label: 'Healthy', tone: 'success' };
    default:
      return { label: 'Limited data', tone: 'neutral' };
  }
}

function formatSignedPct(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded}%`;
}

function formatSignedUnits(value: number | null): string {
  if (value === null) return '—';
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded}`;
}

function formatUnits(value: number | null): string {
  if (value === null) return '—';
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? rounded.toLocaleString() : rounded.toFixed(1);
}

export const ForecastWorkbenchPanel: React.FC<Props> = ({
  branchFilter,
  horizon,
  onHorizonChange,
  onLoaded,
}) => {
  const [forecastData, setForecastData] = useState<CombinedForecastResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [analyzingExternal, setAnalyzingExternal] = useState(false);
  const [externalError, setExternalError] = useState<string | null>(null);
  const [region, setRegion] = useState('Ethiopia / East Africa');

  const [breakdownTab, setBreakdownTab] = useState<'products' | 'categories'>('products');
  const [search, setSearch] = useState('');
  const [riskFilter, setRiskFilter] = useState<string>('all');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [whatIfOverrides, setWhatIfOverrides] = useState<Record<string, number>>({});

  // Custom external signal modal/form state
  const [showAddSignal, setShowAddSignal] = useState(false);
  const [signalTitle, setSignalTitle] = useState('');
  const [signalCategory, setSignalCategory] = useState<ExternalSignalCategory>('Macro & FX');
  const [signalScope, setSignalScope] = useState('ALL');
  const [signalImpactPct, setSignalImpactPct] = useState('10');
  const [signalRationale, setSignalRationale] = useState('');
  const [signalSourceNote, setSignalSourceNote] = useState('');
  const [savingSignal, setSavingSignal] = useState(false);
  const [signalError, setSignalError] = useState<string | null>(null);

  const loadCombined = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const query = new URLSearchParams({ horizonDays: String(horizon) });
      if (branchFilter && branchFilter !== 'all') query.set('branchId', branchFilter);
      const res = await apiRequestJson<CombinedForecastResponse>(
        `/api/analytics/forecast/combined?${query.toString()}`,
        { method: 'GET' },
      );
      setForecastData(res);
      onLoaded?.(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load demand forecast.';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [branchFilter, horizon, onLoaded]);

  useEffect(() => {
    void loadCombined();
  }, [loadCombined]);

  const handleRunExternalAnalysis = async () => {
    setAnalyzingExternal(true);
    setExternalError(null);
    try {
      await apiRequestJson<{
        externalAnalysis: ExternalMarketAnalysis;
        customSignals: ExternalMarketDriver[];
      }>('/api/analytics/forecast/external/analyze', {
        method: 'POST',
        body: JSON.stringify({ horizonDays: horizon, region }),
      });
      await loadCombined();
      toast.success('External market analysis updated.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not run external market analysis.';
      setExternalError(msg);
      toast.error(msg);
    } finally {
      setAnalyzingExternal(false);
    }
  };

  const handleAddSignal = async (event: React.FormEvent) => {
    event.preventDefault();
    const title = signalTitle.trim();
    const pct = Number(signalImpactPct);
    if (!title) {
      const msg = 'Enter a short title for this external factor.';
      setSignalError(msg);
      toast.error(msg);
      return;
    }
    if (!Number.isFinite(pct) || pct < -35 || pct > 50) {
      const msg = 'Impact must be between -35% and +50%.';
      setSignalError(msg);
      toast.error(msg);
      return;
    }
    setSavingSignal(true);
    setSignalError(null);
    try {
      await apiRequestJson('/api/analytics/forecast/external/signals', {
        method: 'POST',
        body: JSON.stringify({
          title,
          signalCategory,
          scope: signalScope,
          impactPct: pct,
          rationale: signalRationale.trim(),
          sourceNote: signalSourceNote.trim() || undefined,
        }),
      });
      setSignalTitle('');
      setSignalImpactPct('10');
      setSignalRationale('');
      setSignalSourceNote('');
      setSignalScope('ALL');
      setShowAddSignal(false);
      await loadCombined();
      toast.success(`Added external factor "${title}".`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save external factor.';
      setSignalError(msg);
      toast.error(msg);
    } finally {
      setSavingSignal(false);
    }
  };

  const handleDeleteSignal = async (id: string) => {
    try {
      await apiRequestJson(`/api/analytics/forecast/external/signals/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      await loadCombined();
      toast.success('External factor removed.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not delete factor.';
      setExternalError(msg);
      toast.error(msg);
    }
  };

  // Merge local "what-if" external overrides into product rows without mutating server data
  const effectiveProducts = useMemo<CombinedProductForecast[]>(() => {
    if (!forecastData) return [];
    return forecastData.products.map((p) => {
      if (!(p.productId in whatIfOverrides)) return p;
      const pct = whatIfOverrides[p.productId];
      const delta =
        p.internalBaselineUnits !== null
          ? Math.round(p.internalBaselineUnits * (pct / 100) * 10) / 10
          : null;
      const combined =
        p.internalBaselineUnits !== null
          ? Math.max(0, Math.round((p.internalBaselineUnits + (delta ?? 0) + p.pipeline.weightedUnits) * 10) / 10)
          : p.pipeline.weightedUnits > 0
            ? p.pipeline.weightedUnits
            : null;
      const dailyRate = combined !== null ? Math.round((combined / p.horizonDays) * 1000) / 1000 : null;
      const cover = dailyRate !== null && dailyRate > 0 ? Math.round((p.netAvailableQty / dailyRate) * 10) / 10 : null;
      const recOrder =
        combined !== null
          ? Math.max(0, Math.ceil(combined - p.netAvailableQty - p.onOrderQty))
          : null;
      return {
        ...p,
        externalImpactPct: pct,
        externalDeltaUnits: delta,
        combinedUnits: combined,
        combinedDailyRate: dailyRate,
        daysOfCover: cover,
        recommendedOrderQty: recOrder,
      };
    });
  }, [forecastData, whatIfOverrides]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const riskRank: Record<CombinedRiskStatus, number> = {
      'reorder-now': 0,
      watch: 1,
      healthy: 2,
      overstock: 3,
      'slow-moving': 4,
      'insufficient-data': 5,
    };
    return effectiveProducts
      .filter((p) => {
        if (riskFilter === 'rising' && p.trendDirection !== 'increasing') return false;
        if (
          riskFilter !== 'all' &&
          riskFilter !== 'rising' &&
          p.riskStatus !== riskFilter
        ) {
          return false;
        }
        if (!q) return true;
        return [p.sku, p.productName, p.category].join(' ').toLowerCase().includes(q);
      })
      .sort(
        (a, b) =>
          riskRank[a.riskStatus] - riskRank[b.riskStatus] ||
          (b.combinedUnits ?? 0) - (a.combinedUnits ?? 0),
      );
  }, [effectiveProducts, search, riskFilter]);

  const productPage = usePaginatedItems(filteredProducts, 8);
  const categoryPage = usePaginatedItems(forecastData?.categories ?? [], 10);

  const selectedProduct = useMemo(() => {
    return (
      effectiveProducts.find((p) => p.productId === selectedProductId) ??
      filteredProducts[0] ??
      effectiveProducts[0] ??
      null
    );
  }, [effectiveProducts, filteredProducts, selectedProductId]);

  const chartData = useMemo(() => {
    if (!selectedProduct) return [];
    const backtestMap = new Map(
      (selectedProduct.backtest?.observations ?? []).map((obs) => [obs.period, obs.forecast]),
    );
    const historyPoints = selectedProduct.monthlyHistory.map((point) => ({
      period: point.period,
      actual: point.actual,
      backtest: backtestMap.get(point.period) ?? null,
      internalForecast: null as number | null,
      combinedForecast: null as number | null,
    }));
    const monthlyBaseline =
      selectedProduct.internalBaselineUnits !== null
        ? Math.round((selectedProduct.internalBaselineUnits / horizon) * 30 * 10) / 10
        : null;
    const monthlyCombined =
      selectedProduct.combinedUnits !== null
        ? Math.round((selectedProduct.combinedUnits / horizon) * 30 * 10) / 10
        : null;
    if (monthlyBaseline !== null || monthlyCombined !== null) {
      historyPoints.push({
        period: `Next ${horizon}d`,
        actual: null,
        backtest: null,
        internalForecast: selectedProduct.internalBaselineUnits,
        combinedForecast: selectedProduct.combinedUnits,
      });
    }
    return historyPoints;
  }, [selectedProduct, horizon]);

  const matchingOpportunities = useMemo(() => {
    if (!forecastData || !selectedProduct) return [];
    return forecastData.relatedOpportunities.filter((op) =>
      op.matchedCategories.includes(selectedProduct.category),
    );
  }, [forecastData, selectedProduct]);

  const externalAnalysis = forecastData?.externalAnalysis;
  const externalStatusBadge = useMemo(() => {
    switch (externalAnalysis?.status) {
      case 'live-search-grounded':
        return { label: 'Live web grounded', tone: 'success' as const };
      case 'live-ai-synthesis':
        return { label: 'AI market synthesis', tone: 'info' as const };
      case 'not-configured':
        return { label: 'Custom signals only', tone: 'warning' as const };
      default:
        return { label: 'Not analyzed yet', tone: 'neutral' as const };
    }
  }, [externalAnalysis?.status]);

  if (loading && !forecastData) {
    return <LoadingPanel label="Analyzing internal & external demand…" />;
  }

  if (error) {
    return <SystemNotice tone="error">{error}</SystemNotice>;
  }

  if (!forecastData) return null;

  return (
    <div className="space-y-4">
      {/* Controls bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-line bg-surface px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <FilterSelect
            label="Horizon"
            value={String(horizon)}
            onChange={(value) => onHorizonChange(Number(value) as ForecastHorizon)}
            options={HORIZONS.map((days) => ({ value: String(days), label: `${days} days` }))}
          />
          <label className="flex items-center gap-1.5 text-xs text-copy">
            <span className="font-medium text-muted">Market</span>
            <select
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              className="rounded-lg border border-edge bg-wash px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
            >
              <option value="Ethiopia / East Africa">Ethiopia / East Africa</option>
              <option value="East Africa">East Africa</option>
              <option value="Sub-Saharan Africa">Sub-Saharan Africa</option>
              <option value="Global IT Hardware">Global IT Hardware</option>
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSignalError(null);
              setShowAddSignal((prev) => !prev);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-wash px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-brand hover:text-brand"
          >
            <Plus className="h-3.5 w-3.5" />
            Add external factor
          </button>
          <button
            type="button"
            onClick={() => void handleRunExternalAnalysis()}
            disabled={analyzingExternal || !forecastData.hasAiKey}
            title={
              forecastData.hasAiKey
                ? 'Scan live macro, seasonal, and industry market drivers using web search'
                : 'Configure GEMINI_API_KEY on the server to enable live web market analysis'
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-55"
          >
            {analyzingExternal ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Globe className="h-3.5 w-3.5" />
            )}
            {analyzingExternal
              ? 'Scanning market…'
              : externalAnalysis?.analyzedAt
                ? 'Refresh market analysis'
                : 'Run market analysis'}
          </button>
        </div>
      </div>

      {/* KPI Summary */}
      <section aria-label="Combined demand summary" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <KpiCard
          label="Internal baseline"
          value={`${formatUnits(forecastData.summary.totalInternalBaselineUnits)} u`}
          subtext={`${forecastData.summary.forecastableProductCount}/${forecastData.summary.productCount} SKUs forecasted`}
          variant="blue-teal"
        />
        <KpiCard
          label="Open pipeline"
          value={`${formatUnits(forecastData.summary.totalPipelineWeightedUnits)} u`}
          subtext={`${formatUnits(forecastData.summary.totalPipelineRawUnits)} raw (quotes, drafts, repl.)`}
          tone="info"
        />
        <KpiCard
          label="External impact"
          value={formatSignedPct(forecastData.summary.avgExternalImpactPct)}
          subtext={`${formatSignedUnits(forecastData.summary.totalExternalDeltaUnits)} u net market delta`}
          tone={
            forecastData.summary.avgExternalImpactPct > 1
              ? 'success'
              : forecastData.summary.avgExternalImpactPct < -1
                ? 'warning'
                : 'neutral'
          }
        />
        <KpiCard
          label="Combined outlook"
          value={`${formatUnits(forecastData.summary.totalCombinedUnits)} u`}
          subtext={`${forecastData.summary.reorderNowCount} reorder now · ${forecastData.summary.totalRecommendedOrderUnits} u suggested`}
          variant="coral"
        />
      </section>

      {externalError && <SystemNotice tone="error">{externalError}</SystemNotice>}

      {/* Add External Factor Form */}
      {showAddSignal && (
        <form
          onSubmit={(e) => void handleAddSignal(e)}
          className="rounded-xl border border-brand/30 bg-surface p-4 shadow-xs"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-ink">Add External Demand Factor</h3>
            <button
              type="button"
              onClick={() => setShowAddSignal(false)}
              className="rounded-md p-1 text-muted hover:bg-wash hover:text-ink"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-xs sm:col-span-2">
              <span className="mb-1 block font-medium text-copy">Factor title</span>
              <input
                type="text"
                value={signalTitle}
                onChange={(e) => setSignalTitle(e.target.value)}
                placeholder="e.g. Q3 university tender cycle or FX import delay"
                className="w-full rounded-lg border border-edge bg-wash px-3 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
              />
            </label>
            <label className="text-xs">
              <span className="mb-1 block font-medium text-copy">Type</span>
              <select
                value={signalCategory}
                onChange={(e) => setSignalCategory(e.target.value as ExternalSignalCategory)}
                className="w-full rounded-lg border border-edge bg-wash px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
              >
                {SIGNAL_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </label>
            <label className="text-xs">
              <span className="mb-1 block font-medium text-copy">Applies to</span>
              <select
                value={signalScope}
                onChange={(e) => setSignalScope(e.target.value)}
                className="w-full rounded-lg border border-edge bg-wash px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
              >
                <option value="ALL">All categories</option>
                {forecastData.categories.map((cat) => (
                  <option key={cat.category} value={cat.category}>{cat.category}</option>
                ))}
                {forecastData.products.map((p) => (
                  <option key={p.sku} value={p.sku}>{p.sku} — {p.productName}</option>
                ))}
              </select>
            </label>
            <label className="text-xs">
              <span className="mb-1 block font-medium text-copy">Demand impact (%)</span>
              <input
                type="number"
                min={-35}
                max={50}
                step={1}
                value={signalImpactPct}
                onChange={(e) => setSignalImpactPct(e.target.value)}
                className="w-full rounded-lg border border-edge bg-wash px-3 py-1.5 text-xs tabular-nums text-ink focus:border-brand focus:outline-none"
              />
            </label>
            <label className="text-xs sm:col-span-2">
              <span className="mb-1 block font-medium text-copy">Reason / evidence</span>
              <input
                type="text"
                value={signalRationale}
                onChange={(e) => setSignalRationale(e.target.value)}
                placeholder="Brief reason why this shifts expected demand"
                className="w-full rounded-lg border border-edge bg-wash px-3 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
              />
            </label>
            <label className="text-xs">
              <span className="mb-1 block font-medium text-copy">Source note (optional)</span>
              <input
                type="text"
                value={signalSourceNote}
                onChange={(e) => setSignalSourceNote(e.target.value)}
                placeholder="e.g. Vendor memo, trade news"
                className="w-full rounded-lg border border-edge bg-wash px-3 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
              />
            </label>
          </div>
          {signalError && <p className="mt-2 text-xs text-danger">{signalError}</p>}
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddSignal(false)}
              className="rounded-lg border border-edge px-3 py-1.5 text-xs font-medium text-copy hover:bg-wash"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingSignal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-60"
            >
              {savingSignal && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save factor
            </button>
          </div>
        </form>
      )}

      {/* External Market Drivers Card */}
      {externalAnalysis && (
        <section className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge bg-brand-soft px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Globe className="h-4 w-4 text-brand-dark" />
              <h2 className="text-xs font-bold uppercase tracking-wide text-brand-dark">
                External Market Signals · {externalAnalysis.region}
              </h2>
              <StatusBadge tone={externalStatusBadge.tone}>{externalStatusBadge.label}</StatusBadge>
            </div>
            {externalAnalysis.analyzedAt && (
              <span className="text-[11px] text-brand-dark/80">
                Updated {new Date(externalAnalysis.analyzedAt).toLocaleString()}
              </span>
            )}
          </div>
          <div className="space-y-3 p-4 text-xs">
            <p className="leading-relaxed text-copy">{externalAnalysis.summary}</p>
            {(externalAnalysis.supplyRiskNote || externalAnalysis.seasonalityNote) && (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {externalAnalysis.supplyRiskNote && (
                  <div className="rounded-lg border border-line bg-wash px-3 py-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                      Supply &amp; Logistics
                    </div>
                    <p className="mt-1 text-copy">{externalAnalysis.supplyRiskNote}</p>
                  </div>
                )}
                {externalAnalysis.seasonalityNote && (
                  <div className="rounded-lg border border-line bg-wash px-3 py-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                      Seasonality
                    </div>
                    <p className="mt-1 text-copy">{externalAnalysis.seasonalityNote}</p>
                  </div>
                )}
              </div>
            )}

            {externalAnalysis.drivers.length > 0 && (
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {externalAnalysis.drivers.map((driver) => (
                  <div
                    key={driver.id}
                    className="flex flex-col justify-between gap-2 rounded-lg border border-line bg-wash p-3"
                  >
                    <div className="space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold text-ink">{driver.title}</span>
                        <span
                          className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                            driver.impactPct > 0
                              ? 'bg-success-soft text-success-dark'
                              : driver.impactPct < 0
                                ? 'bg-danger-soft text-danger'
                                : 'bg-surface text-muted'
                          }`}
                        >
                          {driver.impactPct > 0 ? (
                            <TrendingUp className="h-3 w-3" />
                          ) : driver.impactPct < 0 ? (
                            <TrendingDown className="h-3 w-3" />
                          ) : null}
                          {formatSignedPct(driver.impactPct)}
                        </span>
                      </div>
                      <p className="text-[11px] text-muted">
                        {driver.signalCategory} · {driver.scope === 'ALL' ? 'All categories' : driver.scope}
                        {driver.sourceType === 'custom' ? ' · Custom' : ''}
                      </p>
                      {driver.rationale && (
                        <p className="leading-snug text-copy">{driver.rationale}</p>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-muted">
                      <span className="truncate">{driver.sourceNote || (driver.sourceType === 'live-search' ? 'Web grounded' : '')}</span>
                      {driver.sourceType === 'custom' && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteSignal(driver.id)}
                          title="Remove factor"
                          className="rounded p-1 text-muted hover:bg-danger-soft hover:text-danger"
                          aria-label={`Remove ${driver.title}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {externalAnalysis.sources.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">Sources:</span>
                {externalAnalysis.sources.map((src) => (
                  <a
                    key={src.url}
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded border border-edge bg-wash px-2 py-0.5 text-[11px] font-medium text-brand hover:border-brand"
                  >
                    <span className="max-w-[180px] truncate">{src.title}</span>
                    <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                  </a>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Breakdown Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ViewTabs
          label="Forecast breakdown"
          activeId={breakdownTab}
          onChange={setBreakdownTab}
          items={[
            { id: 'products', label: `Product Demand (${filteredProducts.length})` },
            { id: 'categories', label: `By Category (${forecastData.categories.length})` },
          ]}
        />
        <button
          type="button"
          onClick={() => void loadCombined()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-medium text-copy hover:border-brand hover:text-brand"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Recalculate
        </button>
      </div>

      {breakdownTab === 'products' && (
        <div className="space-y-4">
          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="min-w-[220px] flex-1">
              <SearchField
                label="Search products"
                value={search}
                onChange={setSearch}
                placeholder="Search SKU, product name, or category"
              />
            </div>
            <FilterSelect
              label="Filter"
              value={riskFilter}
              onChange={setRiskFilter}
              options={[
                { value: 'all', label: 'All products' },
                { value: 'reorder-now', label: 'Reorder now' },
                { value: 'watch', label: 'Watch gap' },
                { value: 'rising', label: 'Rising demand' },
                { value: 'slow-moving', label: 'Slow-moving' },
                { value: 'overstock', label: 'High cover' },
              ]}
            />
          </div>

          {/* Product Combined Forecast Table */}
          <div className="amu-section-band overflow-x-auto rounded-xl">
            <table className="compact-list w-full text-left text-xs">
              <thead className="border-b border-edge bg-brand-soft text-xs text-ink">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Product</th>
                  <th className="px-3 py-2.5 font-semibold">Trend</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Internal</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Pipeline</th>
                  <th className="px-3 py-2.5 text-right font-semibold">External</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Combined</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Net Stock</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Order Qty</th>
                  <th className="px-3 py-2.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {productPage.pageItems.map((product) => {
                  const badge = riskBadge(product.riskStatus);
                  const isSelected = selectedProduct?.productId === product.productId;
                  const hasOverride = product.productId in whatIfOverrides;
                  return (
                    <tr
                      key={product.productId}
                      onClick={() => setSelectedProductId(product.productId)}
                      className={`cursor-pointer transition-colors hover:bg-brand-soft/60 ${
                        isSelected ? 'bg-brand-soft/75' : ''
                      }`}
                    >
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-ink">{product.productName}</div>
                        <div className="text-[11px] text-muted">
                          {product.sku} · {product.category}
                        </div>
                      </td>
                      <td data-label="Trend" className="px-3 py-2.5">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            product.trendDirection === 'increasing'
                              ? 'text-success-dark'
                              : product.trendDirection === 'declining'
                                ? 'text-danger'
                                : 'text-copy'
                          }`}
                        >
                          {trendLabel(product.trendDirection)}
                        </span>
                      </td>
                      <td data-label="Internal" className="px-3 py-2.5 text-right tabular-nums text-ink">
                        {formatUnits(product.internalBaselineUnits)}
                      </td>
                      <td data-label="Pipeline" className="px-3 py-2.5 text-right tabular-nums text-copy">
                        {product.pipeline.weightedUnits > 0 ? `+${formatUnits(product.pipeline.weightedUnits)}` : '—'}
                      </td>
                      <td data-label="External" className="px-3 py-2.5 text-right tabular-nums">
                        <span
                          className={`font-semibold ${
                            product.externalImpactPct > 0
                              ? 'text-success-dark'
                              : product.externalImpactPct < 0
                                ? 'text-danger'
                                : 'text-muted'
                          }`}
                        >
                          {formatSignedPct(product.externalImpactPct)}
                          {hasOverride ? '*' : ''}
                        </span>
                      </td>
                      <td data-label="Combined" className="px-3 py-2.5 text-right font-bold tabular-nums text-ink">
                        {formatUnits(product.combinedUnits)}
                      </td>
                      <td data-label="Net Stock" className="px-3 py-2.5 text-right tabular-nums text-copy">
                        {product.netAvailableQty}
                        {product.onOrderQty > 0 && (
                          <span className="text-[11px] text-muted"> (+{product.onOrderQty})</span>
                        )}
                      </td>
                      <td data-label="Order Qty" className="px-3 py-2.5 text-right font-semibold tabular-nums text-ink">
                        {product.recommendedOrderQty !== null && product.recommendedOrderQty > 0
                          ? product.recommendedOrderQty
                          : '—'}
                      </td>
                      <td data-label="Status" className="px-3 py-2.5">
                        <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                      </td>
                    </tr>
                  );
                })}
                {filteredProducts.length === 0 && (
                  <tr>
                    <td colSpan={9}>
                      <EmptyState title="No matching products">Try clearing your search or filter.</EmptyState>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <PaginationControls {...productPage} onPageChange={productPage.setPage} label="products" />

          {/* Selected Product Deep Dive */}
          {selectedProduct && (
            <section className="space-y-4 rounded-xl border border-line bg-surface p-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-bold text-ink">
                      {selectedProduct.productName}
                    </h3>
                    <StatusBadge tone={riskBadge(selectedProduct.riskStatus).tone}>
                      {riskBadge(selectedProduct.riskStatus).label}
                    </StatusBadge>
                  </div>
                  <p className="mt-0.5 text-xs text-muted">
                    {selectedProduct.sku} · {selectedProduct.category} · Reliability:{' '}
                    {reliabilityLabel(selectedProduct.reliability)} ({selectedProduct.historyMonths} mo history)
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <label className="flex items-center gap-2 rounded-lg border border-edge bg-wash px-3 py-1.5">
                    <span className="font-medium text-copy">What-if external:</span>
                    <input
                      type="range"
                      min={-35}
                      max={50}
                      step={1}
                      value={selectedProduct.externalImpactPct}
                      onChange={(e) =>
                        setWhatIfOverrides((prev) => ({
                          ...prev,
                          [selectedProduct.productId]: Number(e.target.value),
                        }))
                      }
                      className="w-24 accent-brand"
                    />
                    <span className="w-11 text-right font-bold tabular-nums text-ink">
                      {formatSignedPct(selectedProduct.externalImpactPct)}
                    </span>
                  </label>
                  {selectedProduct.productId in whatIfOverrides && (
                    <button
                      type="button"
                      onClick={() =>
                        setWhatIfOverrides((prev) => {
                          const next = { ...prev };
                          delete next[selectedProduct.productId];
                          return next;
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-edge px-2 py-1 text-xs text-copy hover:border-brand hover:text-brand"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset
                    </button>
                  )}
                </div>
              </div>

              {/* Chart: History + Backtest + Internal vs Combined Forecast */}
              <div className="h-64">
                {chartData.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#c8d8ee" />
                      <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#334e70' }} axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#334e70' }} axisLine={false} tickLine={false} />
                      <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #b6cef0', backgroundColor: '#f4f8fd', fontSize: '12px' }} />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Area
                        dataKey="actual"
                        name="Historical sales"
                        type="monotone"
                        stroke="#0aa89e"
                        fill="#9ee5dc"
                        fillOpacity={0.5}
                        connectNulls={false}
                      />
                      <Line
                        dataKey="backtest"
                        name="Backtest"
                        type="monotone"
                        stroke="#0ca678"
                        strokeWidth={2}
                        strokeDasharray="4 4"
                        connectNulls={false}
                      />
                      <Bar
                        dataKey="internalForecast"
                        name={`Internal (${horizon}d)`}
                        fill="#3b82f6"
                        radius={[4, 4, 0, 0]}
                        barSize={24}
                      />
                      <Bar
                        dataKey="combinedForecast"
                        name={`Combined (${horizon}d)`}
                        fill="#0f766e"
                        radius={[4, 4, 0, 0]}
                        barSize={24}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                ) : (
                  <EmptyState title="No sales history">No dated sales orders recorded for this SKU.</EmptyState>
                )}
              </div>

              {/* Internal vs External Breakdown */}
              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-lg border border-line bg-wash p-3.5 text-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold uppercase tracking-wide text-brand-dark">Internal Analysis</h4>
                    <span className="font-bold tabular-nums text-ink">
                      {formatUnits(selectedProduct.internalBaselineUnits)} u baseline
                    </span>
                  </div>
                  <p className="text-copy">{selectedProduct.reliabilityExplanation}</p>
                  <div className="grid grid-cols-2 gap-2 pt-1 tabular-nums">
                    <div><span className="text-muted">Net stock:</span> <strong className="text-ink">{selectedProduct.netAvailableQty}</strong></div>
                    <div><span className="text-muted">On order:</span> <strong className="text-ink">{selectedProduct.onOrderQty}</strong></div>
                    <div><span className="text-muted">Committed:</span> <strong className="text-ink">{selectedProduct.committedQty}</strong></div>
                    <div><span className="text-muted">Days of cover:</span> <strong className="text-ink">{selectedProduct.daysOfCover ?? '—'}</strong></div>
                    <div><span className="text-muted">Lead time:</span> <strong className="text-ink">{selectedProduct.leadTimeDays !== null ? `${selectedProduct.leadTimeDays}d` : '—'}</strong></div>
                    <div><span className="text-muted">Reorder point:</span> <strong className="text-ink">{selectedProduct.reorderPoint ?? '—'}</strong></div>
                  </div>
                  {selectedProduct.backtest && (
                    <div className="border-t border-line pt-2 text-[11px] tabular-nums text-muted">
                      Backtest MAE: {selectedProduct.backtest.meanAbsoluteError} units
                      {selectedProduct.backtest.weightedAbsolutePercentageError !== null &&
                        ` · WAPE ${selectedProduct.backtest.weightedAbsolutePercentageError}%`}
                    </div>
                  )}
                  {selectedProduct.pipeline.items.length > 0 && (
                    <div className="border-t border-line pt-2 space-y-1">
                      <div className="text-[11px] font-semibold text-ink">
                        Active Pipeline (+{formatUnits(selectedProduct.pipeline.weightedUnits)} weighted / {formatUnits(selectedProduct.pipeline.rawUnits)} raw)
                      </div>
                      {selectedProduct.pipeline.items.map((item) => (
                        <div key={item.id} className="flex items-center justify-between gap-2 text-[11px] text-copy">
                          <span className="truncate">{item.label} · {item.customerName} ({item.status})</span>
                          <span className="shrink-0 tabular-nums font-medium">{item.quantity}u ({item.weightPct}%)</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-lg border border-line bg-wash p-3.5 text-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold uppercase tracking-wide text-success-dark">External &amp; Combined</h4>
                    <span className="font-bold tabular-nums text-ink">
                      {formatUnits(selectedProduct.combinedUnits)} u total
                    </span>
                  </div>
                  <div className="rounded border border-edge bg-surface px-3 py-2 tabular-nums text-[11px] text-copy">
                    <div>Internal baseline: <strong className="text-ink">{formatUnits(selectedProduct.internalBaselineUnits)}</strong> u</div>
                    <div>External adjustment ({formatSignedPct(selectedProduct.externalImpactPct)}): <strong className="text-ink">{formatSignedUnits(selectedProduct.externalDeltaUnits)}</strong> u</div>
                    <div>Weighted pipeline: <strong className="text-ink">+{formatUnits(selectedProduct.pipeline.weightedUnits)}</strong> u</div>
                    <div className="mt-1 border-t border-line pt-1 text-xs font-bold text-ink">
                      Combined {horizon}-day outlook: {formatUnits(selectedProduct.combinedUnits)} u
                      {selectedProduct.recommendedOrderQty !== null && selectedProduct.recommendedOrderQty > 0
                        ? ` · Suggest order: ${selectedProduct.recommendedOrderQty} u`
                        : ''}
                    </div>
                  </div>
                  <p className="text-copy">{selectedProduct.riskReason}</p>
                  {selectedProduct.externalDrivers.length > 0 && (
                    <div className="space-y-1 border-t border-line pt-2">
                      <div className="text-[11px] font-semibold text-ink">Applied External Factors</div>
                      {selectedProduct.externalDrivers.map((d) => (
                        <div key={d.id} className="flex items-center justify-between gap-2 text-[11px] text-copy">
                          <span className="truncate">{d.title}</span>
                          <span className={`shrink-0 font-bold tabular-nums ${d.impactPct > 0 ? 'text-success-dark' : d.impactPct < 0 ? 'text-danger' : 'text-muted'}`}>
                            {formatSignedPct(d.impactPct)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {matchingOpportunities.length > 0 && (
                    <div className="space-y-1 border-t border-line pt-2">
                      <div className="text-[11px] font-semibold text-ink">Related Saved Opportunities</div>
                      {matchingOpportunities.slice(0, 3).map((op) => (
                        <div key={op.id} className="text-[11px] text-copy">
                          <span className="font-medium text-ink">{op.title}</span> · {op.organization}
                          {op.deadline ? ` (due ${op.deadline})` : ''}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}
        </div>
      )}

      {breakdownTab === 'categories' && (
        <div className="space-y-4">
          <div className="amu-section-band overflow-x-auto rounded-xl">
            <table className="compact-list w-full text-left text-xs">
              <thead className="border-b border-edge bg-brand-soft text-xs text-ink">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Category</th>
                  <th className="px-3 py-2.5 text-right font-semibold">SKUs</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Sold (12m)</th>
                  <th className="px-3 py-2.5 font-semibold">Trend</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Internal</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Pipeline</th>
                  <th className="px-3 py-2.5 text-right font-semibold">External</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Combined</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Net Stock</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Order Qty</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {categoryPage.pageItems.map((cat) => (
                  <tr key={cat.category}>
                    <td className="px-4 py-2.5 font-semibold text-ink">{cat.category}</td>
                    <td data-label="SKUs" className="px-3 py-2.5 text-right tabular-nums">{cat.productCount}</td>
                    <td data-label="Sold" className="px-3 py-2.5 text-right tabular-nums">{cat.unitsSold}</td>
                    <td data-label="Trend" className="px-3 py-2.5">{trendLabel(cat.trendDirection)}</td>
                    <td data-label="Internal" className="px-3 py-2.5 text-right tabular-nums">{formatUnits(cat.internalBaselineUnits)}</td>
                    <td data-label="Pipeline" className="px-3 py-2.5 text-right tabular-nums">
                      {cat.weightedPipelineUnits > 0 ? `+${formatUnits(cat.weightedPipelineUnits)}` : '—'}
                    </td>
                    <td data-label="External" className="px-3 py-2.5 text-right tabular-nums">
                      <span className={`font-semibold ${cat.externalImpactPct > 0 ? 'text-success-dark' : cat.externalImpactPct < 0 ? 'text-danger' : 'text-muted'}`}>
                        {formatSignedPct(cat.externalImpactPct)}
                      </span>
                    </td>
                    <td data-label="Combined" className="px-3 py-2.5 text-right font-bold tabular-nums text-ink">{formatUnits(cat.combinedUnits)}</td>
                    <td data-label="Net Stock" className="px-3 py-2.5 text-right tabular-nums">{cat.netAvailableQty}</td>
                    <td data-label="Order Qty" className="px-3 py-2.5 text-right font-semibold tabular-nums">
                      {cat.recommendedOrderQty > 0 ? cat.recommendedOrderQty : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationControls {...categoryPage} onPageChange={categoryPage.setPage} label="categories" />
        </div>
      )}
    </div>
  );
};
