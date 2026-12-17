import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Boxes, CircleHelp } from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import type {
  CategoryDemandAnalysis,
  DemandInventoryIntelligence,
  DemandReliability,
  DemandTrend,
  ForecastHorizon,
  InventoryAttentionStatus,
  ProductDemandAnalysis,
} from '../engines/forecasting.ts';
import { SystemNotice } from './ui/WorkspacePrimitives.tsx';

interface Props {
  mode: 'forecasting' | 'inventory';
  data: WorkspaceDataset;
  branchFilter: string;
}

type DashboardTab = 'products' | 'categories' | 'inventory';

const HORIZONS: ForecastHorizon[] = [7, 30, 60, 90, 180];

function reliabilityLabel(reliability: DemandReliability): string {
  if (reliability === 'high') return 'High';
  if (reliability === 'moderate') return 'Moderate';
  if (reliability === 'limited') return 'Limited';
  return 'Insufficient';
}

function trendLabel(trend: DemandTrend): string {
  if (trend === 'increasing') return 'Increasing';
  if (trend === 'declining') return 'Declining';
  if (trend === 'stable') return 'Stable';
  return 'Insufficient history';
}

function statusLabel(status: InventoryAttentionStatus): string {
  const labels: Record<InventoryAttentionStatus, string> = {
    'potential-shortage': 'Potential shortage',
    'slow-moving': 'Slow-moving',
    'high-stock-cover': 'High stock cover',
    'rising-demand': 'Rising demand',
    'declining-demand': 'Declining demand',
    monitor: 'Monitor',
    'insufficient-data': 'Insufficient data',
  };
  return labels[status];
}

function statusTone(status: InventoryAttentionStatus): string {
  if (status === 'potential-shortage') return 'bg-red-100 text-red-800';
  if (status === 'slow-moving' || status === 'high-stock-cover') return 'bg-amber-100 text-amber-800';
  if (status === 'rising-demand') return 'bg-blue-100 text-blue-800';
  if (status === 'insufficient-data') return 'bg-slate-100 text-slate-700';
  return 'bg-emerald-100 text-emerald-800';
}

function forecastTitle(result: ProductDemandAnalysis | CategoryDemandAnalysis): string {
  return result.predictedTotalUnits === null
    ? 'No dependable forecast'
    : `${result.predictedTotalUnits} units`;
}

export const ForecastingInventoryView: React.FC<Props> = ({ mode, data, branchFilter }) => {
  const [horizon, setHorizon] = useState<ForecastHorizon>(30);
  const [tab, setTab] = useState<DashboardTab>(mode === 'inventory' ? 'inventory' : 'products');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [analysis, setAnalysis] = useState<DemandInventoryIntelligence | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTab(mode === 'inventory' ? 'inventory' : 'products');
  }, [mode]);

  useEffect(() => {
    let active = true;
    const query = new URLSearchParams({ horizonDays: String(horizon) });
    if (branchFilter && branchFilter !== 'all') query.set('branchId', branchFilter);
    setLoading(true);
    setError(null);
    apiRequestJson<DemandInventoryIntelligence>(
      `/api/analytics/demand-inventory?${query.toString()}`,
      { method: 'GET' },
    )
      .then((response) => {
        if (active) setAnalysis(response);
      })
      .catch((requestError: unknown) => {
        if (active) {
          setError(
            requestError instanceof Error
              ? requestError.message
              : 'Unable to load authorized demand and inventory intelligence.',
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [branchFilter, horizon]);

  const selectedProduct =
    analysis?.products.find((product) => product.productId === selectedProductId) ??
    analysis?.products[0];
  const selectedCategoryAnalysis =
    analysis?.categories.find((category) => category.category === selectedCategory) ??
    analysis?.categories[0];
  const availableBranches = useMemo(
    () => new Map(data.branches.map((branch) => [branch.id, branch.city || branch.name])),
    [data.branches],
  );
  const chartData = useMemo(() => {
    const backtestByPeriod = new Map(
      (selectedProduct?.backtest?.observations ?? []).map((point) => [point.period, point.forecast]),
    );
    return (selectedProduct?.monthlyHistory ?? []).map((point) => ({
      period: point.period,
      actual: point.actual,
      backtest: backtestByPeriod.get(point.period),
    }));
  }, [selectedProduct]);
  const rankedInventory = useMemo(() => {
    const priority: Record<InventoryAttentionStatus, number> = {
      'potential-shortage': 0,
      'slow-moving': 1,
      'high-stock-cover': 2,
      'rising-demand': 3,
      'declining-demand': 4,
      'insufficient-data': 5,
      monitor: 6,
    };
    return [...(analysis?.inventoryPositions ?? [])].sort(
      (left, right) => priority[left.status] - priority[right.status] ||
        (left.daysOfCover ?? Number.MAX_SAFE_INTEGER) - (right.daysOfCover ?? Number.MAX_SAFE_INTEGER),
    );
  }, [analysis?.inventoryPositions]);

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {mode === 'forecasting' ? 'Demand & Forecast Intelligence' : 'Inventory Decision Dashboard'}
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">
            Evidence-led product demand, stock exposure, and data sufficiency. Forecasts and actions are advisory; operational inventory changes remain in Odoo.
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          Forecast horizon
          <select
            value={horizon}
            onChange={(event) => setHorizon(Number(event.target.value) as ForecastHorizon)}
            className="rounded-md border border-slate-300 bg-white px-3 py-2"
          >
            {HORIZONS.map((days) => <option key={days} value={days}>{days} days</option>)}
          </select>
        </label>
      </header>

      {analysis?.provenance?.isSynthetic && (
        <SystemNotice tone="info">
          Synthetic demonstration data — figures are not validated AMU demand or stock predictions.
        </SystemNotice>
      )}
      {analysis?.provenance?.partialDataset && (
        <SystemNotice tone="warning">
          The authorized source dataset is partial. Forecasts requiring complete monthly history are withheld.
        </SystemNotice>
      )}
      {analysis?.provenance?.mappingWarnings && analysis.provenance.mappingWarnings.length > 0 && (
        <details className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
          <summary className="cursor-pointer font-medium">Data quality and mapping warnings</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {analysis.provenance.mappingWarnings.map((warning, index) => (
              <li key={`${index}:${warning}`}>{warning}</li>
            ))}
          </ul>
        </details>
      )}
      {error && <SystemNotice tone="error">{error}</SystemNotice>}
      {loading && <div className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-600">Loading authorized demand and inventory data…</div>}
      {!loading && !error && analysis && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <Kpi label="Rising demand" value={analysis.summary.increasingDemandProductCount} detail="Products with sufficient 6-month trend evidence" icon={<ArrowUpRight className="h-4 w-4" />} />
            <Kpi label="Potential shortages" value={analysis.summary.potentialShortageCount} detail="Zero available stock or known policy/lead-time trigger" icon={<AlertTriangle className="h-4 w-4" />} />
            <Kpi label="Slow-moving" value={analysis.summary.slowMovingCount} detail="Stock on hand and no sale observed for 90+ days" icon={<ArrowDownRight className="h-4 w-4" />} />
            <Kpi label="Forecastable products" value={analysis.summary.forecastableProductCount} detail={`At least 6 contiguous months; ${horizon}-day horizon`} icon={<Boxes className="h-4 w-4" />} />
            <Kpi label="Insufficient history" value={analysis.summary.insufficientHistoryProductCount} detail="Forecast withheld rather than estimated from assumed demand" icon={<CircleHelp className="h-4 w-4" />} />
          </div>

          <div className="flex flex-wrap gap-2 border-b border-slate-200">
            {([
              ['products', 'Product demand'],
              ['categories', 'Category demand'],
              ['inventory', 'Inventory attention'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`border-b-2 px-3 py-2 text-sm font-medium ${tab === id ? 'border-blue-700 text-blue-800' : 'border-transparent text-slate-600 hover:text-slate-900'}`}
              >
                {label}
              </button>
            ))}
            <span className="ml-auto self-center text-xs text-slate-500">
              As of {analysis.referenceDate} · {analysis.provenance?.label ?? 'Source provenance unavailable'}
            </span>
          </div>

          {tab === 'products' && (
            <section className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(300px,0.7fr)]">
              <div className="space-y-4">
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <label className="block text-xs font-medium text-slate-600" htmlFor="demand-product-select">Product</label>
                  <select
                    id="demand-product-select"
                    value={selectedProduct?.productId ?? ''}
                    onChange={(event) => setSelectedProductId(event.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {analysis.products.map((product) => (
                      <option key={product.productId} value={product.productId}>{product.sku} — {product.productName}</option>
                    ))}
                  </select>
                  {selectedProduct && (
                    <div className="mt-4 grid gap-3 sm:grid-cols-3">
                      <div><p className="text-xs text-slate-500">Trend</p><p className="mt-1 font-semibold">{trendLabel(selectedProduct.trendDirection)}</p></div>
                      <div><p className="text-xs text-slate-500">{horizon}-day demand outlook</p><p className="mt-1 font-semibold">{forecastTitle(selectedProduct)}</p></div>
                      <div><p className="text-xs text-slate-500">Forecast reliability</p><p className="mt-1 font-semibold">{reliabilityLabel(selectedProduct.reliability)}</p></div>
                    </div>
                  )}
                  {selectedProduct && (
                    <p className="mt-3 text-xs leading-relaxed text-slate-600">
                      {selectedProduct.reliabilityExplanation}
                      {selectedProduct.forecastMethod ? ` Method: ${selectedProduct.forecastMethod}.` : ''}
                    </p>
                  )}
                  {selectedProduct && (
                    <p className="mt-1 text-xs text-slate-500">
                      Seasonality: {selectedProduct.seasonality === 'possible-recurring-pattern'
                        ? 'possible recurring monthly pattern detected across three annual cycles'
                        : selectedProduct.seasonality === 'no-recurring-pattern-observed'
                          ? 'not detected across three annual cycles'
                          : 'not assessed; at least 36 contiguous months are required'}
                      {selectedProduct.missingPeriods.length > 0
                        ? ` · Missing months: ${selectedProduct.missingPeriods.join(', ')}`
                        : ''}
                    </p>
                  )}
                </div>

                <div className="rounded-lg border border-slate-200 bg-white p-5">
                  <h2 className="text-sm font-semibold text-slate-900">Observed monthly units and rolling backtest</h2>
                  <p className="mt-1 text-xs text-slate-500">Missing months are shown as gaps and are never silently filled.</p>
                  <div className="mt-3 h-72">
                    {chartData.length ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart data={chartData}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                          <XAxis dataKey="period" tick={{ fontSize: 11 }} />
                          <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                          <Tooltip />
                          <Area dataKey="actual" name="Observed units" type="monotone" stroke="#1d4ed8" fill="#dbeafe" connectNulls={false} />
                          <Line dataKey="backtest" name="Backtest forecast" type="monotone" stroke="#d97706" strokeDasharray="4 4" connectNulls={false} />
                        </ComposedChart>
                      </ResponsiveContainer>
                    ) : <EmptyState>No valid dated sales are available for this product.</EmptyState>}
                  </div>
                  {selectedProduct?.backtest && (
                    <div className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-600">
                      Recent backtest: MAE {selectedProduct.backtest.meanAbsoluteError} units
                      {selectedProduct.backtest.weightedAbsolutePercentageError === null
                        ? ' · WAPE unavailable because actual units were zero'
                        : ` · WAPE ${selectedProduct.backtest.weightedAbsolutePercentageError}%`}
                      {' · '}compared {selectedProduct.backtest.observations.length} held-out month(s)
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-white p-5">
                <h2 className="text-sm font-semibold text-slate-900">Products requiring a demand review</h2>
                <p className="mb-3 mt-1 text-xs text-slate-500">Trend needs six contiguous observed months.</p>
                <div className="max-h-[34rem] divide-y divide-slate-100 overflow-y-auto">
                  {analysis.products.filter((product) => product.trendDirection !== 'stable').map((product) => (
                    <button
                      key={product.productId}
                      type="button"
                      onClick={() => setSelectedProductId(product.productId)}
                      className="flex w-full items-start justify-between gap-3 py-3 text-left hover:bg-slate-50"
                    >
                      <span>
                        <span className="block text-sm font-medium text-slate-900">{product.sku}</span>
                        <span className="block text-xs text-slate-500">{product.productName}</span>
                      </span>
                      <span className="whitespace-nowrap text-xs font-medium text-slate-700">{trendLabel(product.trendDirection)}</span>
                    </button>
                  ))}
                  {analysis.products.every((product) => product.trendDirection === 'stable') && (
                    <EmptyState>No increasing or declining product trends can be established from the available history.</EmptyState>
                  )}
                </div>
              </div>
            </section>
          )}

          {tab === 'categories' && (
            <section className="space-y-4">
              <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Category</th>
                      <th className="px-4 py-3 text-right">Catalog products</th>
                      <th className="px-4 py-3 text-right">Observed units</th>
                      <th className="px-4 py-3">Trend</th>
                      <th className="px-4 py-3 text-right">{horizon}-day outlook</th>
                      <th className="px-4 py-3">Reliability</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {analysis.categories.map((category) => (
                      <tr key={category.category}>
                        <td className="px-4 py-3 font-medium">{category.category}</td>
                        <td className="px-4 py-3 text-right">{category.productCount}</td>
                        <td className="px-4 py-3 text-right">{category.unitsSold}</td>
                        <td className="px-4 py-3">{trendLabel(category.trendDirection)}</td>
                        <td className="px-4 py-3 text-right">{forecastTitle(category)}</td>
                        <td className="px-4 py-3">{reliabilityLabel(category.reliability)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {selectedCategoryAnalysis && (
                <div className="rounded-lg border border-slate-200 bg-white p-4 text-sm">
                  <label className="text-xs font-medium text-slate-600" htmlFor="demand-category-select">Category explanation</label>
                  <select
                    id="demand-category-select"
                    value={selectedCategoryAnalysis.category}
                    onChange={(event) => setSelectedCategory(event.target.value)}
                    className="ml-3 rounded-md border border-slate-300 bg-white px-3 py-2"
                  >
                    {analysis.categories.map((category) => <option key={category.category}>{category.category}</option>)}
                  </select>
                  <p className="mt-3 text-xs text-slate-600">{selectedCategoryAnalysis.reliabilityExplanation}</p>
                </div>
              )}
            </section>
          )}

          {tab === 'inventory' && (
            <section className="space-y-3">
              <SystemNotice tone="info">
                No purchase quantities, inventory valuation, or supplier assumptions are generated. Shortage alerts use observed stock, recorded policy thresholds, and measured lead times only.
              </SystemNotice>
              <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                <table className="w-full min-w-[980px] text-left text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Product / category</th>
                      <th className="px-4 py-3">Branch</th>
                      <th className="px-4 py-3 text-right">Available / committed / on order</th>
                      <th className="px-4 py-3 text-right">90-day sales rate</th>
                      <th className="px-4 py-3 text-right">Stock cover</th>
                      <th className="px-4 py-3">Decision signal</th>
                      <th className="px-4 py-3">Evidence / missing information</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rankedInventory.map((position) => (
                      <tr key={position.inventoryId} className="align-top">
                        <td className="px-4 py-3">
                          <div className="font-medium">{position.sku}</div>
                          <div className="text-xs text-slate-500">{position.productName} · {position.category ?? 'Category unavailable'}</div>
                        </td>
                        <td className="px-4 py-3 text-xs">{availableBranches.get(position.branchId) ?? position.branchId}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{position.availableQty} / {position.committedQty} / {position.onOrderQty}</td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {position.dailySalesVelocity === null
                            ? 'Unavailable'
                            : `${position.dailySalesVelocity} / day`}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {position.daysOfCover === null ? 'Unavailable' : `${position.daysOfCover} days`}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex rounded-full px-2 py-1 text-xs font-medium ${statusTone(position.status)}`}>
                            {statusLabel(position.status)}
                          </span>
                          <div className="mt-1 text-xs text-slate-500">{reliabilityLabel(position.reliability)} evidence</div>
                        </td>
                        <td className="max-w-md px-4 py-3 text-xs leading-relaxed text-slate-600">
                          <p>{position.reason}</p>
                          {position.missingInformation.length > 0 && (
                            <p className="mt-1 text-amber-800">Missing: {position.missingInformation.join(' ')}</p>
                          )}
                        </td>
                      </tr>
                    ))}
                    {rankedInventory.length === 0 && (
                      <tr><td colSpan={7}><EmptyState>No authorized inventory positions are available.</EmptyState></td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
};

function Kpi({
  label,
  value,
  detail,
  icon,
}: {
  label: string;
  value: number;
  detail: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex items-center justify-between text-xs text-slate-600">
        {label}<span className="text-slate-400">{icon}</span>
      </div>
      <div className="mt-2 text-2xl font-semibold tabular-nums text-slate-900">{value}</div>
      <p className="mt-1 text-xs text-slate-500">{detail}</p>
    </div>
  );
}

function EmptyState({ children }: { children: React.ReactNode }) {
  return <div className="p-5 text-sm text-slate-500">{children}</div>;
}
