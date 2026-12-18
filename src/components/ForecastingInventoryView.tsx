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
import { Sparkles } from 'lucide-react';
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
  defaultHorizon?: ForecastHorizon;
  onOpenAiWithPrompt?: (prompt: string) => void;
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

export const ForecastingInventoryView: React.FC<Props> = ({
  mode,
  data,
  branchFilter,
  defaultHorizon = 30,
  onOpenAiWithPrompt,
}) => {
  const [horizon, setHorizon] = useState<ForecastHorizon>(defaultHorizon);
  const [tab, setTab] = useState<DashboardTab>(mode === 'inventory' ? 'inventory' : 'products');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [analysis, setAnalysis] = useState<DemandInventoryIntelligence | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setHorizon(defaultHorizon);
  }, [defaultHorizon]);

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

  const scopedPurchaseOrders = useMemo(
    () =>
      data.purchaseOrders.filter(
        (po) => !branchFilter || branchFilter === 'all' || po.branchId === branchFilter,
      ),
    [data.purchaseOrders, branchFilter],
  );
  const scopedGoodsReceipts = useMemo(
    () =>
      (data.goodsReceipts ?? []).filter(
        (gr) => !branchFilter || branchFilter === 'all' || gr.branchId === branchFilter,
      ),
    [data.goodsReceipts, branchFilter],
  );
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
        title={mode === 'forecasting' ? 'Demand Forecasting' : 'Inventory & Stock Health'}
        subtitle={mode === 'forecasting'
          ? 'See which products are trending up or down and get demand outlooks for planning.'
          : 'Review stock levels, spot potential shortages, and identify slow-moving items.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
            <span>Forecast horizon</span>
            <FilterSelect
              label="Forecast horizon"
              value={String(horizon)}
              onChange={(value) => setHorizon(Number(value) as ForecastHorizon)}
              options={HORIZONS.map((days) => ({ value: String(days), label: `${days} days` }))}
            />
            {onOpenAiWithPrompt && (
              <button
                type="button"
                onClick={() =>
                  onOpenAiWithPrompt(
                    mode === 'forecasting'
                      ? `Summarize ${horizon}-day product demand trends, highlight rising or declining SKUs, and note any forecasts withheld due to insufficient history.`
                      : `Review current inventory stock health${branchFilter && branchFilter !== 'all' ? ` for branch ${branchFilter}` : ''}, highlight potential shortages and slow-moving items, and explain data gaps.`,
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-2 text-xs font-medium text-white hover:bg-blue-800"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Ask AMU
              </button>
            )}
          </div>
        }
      />

      {analysis?.provenance?.isSynthetic && (
        <SystemNotice tone="info">Demo data — not real AMU demand or stock figures.</SystemNotice>
      )}
      {analysis?.provenance?.partialDataset && (
        <SystemNotice tone="warning">Partial data — some forecasts may be withheld due to incomplete history.</SystemNotice>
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
      {loading && <div className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-500" role="status">Loading data…</div>}
      {!loading && !error && analysis && (
        <>
          <section aria-label={tab === 'inventory' ? 'Inventory summary' : 'Demand summary'} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {tab === 'inventory' ? (
              <>
                <KpiCard label="Positions tracked" value={analysis.summary.inventoryPositionCount} />
                <KpiCard label="Potential shortages" value={analysis.summary.potentialShortageCount} tone="danger" />
                <KpiCard label="Slow-moving items" value={analysis.summary.slowMovingCount} tone="warning" />
                <KpiCard label="High stock cover" value={analysis.summary.highStockCoverCount} tone="warning" />
              </>
            ) : (
              <>
                <KpiCard label="Products analyzed" value={analysis.summary.productCount} />
                <KpiCard label="Forecastable" value={analysis.summary.forecastableProductCount} tone="info" subtext={`${horizon}-day horizon`} />
                <KpiCard label="Rising demand" value={analysis.summary.increasingDemandProductCount} />
                <KpiCard label="Not enough history" value={analysis.summary.insufficientHistoryProductCount} tone="warning" />
              </>
            )}
          </section>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <ViewTabs
              label="Views"
              activeId={tab}
              onChange={setTab}
              items={[
                { id: 'products', label: 'Product Demand' },
                { id: 'categories', label: 'By Category' },
                { id: 'inventory', label: 'Stock Health' },
              ]}
            />
            <span className="text-xs text-slate-400">
              As of {analysis.referenceDate}
            </span>
          </div>

          {tab === 'products' && (
            <section className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(300px,0.7fr)]">
              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <label className="block text-xs font-medium text-slate-500 mb-1" htmlFor="demand-product-select">Select Product</label>
                  <select
                    id="demand-product-select"
                    value={selectedProduct?.productId ?? ''}
                    onChange={(event) => setSelectedProductId(event.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                  >
                    {analysis.products.map((product) => (
                      <option key={product.productId} value={product.productId}>{product.sku} — {product.productName}</option>
                    ))}
                  </select>
                  {selectedProduct && (
                    <div className="mt-4 grid gap-3 sm:grid-cols-3">
                      <div className="rounded-lg bg-slate-50 p-3"><p className="text-[11px] text-slate-400 uppercase tracking-wide">Trend</p><p className="mt-1 text-sm font-semibold text-slate-900">{trendLabel(selectedProduct.trendDirection)}</p></div>
                      <div className="rounded-lg bg-slate-50 p-3"><p className="text-[11px] text-slate-400 uppercase tracking-wide">{horizon}-day outlook</p><p className="mt-1 text-sm font-semibold text-slate-900">{forecastTitle(selectedProduct)}</p></div>
                      <div className="rounded-lg bg-slate-50 p-3"><p className="text-[11px] text-slate-400 uppercase tracking-wide">Reliability</p><p className="mt-1 text-sm font-semibold text-slate-900">{reliabilityLabel(selectedProduct.reliability)}</p></div>
                    </div>
                  )}
                  {selectedProduct && (
                    <p className="mt-3 text-xs leading-relaxed text-slate-500">{selectedProduct.reliabilityExplanation}</p>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <h2 className="text-sm font-semibold text-slate-900">Monthly Sales History</h2>
                  <p className="mt-0.5 mb-4 text-xs text-slate-400">Actual units sold each month. Gaps indicate missing data.</p>
                  <div className="h-64">
                    {chartData.length ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart data={chartData}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                          <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                          <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0' }} />
                          <Legend />
                          <Area dataKey="actual" name="Actual units" type="monotone" stroke="#3b82f6" fill="#dbeafe" connectNulls={false} />
                          <Line dataKey="backtest" name="Backtest" type="monotone" stroke="#f59e0b" strokeDasharray="4 4" connectNulls={false} />
                        </ComposedChart>
                      </ResponsiveContainer>
                    ) : <EmptyState title="No history">No dated sales records found for this product.</EmptyState>}
                  </div>
                  {selectedProduct?.backtest && (
                    <div className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-400">
                      Backtest MAE: {selectedProduct.backtest.meanAbsoluteError} units
                      {selectedProduct.backtest.weightedAbsolutePercentageError !== null && ` · WAPE ${selectedProduct.backtest.weightedAbsolutePercentageError}%`}
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="text-sm font-semibold text-slate-900">Products to Review</h2>
                <p className="mb-3 mt-0.5 text-xs text-slate-400">Trending up or down based on recent history.</p>
                <div className="divide-y divide-slate-100">
                  {demandReviewPage.pageItems.map((product) => (
                    <button
                      key={product.productId}
                      type="button"
                      onClick={() => setSelectedProductId(product.productId)}
                      className="flex w-full items-start justify-between gap-3 py-3 px-2 text-left hover:bg-slate-50 rounded-md transition-colors"
                    >
                      <span>
                        <span className="block text-sm font-medium text-slate-900">{product.sku}</span>
                        <span className="block text-xs text-slate-400">{product.productName}</span>
                      </span>
                      <span className="whitespace-nowrap text-xs font-medium text-slate-600">{trendLabel(product.trendDirection)}</span>
                    </button>
                  ))}
                  {demandReviewProducts.length === 0 && (
                    <EmptyState title="Nothing to flag">No significant trends in available history.</EmptyState>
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
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 font-medium">Category</th>
                      <th className="px-4 py-3 text-right font-medium">Products</th>
                      <th className="px-4 py-3 text-right font-medium">Units Sold</th>
                      <th className="px-4 py-3 font-medium">Trend</th>
                      <th className="px-4 py-3 text-right font-medium">{horizon}-day Outlook</th>
                      <th className="px-4 py-3 font-medium">Reliability</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {categoryPage.pageItems.map((category) => (
                      <tr key={category.category} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-medium text-slate-900">{category.category}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{category.productCount}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{category.unitsSold}</td>
                        <td className="px-4 py-3">{trendLabel(category.trendDirection)}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{forecastTitle(category)}</td>
                        <td className="px-4 py-3">{reliabilityLabel(category.reliability)}</td>
                      </tr>
                    ))}
                    {analysis.categories.length === 0 && (
                      <tr><td colSpan={6}><EmptyState title="No category data">No demand data available.</EmptyState></td></tr>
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
                <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-sm">
                  <label className="text-xs font-medium text-slate-500" htmlFor="demand-category-select">Category details</label>
                  <select
                    id="demand-category-select"
                    value={selectedCategoryAnalysis.category}
                    onChange={(event) => setSelectedCategory(event.target.value)}
                    className="ml-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm"
                  >
                    {analysis.categories.map((category) => <option key={category.category}>{category.category}</option>)}
                  </select>
                  <p className="mt-3 text-xs text-slate-500 leading-relaxed">{selectedCategoryAnalysis.reliabilityExplanation}</p>
                </div>
              )}
            </section>
          )}

          {tab === 'inventory' && (
            <section className="space-y-4">
              <SystemNotice tone="info">
                Stock positions shown are from recorded data only. Place orders in Odoo.
              </SystemNotice>
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
                <table className="w-full min-w-[980px] text-left text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 font-medium">Product</th>
                      <th className="px-4 py-3 font-medium">Branch</th>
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
              {(scopedPurchaseOrders.length > 0 || scopedGoodsReceipts.length > 0) && (
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                      Purchase Orders ({scopedPurchaseOrders.length})
                    </h3>
                    {scopedPurchaseOrders.length === 0 ? (
                      <p className="text-xs text-slate-500">No purchase order lines in scope.</p>
                    ) : (
                      <div className="divide-y divide-slate-100 text-xs">
                        {scopedPurchaseOrders.slice(0, 6).map((po) => (
                          <div key={po.id} className="py-2 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 truncate">{po.poNumber} · {po.productName}</div>
                              <div className="text-slate-500 truncate">{po.supplierName} · Qty {po.quantity}</div>
                            </div>
                            <StatusBadge tone={po.status === 'Received' ? 'success' : po.status === 'Ordered' ? 'info' : 'neutral'}>
                              {po.status}
                            </StatusBadge>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                      Goods Receipts ({scopedGoodsReceipts.length})
                    </h3>
                    {scopedGoodsReceipts.length === 0 ? (
                      <p className="text-xs text-slate-500">No stock.picking receipt records in scope.</p>
                    ) : (
                      <div className="divide-y divide-slate-100 text-xs">
                        {scopedGoodsReceipts.slice(0, 6).map((gr) => (
                          <div key={gr.id} className="py-2.5 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-medium text-slate-900 truncate">
                                  {gr.name}{gr.origin ? ` (${gr.origin})` : ''}
                                </div>
                                <div className="text-slate-500 truncate">
                                  {gr.sourceLocation} → {gr.destinationLocation}
                                  {gr.dateDone || gr.scheduledDate ? ` · ${gr.dateDone || gr.scheduledDate}` : ''}
                                  {gr.totalReceivedQty !== undefined ? ` · Total received: ${gr.totalReceivedQty}` : ''}
                                </div>
                              </div>
                              <StatusBadge tone={gr.state === 'done' ? 'success' : 'neutral'}>
                                {gr.state}
                              </StatusBadge>
                            </div>
                            {gr.receiptLines && gr.receiptLines.length > 0 && (
                              <ul className="space-y-0.5 pl-2 border-l border-slate-200 text-[11px] text-slate-600">
                                {gr.receiptLines.slice(0, 4).map((line, idx) => (
                                  <li key={`${gr.id}_line_${idx}`} className="truncate">
                                    <span className="font-mono text-slate-700">{line.sku || line.productId || 'SKU'}</span>
                                    {' · '}
                                    {line.productName || 'Item'}
                                    {' — '}
                                    Received {line.receivedQty}
                                    {line.demandQty !== undefined ? ` / Demand ${line.demandQty}` : ''}
                                  </li>
                                ))}
                                {gr.receiptLines.length > 4 && (
                                  <li className="text-slate-400">+{gr.receiptLines.length - 4} more receipt line(s)</li>
                                )}
                              </ul>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
};
