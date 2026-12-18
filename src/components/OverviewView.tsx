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
import type { InstalledBaseIntelligence } from '../engines/pricingAndAssets.ts';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import { apiRequestJson } from '../lib/firebase.ts';
import { canNavigateTo, type AgentKey, type NavigationKey } from '../navigation.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type EnterpriseMetricsSummary,
  type RolePermissions,
} from '../types/enterprise.ts';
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
  const [serverSummary, setServerSummary] = useState<EnterpriseMetricsSummary | null>(null);
  const [summaryError, setSummaryError] = useState('');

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

  React.useEffect(() => {
    let active = true;
    setSummaryError('');
    if (data.metricsSummary) {
      setServerSummary(data.metricsSummary);
      return;
    }
    const query = new URLSearchParams();
    if (branchFilter && branchFilter !== 'ALL' && branchFilter !== 'all') {
      query.set('branchId', branchFilter);
    }
    apiRequestJson<{ summary?: EnterpriseMetricsSummary }>(
      `/api/analytics/summary${query.toString() ? `?${query.toString()}` : ''}`,
      { method: 'GET' },
    )
      .then((response) => {
        if (!active) return;
        if (response?.summary) {
          setServerSummary(response.summary);
        } else {
          setServerSummary(null);
          setSummaryError('Server analytics summary response did not include a summary payload.');
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setServerSummary(null);
          setSummaryError(
            error instanceof Error ? error.message : 'Unable to load server-computed analytics summary.',
          );
        }
      });
    return () => {
      active = false;
    };
  }, [data.metricsSummary, branchFilter]);

  const summary = useMemo<EnterpriseMetricsSummary>(() => {
    if (serverSummary) return serverSummary;
    if (data.metricsSummary) return data.metricsSummary;
    return {
      provenance: data.provenance ?? {
        source: 'synthetic-demo',
        isSynthetic: true,
        authoritativeForBusinessOps: false,
        label: 'Awaiting server metrics',
        note: '',
        referenceDate: new Date().toISOString().slice(0, 10),
        missingDataWarnings: [],
      },
      sales: {
        revenue: 0,
        orderCount: 0,
        averageOrderValue: null,
        openQuotationsCount: 0,
        openQuotationsValue: 0,
        quotationConversionPct: null,
        revenueTrend: [],
        periodRange: { start: null, end: null, monthsCovered: 0 },
        trendStatus: 'insufficient-history',
      },
      customers: {
        totalCustomers: 0,
        activeCustomers: 0,
        repeatCustomers: 0,
        newCustomers: 0,
        decliningCustomers: 0,
        averagePurchaseFrequencyDays: null,
        retentionDistribution: [],
      },
      inventory: {
        totalStockOnHand: 0,
        totalNetAvailable: 0,
        stockValuation: null,
        potentialStockoutCount: 0,
        reorderRiskCount: 0,
        excessCapital: null,
        insufficientDataCount: 0,
      },
      products: {
        activeCatalogProducts: 0,
        bestSellingProducts: [],
        categoryPerformance: [],
      },
      assets: {
        totalAssets: 0,
        activeAssets: 0,
        approachingWarrantyCount: 0,
        expiredWarrantyCount: 0,
        serviceRecordCount: 0,
      },
      definitions: [],
    } as unknown as EnterpriseMetricsSummary;
  }, [serverSummary, data.metricsSummary, data.provenance]);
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
    <div className="space-y-5">
      <PageHeader
        title="Business Overview"
        subtitle="A consolidated snapshot of sales, inventory, customers, and assets."
        badge={
          <StatusBadge tone={summary.provenance.isSynthetic ? 'warning' : 'success'}>
            {summary.provenance.isSynthetic ? 'Demo Data' : 'Live · Odoo 18'}
          </StatusBadge>
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => setShowDefinitions((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
            >
              <BookOpen className="w-3.5 h-3.5" />
              {showDefinitions ? 'Hide Definitions' : 'Metric Definitions'}
            </button>
            <button
              type="button"
              onClick={() => setShowBriefing((prev) => !prev)}
              aria-expanded={showBriefing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
            >
              {showBriefing ? 'Hide Briefing' : 'AI Briefing'}
            </button>
            <button
              type="button"
              onClick={() =>
                onOpenAiWithPrompt(
                  'Analyze our business performance, identify inventory risks, highlight sales opportunities, identify customers due for replenishment, and show hardware assets approaching warranty expiry. Provide prioritized recommendations.',
                )
              }
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Ask AMU
            </button>
          </>
        }
      />

      {summary.provenance.missingDataWarnings.length > 0 && (
        <SystemNotice tone="info">
          {summary.provenance.missingDataWarnings.join(' · ')}
        </SystemNotice>
      )}
      {summaryError && (
        <SystemNotice tone="warning" title="Server metrics unavailable">{summaryError}</SystemNotice>
      )}
      {installedBaseError && (
        <SystemNotice tone="warning">Asset indicators could not be loaded.</SystemNotice>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <span>Sales window: {summary.sales.periodRange.start ?? '—'} → {summary.sales.periodRange.end ?? '—'}</span>
        <span>As of {summary.provenance.referenceDate} · {!branchFilter || branchFilter.toLowerCase() === 'all' ? 'All branches' : branchFilter}</span>
      </div>

      {showDefinitions && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <h2 className="text-sm font-semibold text-slate-900">Metric Definitions</h2>
            <StatusBadge tone="neutral">{summary.definitions.length} metrics</StatusBadge>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {definitionPage.pageItems.map((def) => (
              <div key={def.id} className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{def.name}</span>
                  <StatusBadge tone="info">{def.category}</StatusBadge>
                </div>
                <p className="text-slate-600">{def.businessMeaning}</p>
                <div className="text-[11px] text-slate-400">Formula: {def.calculation}</div>
                <div className="text-[11px] text-slate-400">Source: {def.sourceFields.join(', ')}</div>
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

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        {(() => {
          const canOpenSales = canNavigateTo('sales', perms, role, allowedAgents);
          return (
            <button
              type="button"
              disabled={!canOpenSales}
              onClick={() => canOpenSales && onNavigate('sales')}
              className={`rounded-xl border border-slate-200 bg-white p-4 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                canOpenSales ? 'hover:border-blue-300 hover:shadow-md hover:bg-blue-50/20' : 'cursor-default'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Sales</span>
                {canOpenSales && <ArrowUpRight className="w-3.5 h-3.5 text-blue-500" />}
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {!perms.viewCostsAndMargins
                  ? 'Restricted'
                  : summary.sales.orderCount > 0
                    ? `$${metrics.totalRevenue.toLocaleString()}`
                    : '—'}
              </div>
              <div className="mt-1.5 text-xs text-slate-400">
                {metrics.quotesCount} quotes · {metrics.conversionRate === null ? '—' : `${metrics.conversionRate}% converted`}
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
              className={`rounded-xl border border-slate-200 bg-white p-4 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                canOpenInventory ? 'hover:border-blue-300 hover:shadow-md hover:bg-blue-50/20' : 'cursor-default'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Inventory</span>
                {canOpenInventory && <ArrowUpRight className="w-3.5 h-3.5 text-blue-500" />}
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {metrics.totalInventoryValue !== null
                  ? `$${Math.round(metrics.totalInventoryValue).toLocaleString()}`
                  : `${metrics.totalInventoryUnits.toLocaleString()} units`}
              </div>
              <div className="mt-1.5 text-xs">
                <span className={metrics.stockoutRiskCount > 0 ? 'text-red-600 font-medium' : 'text-emerald-600 font-medium'}>
                  {metrics.stockoutRiskCount} reorder alerts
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
              className={`rounded-xl border border-slate-200 bg-white p-4 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                canOpenCustomer ? 'hover:border-blue-300 hover:shadow-md hover:bg-blue-50/20' : 'cursor-default'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Customers</span>
                {canOpenCustomer && <ArrowUpRight className="w-3.5 h-3.5 text-blue-500" />}
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {metrics.dueReplenishment} Due
              </div>
              <div className="mt-1.5 text-xs text-slate-400">
                {metrics.activeCustomers} active ·{' '}
                <span className={metrics.atRiskCount > 0 ? 'text-amber-600 font-medium' : 'text-emerald-600'}>
                  {metrics.atRiskCount} at risk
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
              className={`rounded-xl border border-slate-200 bg-white p-4 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                canOpenAssets ? 'hover:border-blue-300 hover:shadow-md hover:bg-blue-50/20' : 'cursor-default'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Assets</span>
                {canOpenAssets && <ArrowUpRight className="w-3.5 h-3.5 text-blue-500" />}
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {installedBaseLoading ? '…' : installedBase ? `${installedBase.summary.assetCount}` : '—'}
              </div>
              <div className="mt-1.5 text-xs text-slate-400">
                {installedBase
                  ? `${installedBase.summary.approachingWarrantyCount + installedBase.summary.expiredWarrantyCount} warranty alerts`
                  : 'Loading…'}
              </div>
            </button>
          );
        })()}
      </div>

      {/* Action Items */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Items needing attention</h2>
        </div>
        {attentionItems.length === 0 ? (
          <p className="px-5 py-5 text-sm text-slate-400">
            {installedBaseLoading ? 'Checking…' : 'Nothing urgent to review right now.'}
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
                  className={`flex w-full items-center justify-between gap-4 px-5 py-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600 ${
                    canOpen ? 'hover:bg-slate-50' : 'cursor-default'
                  }`}
                >
                  <span>
                    <span className="block text-sm font-semibold text-slate-900">{item.title}</span>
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
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-base font-semibold text-slate-900">AI Executive Briefing</h2>
              <p className="text-xs text-slate-400 mt-0.5">Generated from your current data scope.</p>
            </div>
            <button
              type="button"
              onClick={handleGenerateBriefing}
              disabled={briefingLoading}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${briefingLoading ? 'animate-spin' : ''}`} />
              {briefingLoading ? 'Generating…' : 'Generate Briefing'}
            </button>
          </div>

          {briefingError && <SystemNotice tone="error">{briefingError}</SystemNotice>}

          {!briefing && !briefingLoading && !briefingError && (
            <p className="text-sm text-slate-400">Click "Generate Briefing" to get a live summary of priorities and risks.</p>
          )}

          {briefing && (
            <div className="space-y-5">
              <div className="text-base font-semibold text-slate-900">{briefing.headline}</div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div>
                  <div className="text-xs font-semibold text-slate-500 mb-2 uppercase tracking-wide">Actual Performance</div>
                  <p className="text-sm text-slate-700 leading-relaxed">{briefing.actualPerformanceSummary}</p>
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-500 mb-2 uppercase tracking-wide">Forecast & Risk Outlook</div>
                  <p className="text-sm text-slate-700 leading-relaxed">{briefing.forecastAndRiskOutlook}</p>
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-500 mb-3 uppercase tracking-wide">Recommended Actions</div>
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead className="bg-slate-50">
                      <tr className="border-b border-slate-200 text-xs text-slate-500">
                        <th className="py-2.5 px-4 font-medium">Module</th>
                        <th className="py-2.5 px-4 font-medium">Priority</th>
                        <th className="py-2.5 px-4 font-medium">Action</th>
                        <th className="py-2.5 px-4 font-medium">Impact</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {briefingActionPage.pageItems.map((act, i) => (
                        <tr key={i} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 font-medium text-slate-800 whitespace-nowrap">{act.module}</td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <span className={`text-xs font-medium ${
                              act.priority.toLowerCase().includes('high') || act.priority.toLowerCase().includes('critical')
                                ? 'text-red-600'
                                : 'text-amber-600'
                            }`}>{act.priority}</span>
                          </td>
                          <td className="py-2.5 px-4 text-slate-700">{act.action}</td>
                          <td className="py-2.5 px-4 text-slate-500">{act.impact}</td>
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

      {/* Charts */}
      <details className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <summary className="cursor-pointer text-sm font-semibold text-slate-800">Charts — Sales, Categories & Retention</summary>
        <div className="mt-5 grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between gap-2 mb-4">
              <h3 className="text-sm font-semibold text-slate-900">Revenue Trend</h3>
              <StatusBadge tone={summary.sales.trendStatus === 'sufficient' ? 'info' : 'warning'}>
                {summary.sales.periodRange.monthsCovered} months
              </StatusBadge>
            </div>
            {summary.sales.revenueTrend.length === 0 ? (
              <div className="h-48 flex items-center justify-center text-xs text-slate-400">No sales data available.</div>
            ) : (
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={summary.sales.revenueTrend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                    <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(val) => `$${Number(val ?? 0).toLocaleString()}`} contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0' }} />
                    <Bar dataKey="revenue" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <h3 className="text-sm font-semibold text-slate-900 mb-1">Revenue by Category</h3>
            <div className="h-48">
              {categoryChart.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={categoryChart}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                    <XAxis dataKey="category" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(val) => `$${Number(val ?? 0).toLocaleString()}`} contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0' }} />
                    <Bar dataKey="revenue" fill="#0ea5e9" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <EmptyState title="No data" />
              )}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <h3 className="text-sm font-semibold text-slate-900 mb-1">Customer Segments</h3>
            <div className="h-48">
              {retentionChart.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={retentionChart}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                    <XAxis dataKey="tier" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0' }} />
                    <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                      {retentionChart.map((entry, idx) => (
                        <Cell
                          key={idx}
                          fill={
                            entry.tier === 'At-Risk' ? '#f59e0b'
                              : entry.tier === 'Inactive' ? '#ef4444'
                              : entry.tier === 'High-Value' ? '#3b82f6'
                              : '#10b981'
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <EmptyState title="No data" />
              )}
            </div>
          </div>
        </div>
      </details>

      <details className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <summary className="cursor-pointer text-sm font-semibold text-slate-800">Details — Products, Customers & Branches</summary>
        <div className="mt-5 grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Top Products</h3>
              <button type="button" onClick={() => onNavigate('products')} className="text-xs text-blue-600 hover:underline font-medium">View All</button>
            </div>
            {summary.products.bestSellingProducts.length === 0 ? (
              <p className="text-xs text-slate-400">No orders yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {summary.products.bestSellingProducts.slice(0, 5).map((prod) => (
                  <div key={prod.productId} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{prod.name}</div>
                      <div className="text-slate-400 font-mono">{prod.sku} · {prod.unitsSold} units</div>
                    </div>
                    <div className="font-mono font-semibold text-slate-900 shrink-0">${prod.revenue.toLocaleString()}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Customer Activity</h3>
              <button type="button" onClick={() => onNavigate('customers')} className="text-xs text-blue-600 hover:underline font-medium">View All</button>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              {[
                { label: 'Repeat Buyers', value: summary.customers.repeatCustomers },
                { label: 'New Accounts', value: summary.customers.newCustomers },
                { label: 'At Risk', value: summary.customers.decliningCustomers, warning: true },
                { label: 'Avg. Frequency', value: summary.customers.averagePurchaseFrequencyDays !== null ? `${summary.customers.averagePurchaseFrequencyDays}d` : '—' },
              ].map(({ label, value, warning }) => (
                <div key={label} className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                  <div className="text-slate-500 text-[11px]">{label}</div>
                  <div className={`text-base font-semibold mt-0.5 tabular-nums ${warning && Number(value) > 0 ? 'text-amber-600' : 'text-slate-900'}`}>{value}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">Revenue by Branch</h3>
            <div className="h-40">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={branchSalesChart}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis dataKey="branch" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                  <Tooltip formatter={(val) => `$${Number(val ?? 0).toLocaleString()}`} contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0' }} />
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
