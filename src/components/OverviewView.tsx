import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowUpRight, BookOpen, RefreshCw, Sparkles } from 'lucide-react';
import { computeEnterpriseMetricsSummary } from '../engines/businessMetrics.ts';
import type { InstalledBaseIntelligence } from '../engines/pricingAndAssets.ts';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import { apiRequestJson } from '../lib/firebase.ts';
import { canNavigateTo, type AgentKey, type NavigationKey } from '../navigation.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import { EnterpriseRole, ROLE_PERMISSIONS, type RolePermissions } from '../types/enterprise.ts';
import { EmptyState, PageHeader, PaginationControls, StatusBadge, SystemNotice } from './ui/WorkspacePrimitives.tsx';

interface BriefingData {
  headline: string;
  actualPerformanceSummary: string;
  forecastAndRiskOutlook: string;
  prioritizedActions: Array<{
    module: string;
    priority: string;
    action: string;
    impact: string;
  }>;
}

interface Props {
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions?: RolePermissions;
  allowedAgents?: AgentKey[];
  branchFilter: string;
  onNavigate: (tab: string) => void;
  onOpenAiWithPrompt: (prompt: string) => void;
}

export const OverviewView: React.FC<Props> = ({
  data,
  role,
  permissions,
  allowedAgents,
  branchFilter,
  onNavigate,
  onOpenAiWithPrompt,
}) => {
  const perms = permissions ?? ROLE_PERMISSIONS[role];
  const [briefing, setBriefing] = useState<BriefingData | null>(null);
  const [briefingLoading, setBriefingLoading] = useState(false);
  const [briefingError, setBriefingError] = useState('');
  const [showDefinitions, setShowDefinitions] = useState(false);
  const [showBriefing, setShowBriefing] = useState(false);
  const [installedBase, setInstalledBase] = useState<InstalledBaseIntelligence | null>(null);
  const [installedBaseError, setInstalledBaseError] = useState('');
  const [installedBaseLoading, setInstalledBaseLoading] = useState(false);

  React.useEffect(() => {
    let active = true;
    setInstalledBaseLoading(true);
    setInstalledBaseError('');
    setInstalledBase(null);
    const query = new URLSearchParams({ attentionDays: '90' });
    if (branchFilter && branchFilter !== 'ALL' && branchFilter !== 'all') {
      query.set('branchId', branchFilter);
    }
    apiRequestJson<InstalledBaseIntelligence>(
      `/api/installed-base/intelligence?${query.toString()}`,
      { method: 'GET' },
    )
      .then((response) => {
        if (active) setInstalledBase(response);
      })
      .catch((error: unknown) => {
        if (active) {
          setInstalledBase(null);
          setInstalledBaseError(
            error instanceof Error ? error.message : 'Unable to load installed-base indicators.',
          );
        }
      })
      .finally(() => {
        if (active) setInstalledBaseLoading(false);
      });
    return () => {
      active = false;
    };
  }, [branchFilter]);

  const summary = useMemo(() => {
    const allBranches = !branchFilter || branchFilter.toLowerCase() === 'all';
    // Prefer server-computed canonical summary when viewing unscoped/loaded scope,
    // or recompute deterministically over branch-filtered slices via the same domain engine.
    if (data.metricsSummary && allBranches) {
      return data.metricsSummary;
    }
    const filteredOrders = data.salesOrders.filter((o) => allBranches || o.branchId === branchFilter);
    const filteredInventory = data.inventory.filter((i) => allBranches || i.branchId === branchFilter);
    const filteredAssets = data.assets.filter((a) => allBranches || a.branchId === branchFilter);
    const filteredQuotes = data.quotations.filter((q) => allBranches || q.branchId === branchFilter);
    const filteredCustomers = data.customers.filter((c) => allBranches || c.branchId === branchFilter);
    const filteredAssetIds = new Set(filteredAssets.map((asset) => asset.id));
    const filteredServices = data.serviceRecords.filter((service) => allBranches || filteredAssetIds.has(service.assetId));

    return computeEnterpriseMetricsSummary(
      {
        provenance: data.provenance,
        products: data.products,
        inventory: filteredInventory,
        customers: filteredCustomers,
        quotations: filteredQuotes,
        salesOrders: filteredOrders,
        assets: filteredAssets,
        serviceRecords: filteredServices,
      },
      perms,
    );
  }, [data, branchFilter, perms]);
  const definitionPage = usePaginatedItems(summary.definitions, 6);
  const briefingActions = useMemo(
    () => briefing?.prioritizedActions ?? [],
    [briefing?.prioritizedActions],
  );
  const briefingActionPage = usePaginatedItems(briefingActions, 5);

  const metrics = useMemo(() => {
    const allBranches = !branchFilter || branchFilter.toLowerCase() === 'all';
    const filteredQuotes = data.quotations.filter((q) => allBranches || q.branchId === branchFilter);
    const customerBranchById = new Map(data.customers.map((customer) => [customer.id, customer.branchId]));
    const dueReplenishment = data.replenishmentOpportunities.filter(
      (r) =>
        (allBranches ||
          customerBranchById.get(r.customerId) === branchFilter) &&
        ['Identified', 'Queued for Approval'].includes(r.status),
    ).length;

    return {
      totalRevenue: summary.sales.revenue,
      avgOrderValue: summary.sales.averageOrderValue,
      quotesCount: filteredQuotes.length,
      conversionRate: summary.sales.quotationConversionPct,
      totalInventoryValue: summary.inventory.stockValuation,
      totalInventoryUnits: summary.inventory.totalStockOnHand,
      inventoryRecordCount: data.inventory.filter(
        (item) => allBranches || item.branchId === branchFilter,
      ).length,
      stockoutRiskCount:
        summary.inventory.potentialStockoutCount + summary.inventory.reorderRiskCount,
      excessValue: summary.inventory.excessCapital,
      activeCustomers: summary.customers.activeCustomers,
      atRiskCount: summary.customers.decliningCustomers,
      dueReplenishment,
    };
  }, [summary, data.inventory, data.quotations, data.customers, data.replenishmentOpportunities, branchFilter]);

  const attentionItems = useMemo(() => {
    const items: Array<{
      id: string;
      title: string;
      detail: string;
      count: number;
      destination: string;
      tone: 'warning' | 'danger' | 'info';
    }> = [];
    if (metrics.stockoutRiskCount > 0) {
      items.push({
        id: 'inventory',
        title: 'Review inventory risk',
        detail: 'Potential shortage and recorded reorder signals need review.',
        count: metrics.stockoutRiskCount,
        destination: 'inventory',
        tone: 'danger',
      });
    }
    if (metrics.atRiskCount > 0) {
      items.push({
        id: 'customers',
        title: 'Follow up on declining customer activity',
        detail: 'The signal is based on observed purchasing intervals, not a churn prediction.',
        count: metrics.atRiskCount,
        destination: 'retention',
        tone: 'warning',
      });
    }
    const warrantyFollowUps =
      (installedBase?.summary.approachingWarrantyCount ?? 0) +
      (installedBase?.summary.expiredWarrantyCount ?? 0);
    if (warrantyFollowUps > 0) {
      items.push({
        id: 'warranty',
        title: 'Review recorded warranty dates',
        detail: 'Follow-up is limited to assets with recorded warranty evidence.',
        count: warrantyFollowUps,
        destination: 'warranty',
        tone: 'warning',
      });
    }
    return items;
  }, [metrics.stockoutRiskCount, metrics.atRiskCount, installedBase]);

  const branchSalesChart = useMemo(() => {
    return data.branches
      .filter((branch) => !branchFilter || branchFilter.toLowerCase() === 'all' || branch.id === branchFilter)
      .map((b) => {
        const rev = data.salesOrders
          .filter((o) => o.branchId === b.id)
          .reduce((s, o) => s + (Number(o.totalAmount) || 0), 0);
        return { branch: b.city, revenue: Math.round(rev) };
      });
  }, [data.branches, data.salesOrders, branchFilter]);

  const categoryChart = useMemo(() => {
    return summary.products.categoryPerformance
      .filter((c) => c.revenue > 0 || c.catalogCount > 0)
      .slice(0, 6)
      .map((entry) => ({
        category: entry.category
          .replace('Multifunction Printer', 'MFP')
          .replace('Toner Cartridge', 'Toner')
          .replace('Computers & Laptops', 'Computers')
          .replace('Servers & Storage', 'Servers')
          .replace('Networking Equipment', 'Network'),
        revenue: entry.revenue,
      }));
  }, [summary.products.categoryPerformance]);

  const retentionChart = useMemo(
    () => summary.customers.retentionDistribution,
    [summary.customers.retentionDistribution],
  );

  async function handleGenerateBriefing() {
    setBriefingLoading(true);
    setBriefingError('');
    try {
      const json = await apiRequestJson<{ briefing: BriefingData }>('/api/ai/briefing', {
        method: 'POST',
        body: JSON.stringify(branchFilter && branchFilter.toLowerCase() !== 'all' ? { branchFilter } : {}),
      });
      setBriefing(json.briefing);
    } catch (err) {
      setBriefingError(err instanceof Error ? err.message : 'Unable to generate briefing.');
    } finally {
      setBriefingLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Executive Operations Overview"
        subtitle="Consolidated commercial, inventory, customer retention, and hardware intelligence governed by canonical domain definitions."
        badge={
          <StatusBadge tone={summary.provenance.isSynthetic ? 'warning' : 'success'}>
            {summary.provenance.isSynthetic ? 'Synthetic Demo Data' : 'Odoo 18 Authoritative'}
          </StatusBadge>
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => setShowDefinitions((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors"
            >
              <BookOpen className="w-3.5 h-3.5 text-slate-500" />
              {showDefinitions ? 'Hide Metric Definitions' : `Metric Definitions (${summary.definitions.length})`}
            </button>
            <button
              type="button"
              onClick={() => setShowBriefing((prev) => !prev)}
              aria-expanded={showBriefing}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
            >
              {showBriefing ? 'Hide Briefing' : 'Executive Briefing'}
            </button>
            <button
              type="button"
              onClick={() =>
                onOpenAiWithPrompt(
                  'Analyze our business performance, identify inventory risks, highlight sales opportunities, identify customers due for replenishment, and show hardware assets approaching warranty expiry. Provide prioritized recommendations.',
                )
              }
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Ask AMU
            </button>
          </>
        }
      />

      {summary.provenance.missingDataWarnings.length > 0 && (
        <SystemNotice tone="info" title="Data Completeness & Window Notes">
          {summary.provenance.missingDataWarnings.join(' · ')}
        </SystemNotice>
      )}
      {installedBaseError && (
        <SystemNotice tone="warning" title="Installed-Base Indicators Unavailable">
          {installedBaseError}
        </SystemNotice>
      )}
      {installedBase?.provenance.isSynthetic && (
        <SystemNotice tone="warning" title="Synthetic Installed-Base Demonstration Data">
          Asset and warranty indicators below describe synthetic demonstration records, not verified AMU equipment.
        </SystemNotice>
      )}
      {installedBase?.missingDataWarnings.length ? (
        <SystemNotice tone="info" title="Installed-Base Data Readiness">
          {installedBase.missingDataWarnings.join(' · ')}
        </SystemNotice>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span>
          Observed sales window: {summary.sales.periodRange.start ?? 'No dated orders'} to {summary.sales.periodRange.end ?? 'No dated orders'}
        </span>
        <span>Reference date: {summary.provenance.referenceDate} · Scope: {!branchFilter || branchFilter.toLowerCase() === 'all' ? 'All authorized branches' : branchFilter}</span>
      </div>

      {showDefinitions && (
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Canonical Business Metric Definitions</h2>
              <p className="text-xs text-slate-500">
                Observed period: {summary.sales.periodRange.start ?? 'No dates'} to {summary.sales.periodRange.end ?? 'No dates'} · Reference date: {summary.provenance.referenceDate}
              </p>
            </div>
            <StatusBadge tone="neutral">{summary.definitions.length} indicators</StatusBadge>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {definitionPage.pageItems.map((def) => (
              <div key={def.id} className="p-3 rounded-md border border-slate-200 bg-slate-50/70 space-y-1 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{def.name}</span>
                  <StatusBadge tone="info">{def.category}</StatusBadge>
                </div>
                <p className="text-slate-600">{def.businessMeaning}</p>
                <div className="text-[11px] text-slate-500">
                  <span className="font-medium text-slate-700">Formula:</span> {def.calculation}
                </div>
                <div className="text-[11px] text-slate-500">
                  <span className="font-medium text-slate-700">Source:</span> {def.sourceFields.join(', ')} · <span className="font-medium text-slate-700">Window:</span> {def.timePeriod}
                </div>
                <div className="text-[11px] text-slate-500">
                  <span className="font-medium text-slate-700">Missing data:</span> {def.missingDataBehavior}
                </div>
              </div>
            ))}
          </div>
          <PaginationControls
            page={definitionPage.page}
            pageCount={definitionPage.pageCount}
            pageSize={definitionPage.pageSize}
            totalItems={definitionPage.totalItems}
            onPageChange={definitionPage.setPage}
            label="definitions"
          />
        </section>
      )}

      {/* 4-Module KPI Strip */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        {(() => {
          const canOpenSales = canNavigateTo('sales', perms, role, allowedAgents);
          return (
            <button
              type="button"
              disabled={!canOpenSales}
              onClick={() => canOpenSales && onNavigate('sales')}
              className={`rounded-md border border-slate-200 bg-white p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                canOpenSales ? 'hover:border-blue-300 hover:bg-blue-50/20' : 'cursor-default'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Observed Sales</span>
                {canOpenSales && <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />}
              </div>
              <div className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
                {!perms.viewCostsAndMargins
                  ? 'Restricted'
                  : summary.sales.orderCount > 0
                    ? `$${metrics.totalRevenue.toLocaleString()}`
                    : 'No recorded sales'}
              </div>
              <div className="mt-2 text-xs text-slate-500 tabular-nums">
                {metrics.quotesCount} quotes · {metrics.conversionRate === null ? 'Conversion unavailable' : `${metrics.conversionRate}% conversion`}
                {' · '}Avg {!perms.viewCostsAndMargins ? 'restricted' : metrics.avgOrderValue === null ? 'unavailable' : `$${Math.round(metrics.avgOrderValue).toLocaleString()}`}
              </div>
            </button>
          );
        })()}

        {(() => {
          const canOpenInventory = canNavigateTo('inventory', perms, role, allowedAgents);
          return (
            <button
              type="button"
              disabled={!canOpenInventory}
              onClick={() => canOpenInventory && onNavigate('inventory')}
              className={`rounded-md border border-slate-200 bg-white p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                canOpenInventory ? 'hover:border-blue-300 hover:bg-blue-50/20' : 'cursor-default'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Inventory Health</span>
                {canOpenInventory && <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />}
              </div>
              <div className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
                {metrics.totalInventoryValue !== null
                  ? `$${Math.round(metrics.totalInventoryValue).toLocaleString()}`
                  : metrics.inventoryRecordCount > 0
                    ? `${metrics.totalInventoryUnits.toLocaleString()} Units`
                    : 'No inventory records'}
              </div>
              <div className="mt-2 text-xs tabular-nums">
                <span className={metrics.stockoutRiskCount > 0 ? 'text-red-700 font-medium' : 'text-emerald-700 font-medium'}>
                  {metrics.stockoutRiskCount} reorder alerts
                </span>
                <span className="text-slate-400"> · </span>
                <span className="text-slate-500">
                  {metrics.excessValue !== null
                    ? `Excess $${Math.round(metrics.excessValue).toLocaleString()}`
                    : 'Valuation unavailable or restricted'}
                </span>
              </div>
            </button>
          );
        })()}

        {(() => {
          const canOpenCustomer = canNavigateTo('customer', perms, role, allowedAgents);
          return (
            <button
              type="button"
              disabled={!canOpenCustomer}
              onClick={() => canOpenCustomer && onNavigate('replenishment')}
              className={`rounded-md border border-slate-200 bg-white p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                canOpenCustomer ? 'hover:border-blue-300 hover:bg-blue-50/20' : 'cursor-default'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Customer Retention</span>
                {canOpenCustomer && <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />}
              </div>
              <div className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
                {metrics.dueReplenishment} Due
              </div>
              <div className="mt-2 text-xs tabular-nums">
                <span className="text-slate-600">{metrics.activeCustomers} active accounts</span>
                <span className="text-slate-400"> · </span>
                <span className={metrics.atRiskCount > 0 ? 'text-amber-700 font-medium' : 'text-emerald-700'}>
                  {metrics.atRiskCount} declining activity
                </span>
              </div>
            </button>
          );
        })()}

        {(() => {
          const canOpenAssets = canNavigateTo('assets', perms, role, allowedAgents);
          return (
            <button
              type="button"
              disabled={!canOpenAssets}
              onClick={() => canOpenAssets && onNavigate('assets')}
              className={`rounded-md border border-slate-200 bg-white p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                canOpenAssets ? 'hover:border-blue-300 hover:bg-blue-50/20' : 'cursor-default'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Hardware &amp; Assets</span>
                {canOpenAssets && <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />}
              </div>
              <div className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
                {installedBaseLoading
                  ? 'Loading'
                  : installedBase
                    ? `${installedBase.summary.assetCount} Units`
                    : 'Unavailable'}
              </div>
              <div className="mt-2 text-xs tabular-nums">
                <span className="text-slate-600">
                  {installedBase
                    ? `${installedBase.summary.approachingWarrantyCount + installedBase.summary.expiredWarrantyCount} warranty follow-ups`
                    : 'Warranty status unavailable'}
                </span>
                <span className="text-slate-400"> · </span>
                <span className="text-slate-500">
                  {installedBase
                    ? `${installedBase.summary.incompleteRecordCount} incomplete records`
                    : 'Installed-base data unavailable'}
                </span>
              </div>
            </button>
          );
        })()}
      </div>

      <section className="rounded-md border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Management attention</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Follow-up signals from the current authorized snapshot; no deal values or outcome probabilities are inferred.
          </p>
        </div>
        {attentionItems.length === 0 ? (
          <p className="px-4 py-4 text-xs text-slate-500">
            {installedBaseLoading
              ? 'Checking recorded warranty follow-up signals…'
              : installedBaseError
                ? 'No inventory or customer-activity follow-ups are available. Warranty indicators could not be loaded.'
                : 'No inventory, customer-activity, or recorded warranty follow-up signals are available in this snapshot.'}
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {attentionItems.map((item) => {
              const mappedDest: NavigationKey =
                item.destination === 'retention'
                  ? 'customer-retention'
                  : item.destination === 'warranty'
                    ? 'warranty-lifecycle'
                    : item.destination === 'inventory'
                      ? 'inventory-health'
                      : (item.destination as NavigationKey);
              const canOpen = canNavigateTo(mappedDest, perms, role, allowedAgents);
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={!canOpen}
                  onClick={() => canOpen && onNavigate(item.destination)}
                  className={`flex w-full items-center justify-between gap-4 px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600 ${
                    canOpen ? 'hover:bg-slate-50' : 'cursor-default'
                  }`}
                >
                  <span>
                    <span className="block text-sm font-medium text-slate-900">{item.title}</span>
                    <span className="mt-0.5 block text-xs text-slate-500">{item.detail}</span>
                  </span>
                  <StatusBadge tone={item.tone}>{item.count} to review</StatusBadge>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {showBriefing && (
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              AI Business Intelligence Briefing
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Synthesized server-side from persisted orders, ROP calculations, replenishment predictions, and asset lifecycles.
            </p>
          </div>
          <button
            type="button"
            onClick={handleGenerateBriefing}
            disabled={briefingLoading}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${briefingLoading ? 'animate-spin' : ''}`} />
            {briefingLoading ? 'Synthesizing Briefing...' : 'Generate Executive Briefing'}
          </button>
        </div>

        {briefingError && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
            {briefingError}
          </div>
        )}

        {!briefing && !briefingLoading && !briefingError && (
          <p className="text-sm text-slate-500">
            Click &ldquo;Generate Executive Briefing&rdquo; to produce a live, evidence-grounded management summary distinguishing verified actuals from forecasts and recommended actions.
          </p>
        )}

        {briefing && (
          <div className="space-y-5">
            <div className="text-base font-semibold text-slate-900">{briefing.headline}</div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div>
                <div className="text-xs font-semibold text-slate-500 mb-1">Verified Actual Performance</div>
                <p className="text-sm text-slate-700 leading-relaxed">{briefing.actualPerformanceSummary}</p>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-500 mb-1">Statistical Forecasts &amp; Risk Outlook</div>
                <p className="text-sm text-slate-700 leading-relaxed">{briefing.forecastAndRiskOutlook}</p>
              </div>
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 mb-2">Prioritized Management Actions</div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500">
                      <th className="py-2 pr-4 font-medium">Module</th>
                      <th className="py-2 pr-4 font-medium">Priority</th>
                      <th className="py-2 pr-4 font-medium">Recommended Action</th>
                      <th className="py-2 font-medium">Expected Impact</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {briefingActionPage.pageItems.map((act, i) => (
                      <tr key={i} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-4 font-medium text-slate-800 whitespace-nowrap">{act.module}</td>
                        <td className="py-2.5 pr-4 whitespace-nowrap">
                          <span
                            className={`text-xs font-medium ${
                              act.priority.toLowerCase().includes('high') || act.priority.toLowerCase().includes('critical')
                                ? 'text-red-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {act.priority}
                          </span>
                        </td>
                        <td className="py-2.5 pr-4 text-slate-700">{act.action}</td>
                        <td className="py-2.5 text-slate-500">{act.impact}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <PaginationControls
                page={briefingActionPage.page}
                pageCount={briefingActionPage.pageCount}
                pageSize={briefingActionPage.pageSize}
                totalItems={briefingActionPage.totalItems}
                onPageChange={briefingActionPage.setPage}
                label="actions"
              />
            </div>
          </div>
        )}
        </section>
      )}

      {/* Visualizations */}
      <details className="rounded-lg border border-slate-200 bg-white p-4">
        <summary className="cursor-pointer text-sm font-semibold text-slate-800">
          View sales, category, and retention charts
        </summary>
        <div className="mt-4">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white border border-slate-200 rounded-md p-4">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h3 className="text-sm font-semibold text-slate-900">Revenue Trend (Observed)</h3>
            <StatusBadge tone={summary.sales.trendStatus === 'sufficient' ? 'info' : 'warning'}>
              {summary.sales.periodRange.monthsCovered} mo
            </StatusBadge>
          </div>
          {summary.sales.revenueTrend.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-slate-500">
              No sales orders available in this branch scope.
            </div>
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={summary.sales.revenueTrend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 12, fill: '#64748b' }} />
                  <Tooltip formatter={(val) => `$${Number(val ?? 0).toLocaleString()}`} />
                  <Bar dataKey="revenue" fill="#1d4ed8" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-1">Category Performance (Revenue)</h3>
          <p className="text-xs text-slate-500 mb-3">Observed revenue in the current authorized scope.</p>
          <div className="h-56">
            {categoryChart.length > 0 ? <ResponsiveContainer width="100%" height="100%">
              <BarChart data={categoryChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="category" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis tick={{ fontSize: 12, fill: '#64748b' }} />
                <Tooltip formatter={(val) => `$${Number(val ?? 0).toLocaleString()}`} />
                <Bar dataKey="revenue" fill="#0284c7" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer> : <EmptyState title="No category data">No category revenue is available for this scope.</EmptyState>}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">Customer Retention Segments</h3>
          <p className="text-xs text-slate-500 -mt-3 mb-3">Classification counts are based on recorded customer purchase history.</p>
          <div className="h-56">
            {retentionChart.length > 0 ? <ResponsiveContainer width="100%" height="100%">
              <BarChart data={retentionChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="tier" tick={{ fontSize: 12, fill: '#64748b' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} />
                <Tooltip />
                <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                  {retentionChart.map((entry, idx) => (
                    <Cell
                      key={idx}
                      fill={
                        entry.tier === 'At-Risk'
                          ? '#d97706'
                          : entry.tier === 'Inactive'
                            ? '#dc2626'
                            : entry.tier === 'High-Value'
                              ? '#1d4ed8'
                              : '#16a34a'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer> : <EmptyState title="No retention data">No customer retention classifications are available.</EmptyState>}
          </div>
        </div>
      </div>

      {/* Product, Customer & Branch Intelligence Tables */}
      </div>
      </details>
      <details className="rounded-lg border border-slate-200 bg-white p-4">
        <summary className="cursor-pointer text-sm font-semibold text-slate-800">
          View product, customer, and branch details
        </summary>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Best-Selling Products</h3>
            <button
              type="button"
              onClick={() => onNavigate('products')}
              className="text-xs text-blue-700 hover:underline font-medium"
            >
              Open Catalog
            </button>
          </div>
          {summary.products.bestSellingProducts.length === 0 ? (
            <p className="text-xs text-slate-500">No recorded orders in scope.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {summary.products.bestSellingProducts.slice(0, 5).map((prod) => (
                <div key={prod.productId} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">{prod.name}</div>
                    <div className="text-slate-500 font-mono">{prod.sku} · {prod.unitsSold} units</div>
                  </div>
                  <div className="font-mono font-semibold text-slate-900 shrink-0">
                    ${prod.revenue.toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Customer Activity Breakdown</h3>
            <button
              type="button"
              onClick={() => onNavigate('customers')}
              className="text-xs text-blue-700 hover:underline font-medium"
            >
              View Directory
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="p-2.5 rounded bg-slate-50 border border-slate-200">
              <div className="text-slate-500">Repeat Buyers</div>
              <div className="text-base font-semibold text-slate-900 tabular-nums mt-0.5">
                {summary.customers.repeatCustomers}
              </div>
            </div>
            <div className="p-2.5 rounded bg-slate-50 border border-slate-200">
              <div className="text-slate-500">New Accounts</div>
              <div className="text-base font-semibold text-slate-900 tabular-nums mt-0.5">
                {summary.customers.newCustomers}
              </div>
            </div>
            <div className="p-2.5 rounded bg-slate-50 border border-slate-200">
              <div className="text-slate-500">Declining Activity</div>
              <div className="text-base font-semibold text-amber-700 tabular-nums mt-0.5">
                {summary.customers.decliningCustomers}
              </div>
            </div>
            <div className="p-2.5 rounded bg-slate-50 border border-slate-200">
              <div className="text-slate-500">Avg Frequency</div>
              <div className="text-base font-semibold text-slate-900 tabular-nums mt-0.5">
                {summary.customers.averagePurchaseFrequencyDays !== null
                  ? `${summary.customers.averagePurchaseFrequencyDays}d`
                  : 'N/A'}
              </div>
            </div>
              </div>
          </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">Branch Revenue Mix</h3>
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={branchSalesChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="branch" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip formatter={(val) => `$${Number(val ?? 0).toLocaleString()}`} />
                <Bar dataKey="revenue" fill="#0f766e" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
      </details>
    </div>
  );
};
