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
import { Check, PackagePlus, Upload } from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  analyzeInventoryItem,
  runProductDemandForecast,
  type ForecastAlgorithm,
  type ForecastHorizon,
} from '../engines/forecasting.ts';
import { auth } from '../lib/firebase.ts';
import {
  makeId,
  saveDocumentWithTimestamps,
  saveImmutableDoc,
  type WorkspaceDataset,
  writeAuditLog,
} from '../services/enterpriseData.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type PurchaseOrderStatus,
} from '../types/enterprise.ts';

interface Props {
  mode: 'forecasting' | 'inventory';
  data: WorkspaceDataset;
  role: EnterpriseRole;
  branchFilter: string;
  onRefreshData: () => Promise<void>;
  onOpenAiWithPrompt: (prompt: string) => void;
}

export const ForecastingInventoryView: React.FC<Props> = ({
  mode,
  data,
  role,
  branchFilter,
  onRefreshData,
  onOpenAiWithPrompt,
}) => {
  const [selectedProductId, setSelectedProductId] = useState<string>(
    () => data.products[0]?.id || '',
  );
  const [horizon, setHorizon] = useState<ForecastHorizon>(30);
  const [algorithm, setAlgorithm] = useState<ForecastAlgorithm | 'auto'>('auto');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  // CSV/Excel Data Import & Field Mapper Modal state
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
  const [importing, setImporting] = useState(false);

  const perms = ROLE_PERMISSIONS[role];
  const uid = auth.currentUser?.uid || '';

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
    return {
      totalValue: all.reduce((s, a) => s + a.stockValue, 0),
      totalUnits: all.reduce((s, a) => s + a.availableQty, 0),
      committedUnits: all.reduce((s, a) => s + a.committedQty, 0),
      belowRopCount: all.filter((a) => a.recommendedOrderQty > 0).length,
      excessValue: all.reduce((s, a) => s + a.excessStockValue, 0),
      slowDeadCount: all.filter(
        (a) => a.healthStatus === 'Slow-Moving' || a.healthStatus === 'Dead Stock',
      ).length,
    };
  }, [data.inventory, data.products, branchFilter]);

  async function handleCreateReorderPo(analysis: ReturnType<typeof analyzeInventoryItem>) {
    if (!perms.manageInventory && !perms.approvePurchaseOrders) {
      setError(`Role ${role} does not have permission to initiate purchase orders.`);
      return;
    }
    const prod = data.products.find((p) => p.id === analysis.productId);
    if (!prod) return;
    setBusyId(analysis.inventoryId);
    setError('');
    setFeedback('');
    try {
      const id = makeId('po');
      const poNumber = `PO-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 899))}`;
      const qty = Math.max(analysis.recommendedOrderQty, analysis.eoq);
      await saveDocumentWithTimestamps(
        'purchaseOrders',
        id,
        {
          id,
          poNumber,
          productId: prod.id,
          sku: prod.sku,
          productName: prod.name,
          branchId: analysis.branchId,
          supplierName: prod.supplierName,
          quantity: qty,
          unitCost: prod.costPrice,
          totalCost: Math.round(qty * prod.costPrice * 100) / 100,
          status: 'Pending Approval',
          rationale: `Net available (${analysis.netAvailableQty}) covers ${analysis.daysOfInventoryOnHand} days vs ROP ${analysis.reorderPoint} & EOQ ${analysis.eoq}.`,
          requestedByUid: uid,
        },
        true,
      );
      await writeAuditLog({
        actorRole: role,
        action: 'CREATE_PURCHASE_ORDER',
        entityType: 'PurchaseOrder',
        entityId: id,
        summary: `Initiated ${poNumber} for ${qty} × ${prod.sku} (${analysis.branchId}).`,
      });
      setFeedback(`Purchase Order ${poNumber} created in Pending Approval status.`);
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to initiate PO.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleAdvancePo(poId: string, nextStatus: PurchaseOrderStatus) {
    if (!perms.approvePurchaseOrders) {
      setError(`Role ${role} cannot approve or advance purchase orders.`);
      return;
    }
    const po = data.purchaseOrders.find((p) => p.id === poId);
    if (!po) return;
    setBusyId(poId);
    setError('');
    setFeedback('');
    try {
      await saveDocumentWithTimestamps(
        'purchaseOrders',
        poId,
        {
          status: nextStatus,
          approvedByUid: uid,
        },
        false,
      );

      // When PO is Received, update live branch inventory quantity
      if (nextStatus === 'Received') {
        const inv = data.inventory.find(
          (i) => i.productId === po.productId && i.branchId === po.branchId,
        );
        if (inv) {
          await saveDocumentWithTimestamps(
            'inventory',
            inv.id,
            {
              availableQty: inv.availableQty + po.quantity,
              onOrderQty: Math.max(0, inv.onOrderQty - po.quantity),
              updatedBy: uid,
            },
            false,
          );
        }
      }

      await writeAuditLog({
        actorRole: role,
        action: `PO_STATUS_${nextStatus.toUpperCase()}`,
        entityType: 'PurchaseOrder',
        entityId: poId,
        summary: `Transitioned ${po.poNumber} to ${nextStatus}.`,
      });
      setFeedback(`${po.poNumber} updated to ${nextStatus}.`);
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update purchase order.');
    } finally {
      setBusyId(null);
    }
  }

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
          quantity: headers.find((h) => h.toLowerCase().includes('qty') || h.toLowerCase().includes('quant')) || headers[2] || '',
          totalAmount: headers.find((h) => h.toLowerCase().includes('total') || h.toLowerCase().includes('amount')) || headers[3] || '',
          orderDate: headers.find((h) => h.toLowerCase().includes('date')) || '',
        });
      }
    };
    reader.readAsArrayBuffer(file);
  }

  async function handleCommitMappedImport() {
    if (rawRows.length === 0) return;
    setImporting(true);
    setError('');
    try {
      let importedCount = 0;
      for (const row of rawRows.slice(0, 20)) {
        const skuVal = String(row[colMap.sku] ?? '').trim();
        const prod = data.products.find((p) => p.sku.toLowerCase() === skuVal.toLowerCase()) ?? data.products[0];
        if (!prod) continue;
        const qty = Math.max(1, Math.round(Number(row[colMap.quantity] ?? 1)) || 1);
        const total = Math.max(0, Number(row[colMap.totalAmount] ?? prod.sellingPrice * qty)) || prod.sellingPrice * qty;
        const custName = String(row[colMap.customerName] ?? 'Imported Enterprise Account').slice(0, 120);
        const cust = data.customers.find((c) => c.name.toLowerCase() === custName.toLowerCase()) ?? data.customers[0];
        const id = makeId('ord');
        await saveImmutableDoc('salesOrders', id, {
          id,
          orderNumber: `IMP-${Date.now().toString().slice(-6)}-${importedCount}`,
          customerId: cust?.id || 'cust_imported',
          customerName: custName,
          branchId: String(row[colMap.branchId] || branchFilter || data.branches[0]?.id || 'branch_addis_hq'),
          productId: prod.id,
          sku: prod.sku,
          quantity: qty,
          totalAmount: Math.round(total * 100) / 100,
          orderDate: String(row[colMap.orderDate] || new Date().toISOString().slice(0, 10)).slice(0, 10),
          createdByUid: uid,
        });
        importedCount++;
      }
      await writeAuditLog({
        actorRole: role,
        action: 'IMPORT_SALES_TRANSACTIONS',
        entityType: 'SalesOrder',
        entityId: 'csv_excel_batch',
        summary: `Imported ${importedCount} historical sales order rows via field mapper.`,
      });
      setShowImport(false);
      setRawRows([]);
      setFeedback(`Imported ${importedCount} historical transaction records into forecasting dataset.`);
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import mapped rows.');
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {mode === 'forecasting' ? 'AI Demand Forecasting & Backtesting' : 'Inventory Optimization & Procurement'}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {mode === 'forecasting'
              ? 'Multi-algorithm statistical forecasting (7–180 days) with MAE, MAPE, WAPE, RMSE, and Bias backtesting.'
              : 'Deterministic EOQ, Reorder Point, Safety Stock, Stock Coverage, and authorized Purchase Order workflows.'}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setShowImport(true)}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            Import CSV / Excel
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

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-800">
          {feedback}
        </div>
      )}

      {mode === 'forecasting' ? (
        <div className="space-y-6">
          {/* Controls */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">Product / SKU</label>
              <select
                value={activeProduct?.id || ''}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              >
                {data.products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} — {p.name}
                  </option>
                ))}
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

          {forecastResult && (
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
                  <div className="text-xs text-slate-500 mt-1">Backtest-validated on 16-wk history</div>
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
          {/* Inventory Summary Strip */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Total Inventory Value</div>
              <div className="text-2xl font-semibold font-mono tabular-nums mt-1">
                {perms.viewCostsAndMargins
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
              <div className="text-xs text-slate-500 mt-1">Requires PO or branch transfer</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs text-slate-500">Excess Stock Capital</div>
              <div className="text-2xl font-semibold font-mono tabular-nums mt-1 text-amber-700">
                {perms.viewCostsAndMargins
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
                    <th className="py-3 px-4 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {inventoryAnalyses.map((a) => (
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
                          <button
                            type="button"
                            disabled={busyId === a.inventoryId}
                            onClick={() => handleCreateReorderPo(a)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 whitespace-nowrap"
                          >
                            <PackagePlus className="w-3.5 h-3.5" />
                            Order {a.recommendedOrderQty}
                          </button>
                        ) : (
                          <span className="text-slate-400">Optimal</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Purchase Order Replenishment Queue */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">
              Replenishment Purchase Orders &amp; Approval Queue
            </h2>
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
                    <th className="py-2 pl-4 font-medium text-right">Workflow Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.purchaseOrders.map((po) => (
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
                          ${po.totalCost.toLocaleString()}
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
                      <td className="py-3 pl-4 text-right space-x-2">
                        {po.status === 'Pending Approval' && perms.approvePurchaseOrders && (
                          <button
                            type="button"
                            disabled={busyId === po.id}
                            onClick={() => handleAdvancePo(po.id, 'Approved')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                          >
                            <Check className="w-3 h-3" />
                            Approve
                          </button>
                        )}
                        {po.status === 'Approved' && perms.approvePurchaseOrders && (
                          <button
                            type="button"
                            disabled={busyId === po.id}
                            onClick={() => handleAdvancePo(po.id, 'Ordered')}
                            className="px-2.5 py-1 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
                          >
                            Mark Ordered
                          </button>
                        )}
                        {po.status === 'Ordered' && perms.approvePurchaseOrders && (
                          <button
                            type="button"
                            disabled={busyId === po.id}
                            onClick={() => handleAdvancePo(po.id, 'Received')}
                            className="px-2.5 py-1 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md"
                          >
                            Receive into Stock
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* CSV / Excel Import & Field Mapper Modal */}
      {showImport && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                Data Ingestion &amp; Field Mapper (CSV / Excel)
              </h3>
              <button
                type="button"
                onClick={() => setShowImport(false)}
                className="text-xs text-slate-500 hover:text-slate-900"
              >
                Close
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-2">
                Select CSV or XLSX sales transaction file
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
                  Detected {rawRows.length} rows. Map imported columns to standard schema:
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
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={importing}
                    onClick={handleCommitMappedImport}
                    className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50"
                  >
                    {importing ? 'Persisting...' : 'Import Mapped Transactions'}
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
