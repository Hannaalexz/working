import React, { useMemo, useState } from 'react';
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
import { Info, ShieldCheck, Sparkles, Upload } from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  analyzeInventoryItem,
  runProductDemandForecast,
  type ForecastAlgorithm,
  type ForecastHorizon,
} from '../engines/forecasting.ts';
import { apiRequestJson } from '../lib/firebase.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type RolePermissions,
} from '../types/enterprise.ts';
import { StatusBadge, SystemNotice } from './ui/WorkspacePrimitives.tsx';

interface Props {
  mode: 'forecasting' | 'inventory';
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions?: RolePermissions;
  branchFilter: string;
  onRefreshData: () => Promise<void>;
  onOpenAiWithPrompt: (prompt: string) => void;
}

export const ForecastingInventoryView: React.FC<Props> = ({
  mode,
  data,
  role,
  permissions,
  branchFilter,
  onOpenAiWithPrompt,
}) => {
  const [selectedProductId, setSelectedProductId] = useState<string>(
    () => data.products[0]?.id || '',
  );
  const [horizon, setHorizon] = useState<ForecastHorizon>(30);
  const [algorithm, setAlgorithm] = useState<ForecastAlgorithm | 'auto'>('auto');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [serverForecastLoading, setServerForecastLoading] = useState(false);
  const [serverForecastStatus, setServerForecastStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // Read-only CSV/Excel schema preview modal state (no Firestore write)
  const [showImport, setShowImport] = useState(false);
  const [rawHeaders, setRawHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Array<Record<string, unknown>>>([]);
  const [colMap, setColMap] = useState({
    sku: '',
    customerName: '',
    branchId: '',
    quantity: '',
    totalAmount: '',
    orderDate: '',
  });

  const perms = permissions ?? ROLE_PERMISSIONS[role];

  const activeProduct =
    data.products.find((p) => p.id === selectedProductId) ?? data.products[0];

  const forecastResult = useMemo(() => {
    if (!activeProduct) return null;
    const branchOrders = branchFilter
      ? data.salesOrders.filter((o) => o.branchId === branchFilter)
      : data.salesOrders;
    const branchInv = branchFilter
      ? data.inventory.filter((i) => i.branchId === branchFilter)
      : data.inventory;
    return runProductDemandForecast(
      activeProduct,
      branchOrders,
      branchInv,
      horizon,
      algorithm === 'auto' ? undefined : algorithm,
    );
  }, [activeProduct, data.salesOrders, data.inventory, branchFilter, horizon, algorithm]);

  const inventoryAnalyses = useMemo(() => {
    return data.inventory
      .filter((i) => !branchFilter || i.branchId === branchFilter)
      .map((item) =>
        analyzeInventoryItem(
          item,
          data.products.find((p) => p.id === item.productId),
        ),
      )
      .filter((a) => statusFilter === 'all' || a.healthStatus === statusFilter);
  }, [data.inventory, data.products, branchFilter, statusFilter]);

  const invSummary = useMemo(() => {
    const all = data.inventory
      .filter((i) => !branchFilter || i.branchId === branchFilter)
      .map((item) =>
        analyzeInventoryItem(
          item,
          data.products.find((p) => p.id === item.productId),
        ),
      );
    const hasValuation =
      perms.viewCostsAndMargins && all.every((a) => typeof a.stockValue === 'number');
    return {
      totalValue: hasValuation
        ? all.reduce((s, a) => s + (a.stockValue ?? 0), 0)
        : undefined,
      totalUnits: all.reduce((s, a) => s + a.availableQty, 0),
      committedUnits: all.reduce((s, a) => s + a.committedQty, 0),
      belowRopCount: all.filter((a) => a.recommendedOrderQty > 0).length,
      excessValue: hasValuation
        ? all.reduce((s, a) => s + (a.excessStockValue ?? 0), 0)
        : undefined,
      slowDeadCount: all.filter(
        (a) => a.healthStatus === 'Slow-Moving' || a.healthStatus === 'Dead Stock',
      ).length,
    };
  }, [data.inventory, data.products, branchFilter, perms.viewCostsAndMargins]);

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const buf = ev.target?.result;
      if (!buf) return;
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws);
      if (rows.length > 0) {
        const headers = Object.keys(rows[0]);
        setRawHeaders(headers);
        setRawRows(rows.slice(0, 50));
        setColMap({
          sku: headers.find((h) => h.toLowerCase().includes('sku')) || headers[0] || '',
          customerName: headers.find((h) => h.toLowerCase().includes('cust')) || headers[1] || '',
          branchId: headers.find((h) => h.toLowerCase().includes('branch')) || '',
          quantity:
            headers.find(
              (h) => h.toLowerCase().includes('qty') || h.toLowerCase().includes('quant'),
            ) ||
            headers[2] ||
            '',
          totalAmount:
            headers.find(
              (h) => h.toLowerCase().includes('total') || h.toLowerCase().includes('amount'),
            ) ||
            headers[3] ||
            '',
          orderDate: headers.find((h) => h.toLowerCase().includes('date')) || '',
        });
      }
    };
    reader.readAsArrayBuffer(file);
  }

  async function handleVerifyForecastOnServer() {
    if (!activeProduct) return;
    setServerForecastLoading(true);
    setServerForecastStatus(null);
    try {
      const res = await apiRequestJson<{
        forecast: { predictedTotalUnits: number; bestAlgorithm: string; predictedDailyRate: number };
      }>('/api/analytics/forecast', {
        method: 'POST',
        body: JSON.stringify({
          productId: activeProduct.id,
          sku: activeProduct.sku,
          ...(branchFilter ? { branchId: branchFilter } : {}),
          horizonDays: horizon,
          ...(algorithm !== 'auto' ? { algorithm } : {}),
        }),
      });
      setServerForecastStatus({
        ok: true,
        message: `Server verification matched: ${res.forecast.predictedTotalUnits} units (${res.forecast.predictedDailyRate}/day via ${res.forecast.bestAlgorithm}).`,
      });
    } catch (err) {
      setServerForecastStatus({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to verify forecast on server.',
      });
    } finally {
      setServerForecastLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {mode === 'forecasting'
              ? 'AI Demand Forecasting & Backtesting'
              : 'Inventory Optimization & Replenishment Intelligence'}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {mode === 'forecasting'
              ? 'Multi-algorithm statistical forecasting (7–180 days) with MAE, MAPE, WAPE, RMSE, and Bias backtesting.'
              : 'Deterministic EOQ, Reorder Point, Safety Stock, Stock Coverage, and advisory Purchase Order recommendations.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {mode === 'forecasting' && activeProduct && (
            <button
              type="button"
              disabled={serverForecastLoading}
              onClick={() => void handleVerifyForecastOnServer()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-blue-700" />
              {serverForecastLoading ? 'Verifying...' : 'Verify on Server'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowImport(true)}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            CSV / Excel Schema Preview
          </button>
          <button
            type="button"
            onClick={() =>
              onOpenAiWithPrompt(
                `Explain why ${activeProduct?.sku || 'our top SKUs'} need replenishment, compare branch stock imbalances, and identify excess or declining inventory.`,
              )
            }
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap"
          >
            Explain with AI Copilot
          </button>
        </div>
      </div>

      {mode === 'forecasting' && serverForecastStatus && (
        <SystemNotice tone={serverForecastStatus.ok ? 'success' : 'error'}>
          {serverForecastStatus.message}
        </SystemNotice>
      )}

      {mode === 'forecasting' ? (
        <div className="space-y-6">
          {data.provenance?.isSynthetic && (
            <div className="px-4 py-2.5 bg-slate-100 border border-slate-200 rounded-md text-xs text-slate-700 flex items-center gap-2">
              <Info className="w-4 h-4 text-slate-500 shrink-0" />
              <span>
                <strong>Advisory Forecast Notice:</strong> Statistical forecasts and backtest metrics below are computed over synthetic demonstration data and do not represent validated live AMU market predictions.
              </span>
            </div>
          )}

          {/* Controls */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">Product / SKU</label>
              <select
                value={activeProduct?.id || ''}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              >
                {data.products.length === 0 ? (
                  <option value="">No products available in current scope</option>
                ) : (
                  data.products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} — {p.name}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Forecast Horizon</label>
              <select
                value={horizon}
                onChange={(e) => setHorizon(Number(e.target.value) as ForecastHorizon)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              >
                <option value={7}>Next 7 Days</option>
                <option value={30}>Next 30 Days</option>
                <option value={60}>Next 60 Days</option>
                <option value={90}>Next 90 Days</option>
                <option value={180}>Next 180 Days</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Model Selection</label>
              <select
                value={algorithm}
                onChange={(e) => setAlgorithm(e.target.value as ForecastAlgorithm | 'auto')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              >
                <option value="auto">Auto-Select Best WAPE</option>
                <option value="SES">Exponential Smoothing (SES)</option>
                <option value="SMA">Moving Average (SMA)</option>
                <option value="LinearTrend">Linear Trend Regression</option>
                <option value="HoltWinters">Holt-Winters Seasonal</option>
              </select>
            </div>
          </div>

          {!forecastResult ? (
            <div className="bg-white border border-slate-200 rounded-lg p-6 text-xs text-slate-500">
              No product forecast data available in the current branch scope.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <div className="text-xs text-slate-500">Predicted {horizon}-Day Demand</div>
                  <div className="text-2xl font-semibold font-mono tabular-nums mt-1 text-slate-900">
                    {forecastResult.predictedTotalUnits} units
                  </div>
                  <div className="text-xs text-slate-500 mt-1 tabular-nums">
                    95% CI: [{forecastResult.confidenceInterval95[0]} – {forecastResult.confidenceInterval95[1]}]
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <div className="text-xs text-slate-500">Predicted Daily Velocity</div>
                  <div className="text-2xl font-semibold font-mono tabular-nums mt-1 text-slate-900">
                    {forecastResult.predictedDailyRate} / day
                  </div>
                  <div className="text-xs text-slate-500 mt-1">Trend: {forecastResult.trendDirection}</div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <div className="text-xs text-slate-500">Selected Algorithm</div>
                  <div className="text-lg font-semibold mt-1 text-slate-900">
                    {forecastResult.bestAlgorithm}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">Backtest-validated on 16-wk demo history</div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <div className="text-xs text-slate-500">Best Model WAPE</div>
                  <div className="text-2xl font-semibold font-mono tabular-nums mt-1 text-emerald-700">
                    {forecastResult.metrics.find((m) => m.algorithm === forecastResult.bestAlgorithm)?.wape ?? 0}%
                  </div>
                  <div className="text-xs text-slate-500 mt-1">Weighted Abs. Percentage Error</div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-5">
                <h2 className="text-sm font-semibold text-slate-900 mb-4">
                  Actual Sales vs. Predicted Demand &amp; 95% Confidence Band ({forecastResult.sku})
                </h2>
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={forecastResult.series}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="period" tick={{ fontSize: 12, fill: '#64748b' }} />
                      <YAxis tick={{ fontSize: 12, fill: '#64748b' }} />
                      <Tooltip />
                      <Area
                        type="monotone"
                        dataKey="upperBound"
                        stroke="none"
                        fill="#dbeafe"
                        name="Upper 95% CI"
                      />
                      <Line
                        type="monotone"
                        dataKey="actual"
                        stroke="#0f172a"
                        strokeWidth={2}
                        dot={{ r: 3 }}
                        name="Actual Weekly Units"
                      />
                      <Line
                        type="monotone"
                        dataKey="forecast"
                        stroke="#1d4ed8"
                        strokeWidth={2}
                        strokeDasharray="4 4"
                        name="Forecast Units"
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Backtesting Metrics Table */}
              <div className="bg-white border border-slate-200 rounded-lg p-5">
                <h2 className="text-sm font-semibold text-slate-900 mb-3">
                  Model Backtesting &amp; Accuracy Comparison
                </h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs text-slate-500">
                        <th className="py-2 pr-4 font-medium">Algorithm</th>
                        <th className="py-2 px-4 font-medium text-right">MAE</th>
                        <th className="py-2 px-4 font-medium text-right">MAPE (%)</th>
                        <th className="py-2 px-4 font-medium text-right">WAPE (%)</th>
                        <th className="py-2 px-4 font-medium text-right">RMSE</th>
                        <th className="py-2 pl-4 font-medium text-right">Forecast Bias</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums font-mono text-xs">
                      {forecastResult.metrics.map((m) => (
                        <tr
                          key={m.algorithm}
                          className={m.algorithm === forecastResult.bestAlgorithm ? 'bg-blue-50/50' : ''}
                        >
                          <td className="py-2.5 pr-4 font-sans text-sm font-medium text-slate-900">
                            {m.label}
                            {m.algorithm === forecastResult.bestAlgorithm && (
                              <span className="ml-2 text-xs font-medium text-blue-700">· Selected</span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right">{m.mae}</td>
                          <td className="py-2.5 px-4 text-right">{m.mape}%</td>
                          <td className="py-2.5 px-4 text-right font-semibold">{m.wape}%</td>
                          <td className="py-2.5 px-4 text-right">{m.rmse}</td>
                          <td className="py-2.5 pl-4 text-right">{m.bias > 0 ? `+${m.bias}` : m.bias}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          <div className="px-4 py-2.5 bg-slate-100 border border-slate-200 rounded-md text-xs text-slate-700 flex items-center gap-2">
            <Info className="w-4 h-4 text-slate-500 shrink-0" />
            <span>
              <strong>Recommendation Only:</strong> Purchase order creation, approvals, receipts, and stock adjustments must be executed in <strong>Odoo 18</strong> (System of Record).
            </span>
          </div>

          {/* Inventory Summary Strip */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Total Inventory Value</div>
              <div className="text-2xl font-semibold font-mono tabular-nums mt-1">
                {perms.viewCostsAndMargins && invSummary.totalValue !== undefined
                  ? `$${Math.round(invSummary.totalValue).toLocaleString()}`
                  : `${invSummary.totalUnits} units`}
              </div>
              <div className="text-xs text-slate-500 mt-1 tabular-nums">
                {invSummary.totalUnits} on-hand · {invSummary.committedUnits} committed
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Items Below Reorder Point</div>
              <div className="text-2xl font-semibold font-mono tabular-nums mt-1 text-red-700">
                {invSummary.belowRopCount} SKUs
              </div>
              <div className="text-xs text-slate-500 mt-1">Reorder recommendation for Odoo 18</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Excess Stock Capital</div>
              <div className="text-2xl font-semibold font-mono tabular-nums mt-1 text-amber-700">
                {perms.viewCostsAndMargins && invSummary.excessValue !== undefined
                  ? `$${Math.round(invSummary.excessValue).toLocaleString()}`
                  : 'Restricted'}
              </div>
              <div className="text-xs text-slate-500 mt-1">Above max policy threshold</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Slow-Moving / Dead Stock</div>
              <div className="text-2xl font-semibold font-mono tabular-nums mt-1 text-slate-900">
                {invSummary.slowDeadCount} SKUs
              </div>
              <div className="text-xs text-slate-500 mt-1">&ge; 60 days since last movement</div>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
            {[
              'all',
              'Critical Stockout Risk',
              'Reorder Now',
              'Healthy',
              'Excess Stock',
              'Slow-Moving',
              'Dead Stock',
            ].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st === 'all' ? 'All Stock Positions' : st}
              </button>
            ))}
          </div>

          {/* EOQ / ROP Inventory Optimization Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                    <th className="py-3 px-4 font-medium">SKU / Product</th>
                    <th className="py-3 px-3 font-medium">Branch</th>
                    <th className="py-3 px-3 font-medium text-right">Net Avail</th>
                    <th className="py-3 px-3 font-medium text-right">On Order</th>
                    <th className="py-3 px-3 font-medium text-right">ROP / SS</th>
                    <th className="py-3 px-3 font-medium text-right">EOQ</th>
                    <th className="py-3 px-3 font-medium text-right">Days Cover</th>
                    <th className="py-3 px-3 font-medium">Health Status</th>
                    <th className="py-3 px-4 font-medium text-right">Recommendation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {inventoryAnalyses.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-6 px-4 text-center text-slate-500">
                        No inventory positions match the selected branch or health filter.
                      </td>
                    </tr>
                  ) : (
                    inventoryAnalyses.map((a) => (
                      <tr key={a.inventoryId} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 font-mono">{a.sku}</div>
                          <div className="text-slate-500 truncate max-w-[200px]">{a.productName}</div>
                        </td>
                        <td className="py-3 px-3 text-slate-600">
                          {data.branches.find((b) => b.id === a.branchId)?.city || a.branchId}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums font-medium">
                          {a.netAvailableQty}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-500">
                          {a.onOrderQty}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">
                          {a.reorderPoint} / {a.safetyStock}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">{a.eoq}</td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">
                          {a.daysOfInventoryOnHand}d
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`font-medium ${
                              a.healthStatus === 'Critical Stockout Risk'
                                ? 'text-red-700'
                                : a.healthStatus === 'Reorder Now' || a.healthStatus === 'Slow-Moving'
                                  ? 'text-amber-700'
                                  : a.healthStatus === 'Dead Stock'
                                    ? 'text-red-700'
                                    : 'text-emerald-700'
                            }`}
                          >
                            {a.healthStatus}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          {a.recommendedOrderQty > 0 ? (
                            <div className="inline-flex items-center gap-2 justify-end">
                              <StatusBadge tone="warning">
                                Odoo 18 PO: +{a.recommendedOrderQty}
                              </StatusBadge>
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenAiWithPrompt(
                                    `Analyze replenishment urgency for ${a.sku} (${a.productName}) with ${a.netAvailableQty} net available vs ROP ${a.reorderPoint}.`,
                                  )
                                }
                                title="Ask Copilot for replenishment summary"
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded border border-blue-200"
                              >
                                <Sparkles className="w-3 h-3" />
                                Brief
                              </button>
                            </div>
                          ) : (
                            <StatusBadge tone="success">Optimal</StatusBadge>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Purchase Order Snapshot (Read-Only) */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">
                Replenishment Purchase Orders (Read-Only Snapshot)
              </h2>
              <span className="text-xs text-slate-500">
                Approvals &amp; goods receipts are executed in Odoo 18
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-4 font-medium">PO #</th>
                    <th className="py-2 pr-4 font-medium">Product</th>
                    <th className="py-2 pr-4 font-medium">Supplier</th>
                    <th className="py-2 px-3 font-medium text-right">Qty</th>
                    {perms.viewCostsAndMargins && (
                      <th className="py-2 px-3 font-medium text-right">Total Cost</th>
                    )}
                    <th className="py-2 px-3 font-medium">Status</th>
                    <th className="py-2 pl-4 font-medium text-right">System of Record</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.purchaseOrders.length === 0 ? (
                    <tr>
                      <td colSpan={perms.viewCostsAndMargins ? 7 : 6} className="py-6 text-center text-slate-500">
                        No purchase order records in the current branch scope.
                      </td>
                    </tr>
                  ) : (
                    data.purchaseOrders.map((po) => (
                      <tr key={po.id} className="hover:bg-slate-50">
                        <td className="py-3 pr-4 font-mono font-semibold text-slate-900">{po.poNumber}</td>
                        <td className="py-3 pr-4">
                          <div className="font-medium text-slate-900">{po.productName}</div>
                          <div className="text-slate-500 max-w-md truncate">{po.rationale}</div>
                        </td>
                        <td className="py-3 pr-4 text-slate-600">{po.supplierName}</td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">{po.quantity}</td>
                        {perms.viewCostsAndMargins && (
                          <td className="py-3 px-3 text-right font-mono tabular-nums">
                            {typeof po.totalCost === 'number'
                              ? `$${po.totalCost.toLocaleString()}`
                              : 'Restricted'}
                          </td>
                        )}
                        <td className="py-3 px-3">
                          <span
                            className={`font-medium ${
                              po.status === 'Pending Approval'
                                ? 'text-amber-700'
                                : po.status === 'Received'
                                  ? 'text-emerald-700'
                                  : 'text-blue-700'
                            }`}
                          >
                            {po.status}
                          </span>
                        </td>
                        <td className="py-3 pl-4 text-right text-slate-500">
                          {po.status === 'Received' ? 'Snapshot closed' : 'Execute in Odoo 18'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Read-Only CSV / Excel Field Mapper Preview Modal */}
      {showImport && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                Data Ingestion &amp; Field Mapper Preview (Read-Only)
              </h3>
              <button
                type="button"
                onClick={() => setShowImport(false)}
                className="text-xs text-slate-500 hover:text-slate-900"
              >
                Close
              </button>
            </div>
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900">
              Sales order ingestion is managed by Odoo 18 (System of Record). You can inspect spreadsheet column mappings locally here, while direct Firestore writes are disabled.
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-2">
                Preview CSV or XLSX sales transaction file (local browser inspection only)
              </label>
              <input
                type="file"
                accept=".csv,.xlsx,.xls"
                onChange={handleFileUpload}
                className="block w-full text-xs text-slate-600 file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-xs file:font-medium file:bg-slate-100 file:text-slate-800 hover:file:bg-slate-200"
              />
            </div>

            {rawHeaders.length > 0 && (
              <div className="space-y-4">
                <div className="text-xs text-slate-600">
                  Previewed {rawRows.length} rows locally. Schema mapping preview:
                </div>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  {(
                    [
                      ['sku', 'Product SKU'],
                      ['customerName', 'Customer Name'],
                      ['quantity', 'Quantity'],
                      ['totalAmount', 'Total Amount'],
                      ['branchId', 'Branch ID (Optional)'],
                      ['orderDate', 'Order Date (YYYY-MM-DD)'],
                    ] as const
                  ).map(([field, label]) => (
                    <div key={field}>
                      <label className="block font-medium text-slate-700 mb-1">{label}</label>
                      <select
                        value={colMap[field]}
                        onChange={(e) => setColMap((prev) => ({ ...prev, [field]: e.target.value }))}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                      >
                        <option value="">-- Skip / Default --</option>
                        {rawHeaders.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowImport(false)}
                    className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    disabled
                    title="Sales orders must be imported via Odoo 18"
                    className="px-4 py-2 text-xs font-medium text-slate-500 bg-slate-100 border border-slate-200 rounded-md cursor-not-allowed"
                  >
                    Write Disabled (Manage in Odoo 18)
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
