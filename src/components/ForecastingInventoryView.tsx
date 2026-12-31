import { InventoryWarranties } from './InventoryWarranties.tsx';
import { ImportStockPanel } from './ImportStockPanel.tsx';
import { InventoryMovementsPanel } from './InventoryMovementsPanel.tsx';
import { ForecastWorkbenchPanel } from './ForecastWorkbenchPanel.tsx';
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
import { ArrowRight, Boxes, AlertTriangle, FileSpreadsheet, History, PackagePlus, TrendingUp, Warehouse, Sparkles, X } from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import { getDepartmentLabel } from '../lib/departments.ts';
import { toast } from './ui/ToastProvider.tsx';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import type { NavigationKey } from '../navigation.ts';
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
  SearchField,
  KpiCard,
  LoadingPanel,
  PageHeader,
  PaginationControls,
  StatusBadge,
  SystemNotice,
  ViewTabs,
} from './ui/WorkspacePrimitives.tsx';

export type InventorySection = 'overview' | 'availability' | 'warehouse' | 'risks' | 'movements' | 'forecast' | 'warranty';

interface Props {
  mode: 'forecasting' | 'inventory';
  section?: InventorySection;
  hideTabs?: boolean;
  onSelectSection?: (key: NavigationKey) => void;
  data: WorkspaceDataset;
  branchFilter: string;
  defaultHorizon?: ForecastHorizon;
  canManageInventory?: boolean;
  onRefreshData?: () => Promise<void> | void;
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
    'high-stock-cover': 'Excess supply',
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
  section,
  hideTabs = false,
  onSelectSection,
  data,
  branchFilter,
  defaultHorizon = 30,
  canManageInventory = false,
  onRefreshData,
  onOpenAiWithPrompt,
}) => {
  const initialSection: InventorySection =
    section && section !== 'overview'
      ? section
      : mode === 'forecasting'
        ? 'forecast'
        : 'availability';
  const [workspaceSection, setWorkspaceSection] = useState<InventorySection>(initialSection);
  const effectiveSection: InventorySection =
    workspaceSection === 'overview' ? 'availability' : workspaceSection;
  const [horizon, setHorizon] = useState<ForecastHorizon>(defaultHorizon);
  const [tab, setTab] = useState<DashboardTab>(
    initialSection === 'forecast' ? 'products' : 'inventory',
  );
  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedWarehouseId, setSelectedWarehouseId] = useState('all');
  const [analysis, setAnalysis] = useState<DemandInventoryIntelligence | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [analysisRefreshKey, setAnalysisRefreshKey] = useState(0);

  // Stock update drawer state
  const [stockFormOpen, setStockFormOpen] = useState(false);
  const [stockSku, setStockSku] = useState('');
  const [stockBranchId, setStockBranchId] = useState('');
  const [stockMode, setStockMode] = useState<'add' | 'set' | 'subtract'>('add');
  const [stockDeltaInput, setStockDeltaInput] = useState('');
  const [stockAvailableInput, setStockAvailableInput] = useState('0');
  const [stockCommittedInput, setStockCommittedInput] = useState('0');
  const [stockOnOrderInput, setStockOnOrderInput] = useState('0');
  const [stockNote, setStockNote] = useState('');
  const [stockSaving, setStockSaving] = useState(false);
  const [stockFormError, setStockFormError] = useState('');
  const [importStockOpen, setImportStockOpen] = useState(false);

  useEffect(() => {
    setHorizon(defaultHorizon);
  }, [defaultHorizon]);

  useEffect(() => {
    if (section && section !== 'overview') {
      setWorkspaceSection(section);
    } else if (mode === 'forecasting') {
      setWorkspaceSection('forecast');
    }
  }, [section, mode]);

  useEffect(() => {
    if (effectiveSection === 'forecast') {
      setTab((prev) => (prev === 'categories' ? 'categories' : 'products'));
    } else {
      setTab('inventory');
    }
  }, [effectiveSection]);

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
  }, [branchFilter, horizon, analysisRefreshKey]);
  const [stockSearch, setStockSearch] = useState('');
  useEffect(() => {
    setSelectedWarehouseId('all');
    setStockSearch('');
  }, [branchFilter]);
  const orderBranch = effectiveSection === 'warehouse' && selectedWarehouseId !== 'all'
    ? selectedWarehouseId : branchFilter;

  const scopedPurchaseOrders = useMemo(
    () =>
      data.purchaseOrders.filter(
        (po) => !orderBranch || orderBranch === 'all' || po.branchId === orderBranch,
      ),
    [data.purchaseOrders, orderBranch],
  );
  const scopedGoodsReceipts = useMemo(
    () =>
      (data.goodsReceipts ?? []).filter(
        (gr) => !orderBranch || orderBranch === 'all' || gr.branchId === orderBranch,
      ),
    [data.goodsReceipts, orderBranch],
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
  const demandReviewPage = usePaginatedItems(demandReviewProducts, 6);
  const categoryPage = usePaginatedItems(analysis?.categories ?? [], 6);
  const riskInventory = useMemo(
    () =>
      rankedInventory.filter((p) =>
        ['potential-shortage', 'slow-moving', 'high-stock-cover', 'rising-demand'].includes(p.status),
      ),
    [rankedInventory],
  );
  const warehouseInventory = useMemo(
    () =>
      selectedWarehouseId === 'all'
        ? rankedInventory
        : rankedInventory.filter((p) => p.branchId === selectedWarehouseId),
    [rankedInventory, selectedWarehouseId],
  );
  const warehouseSummary = useMemo(() => {
    const map = new Map<
      string,
      {
        branchId: string;
        branchName: string;
        positions: number;
        available: number;
        committed: number;
        onOrder: number;
        shortages: number;
      }
    >();
    for (const pos of rankedInventory) {
      const existing = map.get(pos.branchId) ?? {
        branchId: pos.branchId,
        branchName: availableBranches.get(pos.branchId) ?? pos.branchId,
        positions: 0,
        available: 0,
        committed: 0,
        onOrder: 0,
        shortages: 0,
      };
      existing.positions += 1;
      existing.available += pos.availableQty;
      existing.committed += pos.committedQty;
      existing.onOrder += pos.onOrderQty;
      if (pos.status === 'potential-shortage') existing.shortages += 1;
      map.set(pos.branchId, existing);
    }
    return Array.from(map.values());
  }, [rankedInventory, availableBranches]);
  const inventorySource =
    effectiveSection === 'risks'
      ? riskInventory
      : effectiveSection === 'warehouse'
        ? warehouseInventory
        : rankedInventory;
  const matches = useMemo(() => {
    const query = stockSearch.trim().toLowerCase();
    return query ? inventorySource.filter(item =>
      [item.productName, item.sku, item.category, availableBranches.get(item.branchId), statusLabel(item.status)]
        .join(' ').toLowerCase().includes(query)
    ) : inventorySource;
  }, [stockSearch, inventorySource, availableBranches]);
  const inventoryPage = usePaginatedItems(matches, 6);
  const orderPage = usePaginatedItems(scopedPurchaseOrders, 6);
  const receiptPage = usePaginatedItems(scopedGoodsReceipts, 6);
  const warehouse = warehouseSummary.find(w => w.branchId === selectedWarehouseId);

  const defaultStockBranchId =
    branchFilter && branchFilter !== 'all'
      ? branchFilter
      : data.branches[0]?.id ?? '';

  const currentStockLookup = useMemo(() => {
    const map = new Map<string, { availableQty: number; committedQty: number; onOrderQty: number }>();
    for (const item of data.inventory) {
      map.set(`${item.sku.trim().toUpperCase()}::${item.branchId}`, {
        availableQty: item.availableQty,
        committedQty: item.committedQty,
        onOrderQty: item.onOrderQty,
      });
    }
    return map;
  }, [data.inventory]);

  const sortedStockProducts = useMemo(
    () => [...data.products].sort((a, b) => a.name.localeCompare(b.name)),
    [data.products],
  );

  const selectedStockRecord = stockSku && stockBranchId
    ? currentStockLookup.get(`${stockSku.trim().toUpperCase()}::${stockBranchId}`) ?? {
        availableQty: 0,
        committedQty: 0,
        onOrderQty: 0,
      }
    : null;

  const previewNextAvailable = useMemo(() => {
    if (!selectedStockRecord) return null;
    if (stockMode === 'set') {
      const parsed = Number(stockAvailableInput);
      return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
    }
    const delta = Number(stockDeltaInput);
    if (!Number.isSafeInteger(delta) || delta <= 0) return null;
    return stockMode === 'add'
      ? selectedStockRecord.availableQty + delta
      : selectedStockRecord.availableQty - delta;
  }, [selectedStockRecord, stockMode, stockAvailableInput, stockDeltaInput]);

  function openStockForm(preset?: {
    sku: string;
    branchId: string;
    availableQty: number;
    committedQty: number;
    onOrderQty: number;
    mode?: 'add' | 'set' | 'subtract';
  }) {
    const nextSku = preset?.sku ?? sortedStockProducts[0]?.sku ?? '';
    const nextBranch = preset?.branchId ?? defaultStockBranchId;
    const lookup =
      preset ??
      (nextSku && nextBranch
        ? currentStockLookup.get(`${nextSku.trim().toUpperCase()}::${nextBranch}`) ?? {
            availableQty: 0,
            committedQty: 0,
            onOrderQty: 0,
          }
        : { availableQty: 0, committedQty: 0, onOrderQty: 0 });
    setStockSku(nextSku);
    setStockBranchId(nextBranch);
    setStockMode(preset?.mode ?? 'add');
    setStockDeltaInput('');
    setStockAvailableInput(String(lookup.availableQty));
    setStockCommittedInput(String(lookup.committedQty));
    setStockOnOrderInput(String(lookup.onOrderQty));
    setStockNote('');
    setStockFormError('');
    setStockFormOpen(true);
  }

  async function handleSaveStockUpdate(event: React.FormEvent) {
    event.preventDefault();
    if (stockSaving) return;
    if (!stockSku || !stockBranchId) {
      setStockFormError('Select a product and department first.');
      return;
    }
    setStockFormError('');
    setStockSaving(true);
    try {
      const payload =
        stockMode === 'set'
          ? {
              sku: stockSku,
              branchId: stockBranchId,
              mode: 'set',
              availableQty: Number(stockAvailableInput),
              committedQty: stockCommittedInput.trim() === '' ? undefined : Number(stockCommittedInput),
              onOrderQty: stockOnOrderInput.trim() === '' ? undefined : Number(stockOnOrderInput),
              note: stockNote.trim() || undefined,
            }
          : {
              sku: stockSku,
              branchId: stockBranchId,
              mode: stockMode,
              adjustmentQty: Number(stockDeltaInput),
              note: stockNote.trim() || undefined,
            };
      const updated = await apiRequestJson<{
        sku: string;
        productName: string;
        availableQty: number;
      }>('/api/catalog/inventory/update', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      toast.success(`Updated stock for ${updated.productName} (${updated.availableQty} available).`);
      setStockFormOpen(false);
      setAnalysisRefreshKey((k) => k + 1);
      if (onRefreshData) {
        await onRefreshData();
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not update stock.';
      setStockFormError(message);
      toast.error(message);
    } finally {
      setStockSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      <PageHeader
        icon={<Boxes />}
        title="Inventory & Availability"
        subtitle="How many units do we have, where are they, and what is their condition?"
        badge={analysis?.provenance?.isSynthetic ? <StatusBadge tone="warning">Sample data</StatusBadge> : undefined}
        actions={
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
            {canManageInventory && data.branches.length > 0 && effectiveSection !== 'warranty' && (
              <>
                <button
                  type="button"
                  onClick={() => { setStockFormOpen(false); setImportStockOpen(true); }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3.5 py-2 text-xs font-semibold text-ink shadow-xs transition hover:bg-mist"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-brand" />
                  Import Stock
                </button>
                <button
                  type="button"
                  onClick={() => { setImportStockOpen(false); openStockForm(); }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3.5 py-2 text-xs font-semibold text-ink shadow-xs transition hover:bg-mist"
                >
                  <PackagePlus className="h-3.5 w-3.5 text-brand" />
                  Update stock
                </button>
              </>
            )}
            {onOpenAiWithPrompt && (
              <button
                type="button"
                onClick={() =>
                  onOpenAiWithPrompt(
                    effectiveSection === 'forecast'
                      ? `Summarize ${horizon}-day product demand trends, highlight rising or declining SKUs, and note any forecasts withheld due to insufficient history.`
                      : `Review current inventory stock health${branchFilter && branchFilter !== 'all' ? ` for branch ${branchFilter}` : ''}, highlight potential shortages and slow-moving items, and explain data gaps.`,
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-brand-dark"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Ask AI
              </button>
            )}
          </div>
        }
      />

      {importStockOpen && canManageInventory && (
        <ImportStockPanel
          branches={data.branches}
          defaultBranchId={defaultStockBranchId}
          onCancel={() => setImportStockOpen(false)}
          onApplied={async () => {
            setAnalysisRefreshKey((k) => k + 1);
            if (onRefreshData) await onRefreshData();
          }}
        />
      )}

      {stockFormOpen && canManageInventory && (
        <form
          onSubmit={handleSaveStockUpdate}
          className="space-y-4 rounded-xl border border-brand-line bg-surface p-5 shadow-xs"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-ink">Update stock quantity</h2>
              <p className="mt-0.5 text-xs text-muted">
                Add incoming units, remove used or damaged units, or set an exact stock count for your department.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setStockFormOpen(false)}
              aria-label="Close stock form"
              className="rounded-lg p-1 text-muted hover:bg-mist hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {sortedStockProducts.length === 0 ? (
            <SystemNotice tone="info">
              No products exist in this department yet. Add a product under <strong>Products</strong> to set its opening stock.
            </SystemNotice>
          ) : (
            <>
              <div className="grid gap-3 text-xs font-medium text-copy sm:grid-cols-2">
                <label className="block">
                  Product
                  <select
                    required
                    value={stockSku}
                    onChange={(event) => {
                      const nextSku = event.target.value;
                      setStockSku(nextSku);
                      const rec = currentStockLookup.get(`${nextSku.trim().toUpperCase()}::${stockBranchId}`) ?? {
                        availableQty: 0,
                        committedQty: 0,
                        onOrderQty: 0,
                      };
                      setStockAvailableInput(String(rec.availableQty));
                      setStockCommittedInput(String(rec.committedQty));
                      setStockOnOrderInput(String(rec.onOrderQty));
                      setStockFormError('');
                    }}
                    className="mt-1 block w-full rounded-lg border border-edge bg-wash px-3 py-2 text-sm font-normal text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                  >
                    {sortedStockProducts.map((p) => (
                      <option key={p.id} value={p.sku}>
                        {p.name} ({p.sku})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  Department / Warehouse
                  <select
                    required
                    value={stockBranchId}
                    onChange={(event) => {
                      const nextBranch = event.target.value;
                      setStockBranchId(nextBranch);
                      const rec = currentStockLookup.get(`${stockSku.trim().toUpperCase()}::${nextBranch}`) ?? {
                        availableQty: 0,
                        committedQty: 0,
                        onOrderQty: 0,
                      };
                      setStockAvailableInput(String(rec.availableQty));
                      setStockCommittedInput(String(rec.committedQty));
                      setStockOnOrderInput(String(rec.onOrderQty));
                      setStockFormError('');
                    }}
                    className="mt-1 block w-full rounded-lg border border-edge bg-wash px-3 py-2 text-sm font-normal text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                  >
                    {data.branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {getDepartmentLabel(b.id, b.name)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { id: 'add', label: 'Add stock (+)' },
                    { id: 'set', label: 'Set exact count' },
                    { id: 'subtract', label: 'Remove stock (−)' },
                  ] as const
                ).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => {
                      setStockMode(option.id);
                      setStockFormError('');
                    }}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                      stockMode === option.id
                        ? 'border-brand bg-brand-soft text-brand-dark'
                        : 'border-edge bg-surface text-copy hover:bg-mist'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
                {selectedStockRecord && (
                  <span className="ml-auto text-xs text-muted tabular-nums">
                    Current: <strong className="text-ink">{selectedStockRecord.availableQty}</strong> available ·{' '}
                    {selectedStockRecord.committedQty} reserved · {selectedStockRecord.onOrderQty} on order
                  </span>
                )}
              </div>

              {stockMode === 'set' ? (
                <div className="grid gap-3 text-xs font-medium text-copy sm:grid-cols-3">
                  <label className="block">
                    Available units
                    <input
                      type="number"
                      required
                      min="0"
                      max="100000000"
                      step="1"
                      value={stockAvailableInput}
                      onChange={(e) => setStockAvailableInput(e.target.value)}
                      className="mt-1 block w-full rounded-lg border border-edge bg-wash px-3 py-2 text-sm font-normal text-ink tabular-nums focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                    />
                  </label>
                  <label className="block">
                    Reserved units
                    <input
                      type="number"
                      min="0"
                      max="100000000"
                      step="1"
                      value={stockCommittedInput}
                      onChange={(e) => setStockCommittedInput(e.target.value)}
                      className="mt-1 block w-full rounded-lg border border-edge bg-wash px-3 py-2 text-sm font-normal text-ink tabular-nums focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                    />
                  </label>
                  <label className="block">
                    On order units
                    <input
                      type="number"
                      min="0"
                      max="100000000"
                      step="1"
                      value={stockOnOrderInput}
                      onChange={(e) => setStockOnOrderInput(e.target.value)}
                      className="mt-1 block w-full rounded-lg border border-edge bg-wash px-3 py-2 text-sm font-normal text-ink tabular-nums focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                    />
                  </label>
                </div>
              ) : (
                <div className="grid gap-3 text-xs font-medium text-copy sm:grid-cols-2">
                  <label className="block">
                    {stockMode === 'add' ? 'Units to add' : 'Units to remove'}
                    <input
                      type="number"
                      required
                      min="1"
                      max="100000000"
                      step="1"
                      placeholder={stockMode === 'add' ? 'e.g. 25' : 'e.g. 5'}
                      value={stockDeltaInput}
                      onChange={(e) => setStockDeltaInput(e.target.value)}
                      className="mt-1 block w-full rounded-lg border border-edge bg-wash px-3 py-2 text-sm font-normal text-ink tabular-nums focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                    />
                  </label>
                  <label className="block">
                    Note <span className="font-normal text-muted">(optional)</span>
                    <input
                      type="text"
                      maxLength={240}
                      placeholder={stockMode === 'add' ? 'e.g. Shipment received' : 'e.g. Damaged units removed'}
                      value={stockNote}
                      onChange={(e) => setStockNote(e.target.value)}
                      className="mt-1 block w-full rounded-lg border border-edge bg-wash px-3 py-2 text-sm font-normal text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                    />
                  </label>
                </div>
              )}

              {stockMode === 'set' && (
                <label className="block text-xs font-medium text-copy">
                  Note <span className="font-normal text-muted">(optional)</span>
                  <input
                    type="text"
                    maxLength={240}
                    placeholder="e.g. Physical stock count"
                    value={stockNote}
                    onChange={(e) => setStockNote(e.target.value)}
                    className="mt-1 block w-full rounded-lg border border-edge bg-wash px-3 py-2 text-sm font-normal text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                  />
                </label>
              )}

              {stockFormError && (
                <p role="alert" className="text-xs font-medium text-danger">
                  {stockFormError}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                <div className="text-xs text-muted tabular-nums">
                  {selectedStockRecord && previewNextAvailable !== null ? (
                    previewNextAvailable < 0 ? (
                      <span className="font-medium text-danger">
                        Cannot remove more than {selectedStockRecord.availableQty} available units.
                      </span>
                    ) : (
                      <span>
                        Available will update: <strong className="text-ink">{selectedStockRecord.availableQty}</strong>{' '}
                        → <strong className="text-brand-dark">{previewNextAvailable}</strong>
                      </span>
                    )
                  ) : (
                    <span>Enter a quantity to preview the updated stock level.</span>
                  )}
                </div>
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <button
                    type="button"
                    disabled={stockSaving}
                    onClick={() => setStockFormOpen(false)}
                    className="rounded-lg border border-edge px-4 py-2 text-copy hover:bg-mist"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={stockSaving || (previewNextAvailable !== null && previewNextAvailable < 0)}
                    className="rounded-lg bg-brand px-4 py-2 text-white hover:bg-brand-dark disabled:opacity-60"
                  >
                    {stockSaving ? 'Saving...' : 'Save stock'}
                  </button>
                </div>
              </div>
            </>
          )}
        </form>
      )}

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <ViewTabs
              className="stock-tabs"
              label="Inventory Workspace tabs"
              activeId={effectiveSection}
              onChange={setWorkspaceSection}
              items={[
                {
                  id: 'availability',
                  label: (
                    <>
                      <Boxes className="h-3.5 w-3.5" />
                      Availability
                    </>
                  ),
                },
                {
                  id: 'warehouse',
                  label: (
                    <>
                      <Warehouse className="h-3.5 w-3.5" />
                      Warehouses
                    </>
                  ),
                },
                {
                  id: 'risks',
                  label: (
                    <>
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Alerts ({riskInventory.length})
                    </>
                  ),
                },
                {
                  id: 'movements',
                  label: (
                    <>
                      <History className="h-3.5 w-3.5" />
                      Movements &amp; Serials
                    </>
                  ),
                },
                {
                  id: 'forecast',
                  label: (
                    <>
                      <TrendingUp className="h-3.5 w-3.5" />
                      Forecast
                    </>
                  ),
                },
                { id: 'warranty', label: 'Warranty' },
              ]}
            />
            <span className="text-xs text-slate-400">
              {analysis && 'As of ' + analysis.referenceDate}
            </span>
          </div>
      {effectiveSection === 'warranty' ? <InventoryWarranties data={data} branch={branchFilter} /> : effectiveSection === 'movements' ? <InventoryMovementsPanel branchFilter={branchFilter} /> : effectiveSection === 'forecast' ? (
        <ForecastWorkbenchPanel
          branchFilter={branchFilter}
          horizon={horizon}
          onHorizonChange={setHorizon}
        />
      ) : <>
      {analysis?.provenance?.partialDataset && (
        <SystemNotice tone="warning">Incomplete records — some forecasts may be withheld due to incomplete history.</SystemNotice>
      )}
      {analysis?.provenance?.mappingWarnings && analysis.provenance.mappingWarnings.length > 0 && (
        <details className="rounded-lg border border-warning/25 bg-warning-soft p-4 text-xs text-warning">
          <summary className="cursor-pointer font-medium">Data issues</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {analysis.provenance.mappingWarnings.map((warning, index) => (
              <li key={`${index}:${warning}`}>{warning}</li>
            ))}
          </ul>
        </details>
      )}
      {error && <SystemNotice tone="error">{error}</SystemNotice>}
      {loading && <LoadingPanel label="Loading inventory…" />}
      {!loading && !error && analysis && (
        <>
          {effectiveSection !== 'warehouse' && (
          <section aria-label={tab === 'inventory' ? 'Inventory summary' : 'Demand summary'} className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            {tab === 'inventory' ? (
              <>
                <KpiCard label="Stock records" value={analysis.summary.inventoryPositionCount} variant="blue-teal" />
                <KpiCard label="Potential shortages" value={analysis.summary.potentialShortageCount} variant="coral" />
                <KpiCard label="Slow-moving items" value={analysis.summary.slowMovingCount} tone="warning" />
                <KpiCard label="Excess supply" value={analysis.summary.highStockCoverCount} tone="info" />
              </>
            ) : (
              <>
                <KpiCard label="Products analyzed" value={analysis.summary.productCount} variant="blue-teal" />
                <KpiCard label="With forecasts" value={analysis.summary.forecastableProductCount} tone="success" subtext={`${horizon}-day horizon`} />
                <KpiCard label="Rising demand" value={analysis.summary.increasingDemandProductCount} variant="coral" />
                <KpiCard label="Not enough history" value={analysis.summary.insufficientHistoryProductCount} tone="warning" />
              </>
            )}
          </section>)}

          {effectiveSection === 'warehouse' && warehouseSummary.length > 0 && (
            <div className="space-y-2">
              <FilterSelect label="Warehouse" value={selectedWarehouseId} onChange={setSelectedWarehouseId}
                options={[{ value: 'all', label: 'All warehouses' }, ...warehouseSummary.map(w => ({
                  value: w.branchId, label: w.branchName
                }))]} />
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {(warehouse ? [warehouse] : warehouseSummary).map(w => (
                  <button key={w.branchId} type="button" onClick={() => setSelectedWarehouseId(w.branchId)}
                    className="rounded-xl border border-line bg-surface p-3 text-left text-xs hover:border-brand">
                    <strong className="text-ink">{w.branchName}</strong>
                    {w.shortages > 0 && <span className="ml-2 text-danger">Shortages {w.shortages}</span>}
                    <div className="mt-1 flex flex-wrap gap-x-3 text-copy">
                      <span>Available {w.available}</span><span>Reserved {w.committed}</span><span>On order {w.onOrder}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {tab === 'products' && (
            <section className="grid gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(300px,0.7fr)]">
              <div className="space-y-5">
                <div className="amu-section-band overflow-hidden rounded-xl">
                  <div className="border-b border-edge bg-brand-soft px-5 py-3">
                    <label className="block text-xs font-bold uppercase tracking-wide text-brand-dark" htmlFor="demand-product-select">Select Product</label>
                  </div>
                  <div className="p-4">
                    <select
                      id="demand-product-select"
                      value={selectedProduct?.productId ?? ''}
                      onChange={(event) => setSelectedProductId(event.target.value)}
                      className="w-full rounded-lg border border-edge bg-wash px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 sm:text-[13px]"
                    >
                      {analysis.products.map((product) => (
                        <option key={product.productId} value={product.productId}>{product.sku} — {product.productName}</option>
                      ))}
                    </select>
                    {selectedProduct && (
                      <div className="mt-3.5 grid gap-2.5 sm:grid-cols-3">
                        <div className="amu-card-sky rounded-lg px-3.5 py-2.5"><p className="text-[11px] font-semibold uppercase tracking-wide text-brand-dark">Trend</p><p className="mt-0.5 text-sm font-bold text-ink">{trendLabel(selectedProduct.trendDirection)}</p></div>
                        <div className="amu-card-coral rounded-lg px-3.5 py-2.5"><p className="text-[11px] font-semibold uppercase tracking-wide text-success-dark">{horizon}-day outlook</p><p className="mt-0.5 text-sm font-bold text-ink tabular-nums">{forecastTitle(selectedProduct)}</p></div>
                        <div className="amu-card-teal rounded-lg px-3.5 py-2.5"><p className="text-[11px] font-semibold uppercase tracking-wide text-success-dark">Reliability</p><p className="mt-0.5 text-sm font-bold text-ink">{reliabilityLabel(selectedProduct.reliability)}</p></div>
                      </div>
                    )}
                    {selectedProduct && (
                      <p className="mt-3 text-xs leading-relaxed text-slate-700">{selectedProduct.reliabilityExplanation}</p>
                    )}
                  </div>
                </div>

                <div className="amu-section-band overflow-hidden rounded-xl">
                  <div className="border-b border-edge bg-success-soft px-5 py-3">
                    <h2 className="text-sm font-bold text-success-dark">Monthly Sales History</h2>
                    <p className="mt-0.5 text-xs text-success-dark">Actual units sold each month. Gaps indicate missing data.</p>
                  </div>
                  <div className="p-4">
                    <div className="h-64">
                      {chartData.length ? (
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart data={chartData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#c8d8ee" />
                            <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#334e70' }} axisLine={false} tickLine={false} />
                            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#334e70' }} axisLine={false} tickLine={false} />
                            <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #b6cef0', backgroundColor: '#f4f8fd' }} />
                            <Legend />
                            <Area dataKey="actual" name="Actual units" type="monotone" stroke="#0aa89e" fill="#9ee5dc" fillOpacity={0.55} connectNulls={false} />
                            <Line dataKey="backtest" name="Backtest" type="monotone" stroke="#0ca678" strokeWidth={2.5} strokeDasharray="4 4" connectNulls={false} />
                          </ComposedChart>
                        </ResponsiveContainer>
                      ) : <EmptyState title="No history">No dated sales records found for this product.</EmptyState>}
                    </div>
                    {selectedProduct?.backtest && (
                      <div className="mt-3 border-t border-line pt-2.5 text-xs tabular-nums text-slate-600">
                        Backtest MAE: {selectedProduct.backtest.meanAbsoluteError} units
                        {selectedProduct.backtest.weightedAbsolutePercentageError !== null && ` · WAPE ${selectedProduct.backtest.weightedAbsolutePercentageError}%`}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="amu-section-band overflow-hidden rounded-xl">
                <div className="border-b border-edge bg-success-soft px-5 py-3">
                  <h2 className="text-sm font-bold text-success-dark">Products to Review</h2>
                  <p className="mt-0.5 text-xs text-success-dark">Trending up or down based on recent history.</p>
                </div>
                <div className="p-3">
                  <div className="divide-y divide-line">
                    {demandReviewPage.pageItems.map((product) => (
                      <button
                        key={product.productId}
                        type="button"
                        onClick={() => setSelectedProductId(product.productId)}
                        className="flex w-full items-start justify-between gap-3 rounded-lg px-2.5 py-3 text-left transition-colors hover:bg-brand-soft"
                      >
                        <span>
                          <span className="block text-sm font-semibold text-ink">{product.sku}</span>
                          <span className="block text-xs text-slate-600">{product.productName}</span>
                        </span>
                        <span className="whitespace-nowrap text-xs font-semibold text-brand-dark">{trendLabel(product.trendDirection)}</span>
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
              </div>
            </section>
          )}

          {tab === 'categories' && (
            <section className="space-y-4">
              <div className="amu-section-band overflow-x-auto rounded-xl">
                <table className="compact-list w-full text-left text-xs">
                  <thead className="border-b border-edge bg-brand-soft text-xs text-ink">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Category</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Products</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Units Sold</th>
                      <th className="px-4 py-2.5 font-semibold">Trend</th>
                      <th className="px-4 py-2.5 text-right font-semibold">{horizon}-day Outlook</th>
                      <th className="px-4 py-2.5 font-semibold">Reliability</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {categoryPage.pageItems.map((category) => (
                      <tr key={category.category}>
                        <td className="px-4 py-2.5 font-semibold text-ink">{category.category}</td>
                        <td data-label="Products" className="px-4 py-2.5 text-right tabular-nums">{category.productCount}</td>
                        <td data-label="Units sold" className="px-4 py-2.5 text-right tabular-nums">{category.unitsSold}</td>
                        <td data-label="Trend" className="px-4 py-2.5">{trendLabel(category.trendDirection)}</td>
                        <td data-label="Outlook" className="px-4 py-2.5 text-right tabular-nums">{forecastTitle(category)}</td>
                        <td data-label="Reliability" className="px-4 py-2.5">{reliabilityLabel(category.reliability)}</td>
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
                <div className="amu-card-sky rounded-xl p-4 text-xs">
                  <label className="font-semibold text-brand-dark" htmlFor="demand-category-select">Category details</label>
                  <select
                    id="demand-category-select"
                    value={selectedCategoryAnalysis.category}
                    onChange={(event) => setSelectedCategory(event.target.value)}
                    className="ml-3 rounded-lg border border-edge bg-wash px-2.5 py-1.5 text-xs focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                  >
                    {analysis.categories.map((category) => <option key={category.category}>{category.category}</option>)}
                  </select>
                  <p className="mt-2.5 leading-relaxed text-slate-700">{selectedCategoryAnalysis.reliabilityExplanation}</p>
                </div>
              )}
            </section>
          )}

          {tab === 'inventory' && (
            <section className="space-y-4">
              <SearchField label="Search stock" value={stockSearch} onChange={setStockSearch}
                placeholder="Search by product, code, branch or status" />
              <div className="amu-section-band overflow-x-auto rounded-xl">
                <table className="compact-list w-full text-left text-xs">
                  <thead className="border-b border-edge bg-brand-soft text-xs text-ink">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Product</th>
                      <th className="px-4 py-3 font-semibold">Branch / Location</th>
                      <th className="px-3 py-3 text-right">Available</th>
                      <th className="px-3 py-3 text-right">Reserved</th>
                      <th className="px-3 py-3 text-right">Sold</th>
                      <th className="px-3 py-3">Tracking / Mfr. Warranty</th>
                      <th className="px-3 py-3">Status</th>
                      {canManageInventory && <th className="px-3 py-3 text-right">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {inventoryPage.pageItems.map((position) => {
                      const invRaw = data.inventory.find((i) => i.id === position.inventoryId);
                      const mfrExpiry = invRaw?.manufacturerWarrantyExpiry;
                      const mfrStart = invRaw?.manufacturerWarrantyStart;
                      const isSerialized = Boolean(invRaw?.isSerialized);
                      return (
                      <tr key={position.inventoryId} className="align-top">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-ink">{position.productName || position.sku}</div>
                          <div className="text-muted">{position.sku}</div>
                          <details className="mt-1 max-w-sm space-y-1 text-copy">
                            <summary className="cursor-pointer font-semibold text-brand">Stock details</summary>
                            {position.category && <p>{position.category}</p>}
                            <p>On order: {position.onOrderQty}</p>
                            <p>Daily sales (90 days) {position.dailySalesVelocity ?? 'Unknown'}</p>
                            <p>Days of supply {position.daysOfCover ?? 'Unknown'}</p>
                            <p>Reliability {reliabilityLabel(position.reliability)}</p>
                            <p>{position.reason}</p>
                            {position.missingInformation.length > 0 && <p className="text-warning">Missing: {position.missingInformation.join(' ')}</p>}
                          </details>
                        </td>
                        <td data-label="Branch" className="px-4 py-3">
                          <div>{availableBranches.get(position.branchId) ?? position.branchId}</div>
                          {invRaw?.warehouseLocation && <div className="text-[11px] text-muted">{invRaw.warehouseLocation}</div>}
                        </td>
                        <td data-label="Available" className="px-3 py-3 text-right font-bold tabular-nums text-ink">{position.availableQty}</td>
                        <td data-label="Reserved" className="px-3 py-3 text-right tabular-nums">{position.committedQty}</td>
                        <td data-label="Sold" className="px-3 py-3 text-right tabular-nums text-copy">{invRaw?.soldQty ?? 0}</td>
                        <td data-label="Tracking" className="px-3 py-3 text-[11px]">
                          <div className="font-medium text-ink">{isSerialized ? 'Serialized' : 'Qty only'}</div>
                          <div className="text-muted">
                            {mfrStart && mfrExpiry ? `Mfr. ends ${mfrExpiry}` : 'Unknown / Needs Verification'}
                          </div>
                        </td>
                        <td data-label="Status" className="px-3 py-3">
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
                          {position.missingInformation.length > 0 && <p className="mt-1 text-warning">Incomplete data</p>}
                        </td>
                        {canManageInventory && (
                          <td data-label="Action" className="px-3 py-3 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                openStockForm({
                                  sku: position.sku,
                                  branchId: position.branchId,
                                  availableQty: position.availableQty,
                                  committedQty: position.committedQty,
                                  onOrderQty: position.onOrderQty,
                                  mode: 'set',
                                })
                              }
                              className="rounded-lg border border-edge bg-surface px-2.5 py-1 text-xs font-semibold text-brand transition hover:border-brand hover:bg-brand-soft"
                            >
                              Update
                            </button>
                          </td>
                        )}
                      </tr>
                    );})}
                    {matches.length === 0 && (
                      <tr><td colSpan={canManageInventory ? 8 : 7}><EmptyState>{stockSearch.trim() ? 'No matching stock. Try another search.' : effectiveSection === 'risks' ? 'No stock alerts.' : 'No stock records yet. Define products in Product Catalogue, then click Import Stock or Update stock above.'}</EmptyState></td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              {matches.length > 0 && <PaginationControls {...inventoryPage} onPageChange={inventoryPage.setPage} label="stock records" />}
              {(scopedPurchaseOrders.length > 0 || scopedGoodsReceipts.length > 0) && (
                <details className="space-y-3 rounded-xl border border-line bg-surface p-4">
                  <summary className="cursor-pointer text-xs font-semibold text-brand">
                    Purchase orders ({scopedPurchaseOrders.length}) and receipts ({scopedGoodsReceipts.length})
                  </summary>
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="amu-section-band overflow-hidden rounded-xl">
                    <div className="border-b border-edge bg-brand-soft px-4 py-2.5">
                      <h3 className="text-xs font-bold uppercase tracking-wide text-brand-dark">
                        Purchase Orders ({scopedPurchaseOrders.length})
                      </h3>
                    </div>
                    <div className="p-4">
                    {scopedPurchaseOrders.length === 0 ? (
                      <p className="text-xs text-slate-600">No purchase orders.</p>
                    ) : (
                      <div className="divide-y divide-line text-xs">
                        {orderPage.pageItems.map((po) => (
                          <div key={po.id} className="flex items-center justify-between gap-2 py-2">
                            <div className="min-w-0">
                              <div className="truncate font-semibold text-ink">{po.poNumber} · {po.productName}</div>
                              <div className="truncate text-slate-600">{po.supplierName} · Qty {po.quantity}</div>
                            </div>
                            <StatusBadge tone={po.status === 'Received' ? 'success' : po.status === 'Ordered' ? 'info' : 'neutral'}>
                              {po.status}
                            </StatusBadge>
                          </div>
                        ))}
                      </div>
                    )}
                    </div>
                    {scopedPurchaseOrders.length > 0 && <PaginationControls {...orderPage} onPageChange={orderPage.setPage} label="purchase orders" />}
                  </div>
                  <div className="amu-section-band overflow-hidden rounded-xl">
                    <div className="border-b border-edge bg-success-soft px-4 py-2.5">
                      <h3 className="text-xs font-bold uppercase tracking-wide text-success-dark">
                        Goods Receipts ({scopedGoodsReceipts.length})
                      </h3>
                    </div>
                    <div className="p-4">
                    {scopedGoodsReceipts.length === 0 ? (
                      <p className="text-xs text-slate-600">No deliveries recorded.</p>
                    ) : (
                      <div className="divide-y divide-line text-xs">
                        {receiptPage.pageItems.map((gr) => (
                          <div key={gr.id} className="space-y-1.5 py-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="truncate font-semibold text-ink">
                                  {gr.name}{gr.origin ? ` (${gr.origin})` : ''}
                                </div>
                                <div className="truncate text-slate-600">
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
                              <details><summary className="cursor-pointer text-brand">Received items ({gr.receiptLines.length})</summary>
                              <ul className="space-y-0.5 border-l-2 border-success pl-2.5 text-[11px] text-copy">
                                {gr.receiptLines.map((line, idx) => (
                                  <li key={`${gr.id}_line_${idx}`} className="truncate">
                                    <span className="font-mono text-ink">{line.sku || line.productId || 'SKU'}</span>
                                    {' · '}
                                    {line.productName || 'Item'}
                                    {' — '}
                                    Received {line.receivedQty}
                                    {line.demandQty !== undefined ? ` / Demand ${line.demandQty}` : ''}
                                  </li>
                                ))}
                              </ul></details>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    </div>
                    {scopedGoodsReceipts.length > 0 && <PaginationControls {...receiptPage} onPageChange={receiptPage.setPage} label="receipts" />}
                  </div>
                </div>
                </details>
              )}
            </section>
          )}
        </>
      )}
      </>}
    </div>
  );
};
