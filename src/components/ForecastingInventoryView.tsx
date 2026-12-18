import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequestJson } from '../lib/firebase.ts';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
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
import {
  EmptyState,
  FilterSelect,
  KpiCard,
  PageHeader,
  PaginationControls,
  StatusBadge,
  SystemNotice,
  ViewTabs,
} from './ui/WorkspacePrimitives.tsx';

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
  const demandReviewProducts = useMemo(
    () => (analysis?.products ?? []).filter((product) => product.trendDirection !== 'stable'),
    [analysis?.products],
  );
  const demandReviewPage = usePaginatedItems(demandReviewProducts, 8);
  const categoryPage = usePaginatedItems(analysis?.categories ?? [], 10);
  const inventoryPage = usePaginatedItems(rankedInventory, 10);

  return (
    <div className="space-y-6">
      <PageHeader
        title={mode === 'forecasting' ? 'Demand Forecasting' : 'Inventory & Reordering'}
        subtitle="Evidence-led demand and stock signals from authorized records. Forecasts are advisory; inventory actions remain in Odoo."
        actions={
          <div className="flex items-center gap-2 text-sm text-slate-700">
            <span>Forecast horizon</span>
            <FilterSelect
              label="Forecast horizon"
              value={String(horizon)}
              onChange={(value) => setHorizon(Number(value) as ForecastHorizon)}
              options={HORIZONS.map((days) => ({ value: String(days), label: `${days} days` }))}
            />
          </div>
        }
      />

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
      {loading && <div className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-600" role="status">Loading authorized demand and inventory data…</div>}
      {!loading && !error && analysis && (
        <>
          <section aria-label={tab === 'inventory' ? 'Inventory summary' : 'Demand summary'} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {tab === 'inventory' ? (
              <>
                <KpiCard label="Positions in scope" value={analysis.summary.inventoryPositionCount} subtext="Authorized inventory snapshot records" />
                <KpiCard label="Potential shortages" value={analysis.summary.potentialShortageCount} subtext="Observed stock or recorded policy triggers" tone="danger" />
                <KpiCard label="Slow-moving" value={analysis.summary.slowMovingCount} subtext="No sale observed for 90+ days where history supports it" tone="warning" />
                <KpiCard label="High stock cover" value={analysis.summary.highStockCoverCount} subtext="Recorded maximum or supported cover threshold" tone="warning" />
              </>
            ) : (
              <>
                <KpiCard label="Products in scope" value={analysis.summary.productCount} subtext="Authorized catalog and sales scope" />
                <KpiCard label="Forecastable products" value={analysis.summary.forecastableProductCount} subtext={`At least six contiguous months · ${horizon}-day horizon`} tone="info" />
                <KpiCard label="Rising demand" value={analysis.summary.increasingDemandProductCount} subtext="Products with sufficient trend evidence" />
                <KpiCard label="Insufficient history" value={analysis.summary.insufficientHistoryProductCount} subtext="Forecast withheld rather than inferred" tone="warning" />
              </>
            )}
          </section>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <ViewTabs
              label="Demand and inventory views"
              activeId={tab}
              onChange={setTab}
              items={[
                { id: 'products', label: 'Product demand' },
                { id: 'categories', label: 'Category demand' },
                { id: 'inventory', label: 'Inventory attention' },
              ]}
            />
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
                          <Legend />
                          <Area dataKey="actual" name="Observed units" type="monotone" stroke="#1d4ed8" fill="#dbeafe" connectNulls={false} />
                          <Line dataKey="backtest" name="Backtest forecast" type="monotone" stroke="#d97706" strokeDasharray="4 4" connectNulls={false} />
                        </ComposedChart>
                      </ResponsiveContainer>
                    ) : <EmptyState title="History unavailable">No valid dated sales are available for this product.</EmptyState>}
                  </div>
                  <p className="mt-2 text-xs text-slate-500">
                    The line compares observed monthly units with historical backtest forecasts. The {horizon}-day outlook is an aggregate estimate, not a month-by-month plan.
                  </p>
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
                <div className="divide-y divide-slate-100">
                  {demandReviewPage.pageItems.map((product) => (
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
                  {demandReviewProducts.length === 0 && (
                    <EmptyState title="No demand trend to review">No increasing or declining product trends can be established from the available history.</EmptyState>
                  )}
                </div>
                <PaginationControls
                  page={demandReviewPage.page}
                  pageCount={demandReviewPage.pageCount}
                  pageSize={demandReviewPage.pageSize}
                  totalItems={demandReviewPage.totalItems}
                  onPageChange={demandReviewPage.setPage}
                  label="products"
                />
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
                    {categoryPage.pageItems.map((category) => (
                      <tr key={category.category}>
                        <td className="px-4 py-3 font-medium">{category.category}</td>
                        <td className="px-4 py-3 text-right">{category.productCount}</td>
                        <td className="px-4 py-3 text-right">{category.unitsSold}</td>
                        <td className="px-4 py-3">{trendLabel(category.trendDirection)}</td>
                        <td className="px-4 py-3 text-right">{forecastTitle(category)}</td>
                        <td className="px-4 py-3">{reliabilityLabel(category.reliability)}</td>
                      </tr>
                    ))}
                    {analysis.categories.length === 0 && (
                      <tr><td colSpan={6}><EmptyState title="No category data">No authorized category demand records are available.</EmptyState></td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <PaginationControls
                page={categoryPage.page}
                pageCount={categoryPage.pageCount}
                pageSize={categoryPage.pageSize}
                totalItems={categoryPage.totalItems}
                onPageChange={categoryPage.setPage}
                label="categories"
              />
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
                    {inventoryPage.pageItems.map((position) => (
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
                          <StatusBadge tone={
                            position.status === 'potential-shortage'
                              ? 'danger'
                              : position.status === 'slow-moving' || position.status === 'high-stock-cover'
                                ? 'warning'
                                : position.status === 'insufficient-data'
                                  ? 'neutral'
                                  : position.status === 'rising-demand'
                                    ? 'info'
                                    : 'success'
                          }>
                            {statusLabel(position.status)}
                          </StatusBadge>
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
              <PaginationControls
                page={inventoryPage.page}
                pageCount={inventoryPage.pageCount}
                pageSize={inventoryPage.pageSize}
                totalItems={inventoryPage.totalItems}
                onPageChange={inventoryPage.setPage}
                label="inventory positions"
              />
            </section>
          )}
        </>
      )}
    </div>
  );
};
