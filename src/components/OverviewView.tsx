import { ChartPie } from 'lucide-react';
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
import {
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Boxes,
  FileSpreadsheet,
  FileText,
  Layers,
  Lightbulb,
  Package,
  RefreshCw,
  Sparkles,
  Users,
  Wrench,
} from 'lucide-react';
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
  variant?: 'home' | 'analytics';
  onNavigate: (tab: string) => void;
  onOpenAiWithPrompt: (prompt: string) => void;
}

export const OverviewView: React.FC<Props> = ({
  data,
  role,
  permissions,
  allowedAgents,
  branchFilter,
  variant = 'home',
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

  function handleToggleBriefing() {
    setShowBriefing((prev) => {
      const next = !prev;
      if (next && !briefing && !briefingLoading) {
        void handleGenerateBriefing();
      }
      return next;
    });
  }

  return (
    <div className="space-y-3">
      {variant !== 'analytics' && (
        <PageHeader
          icon={<ChartPie />}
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-brand-soft px-3 py-2 text-xs font-semibold text-brand-dark transition-colors hover:bg-brand-soft"
            >
              <BookOpen className="w-3.5 h-3.5 text-brand" />
              {showDefinitions ? 'Hide Definitions' : 'Metric Definitions'}
            </button>
            <button
              type="button"
              onClick={handleToggleBriefing}
              aria-expanded={showBriefing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-success-soft px-3 py-2 text-xs font-semibold text-brand-dark transition-colors hover:bg-success-soft"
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
              className="inline-flex items-center gap-2 rounded-lg bg-success px-4 py-2 text-xs font-bold text-white shadow-xs transition-colors hover:bg-success-dark whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Ask AMU
            </button>
          </>
        }
      />
      )}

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

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-slate-500">
        <span>Sales {summary.sales.periodRange.start ?? '—'} → {summary.sales.periodRange.end ?? '—'}</span>
        <span>As of {summary.provenance.referenceDate} · {!branchFilter || branchFilter.toLowerCase() === 'all' ? 'All branches' : branchFilter}</span>
      </div>

      {/* Compact Sales Workspace Quick Access */}
      {(() => {
        const allShortcuts: Array<{
          key: string;
          label: string;
          subtitle: string;
          navCheck: NavigationKey;
          icon: React.ReactNode;
          tone: string;
        }> = [
          {
            key: 'customers',
            label: 'Customers',
            subtitle: 'Profiles & history',
            navCheck: 'customer-360',
            icon: <Users className="h-4 w-4 text-brand-dark" />,
            tone: 'bg-brand-soft border-line',
          },
          {
            key: 'products',
            label: 'Products',
            subtitle: 'Catalog & specs',
            navCheck: 'product-catalog',
            icon: <Package className="h-4 w-4 text-brand-dark" />,
            tone: 'bg-success-soft border-edge',
          },
          {
            key: 'knowledge-product-docs',
            label: 'Datasheets & Docs',
            subtitle: 'Manuals & certificates',
            navCheck: 'knowledge',
            icon: <BookOpen className="h-4 w-4 text-brand-dark" />,
            tone: 'bg-brand-soft border-line',
          },
          {
            key: 'opportunities',
            label: 'Opportunities & Tenders',
            subtitle: 'Public tenders & tracking',
            navCheck: 'sales-opportunities',
            icon: <Lightbulb className="h-4 w-4 text-warning" />,
            tone: 'bg-danger-soft border-edge',
          },
          {
            key: 'knowledge-requirements',
            label: 'RFPs & Requirements',
            subtitle: 'Upload & review',
            navCheck: 'knowledge',
            icon: <FileText className="h-4 w-4 text-brand-dark" />,
            tone: 'bg-brand-soft border-line',
          },
          {
            key: 'solutions',
            label: 'Solutions & Compliance',
            subtitle: 'Build & verify matrix',
            navCheck: 'solution-builder',
            icon: <Layers className="h-4 w-4 text-brand-dark" />,
            tone: 'bg-success-soft border-edge',
          },
          {
            key: 'quotations',
            label: 'Quotations',
            subtitle: 'AMU drafts & Odoo',
            navCheck: 'sales-quotations',
            icon: <FileSpreadsheet className="h-4 w-4 text-brand-dark" />,
            tone: 'bg-wash border-line',
          },
          {
            key: 'inventory',
            label: 'Inventory',
            subtitle: 'Stock health & alerts',
            navCheck: 'inventory-health',
            icon: <Boxes className="h-4 w-4 text-warning" />,
            tone: 'bg-danger-soft border-edge',
          },
        ];
        const shortcuts = allShortcuts.filter((item) =>
          canNavigateTo(item.navCheck, perms, role, allowedAgents),
        );

        if (variant === 'analytics' || shortcuts.length === 0) return null;
        return (
          <section className="amu-section-band rounded-xl p-4" aria-label="Sales Workspace shortcuts">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wide text-copy">
                Sales Workspace · Quick Access
              </h2>
              <span className="text-[11px] text-slate-500">Jump straight to everyday tools</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 xl:grid-cols-8">
              {shortcuts.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onNavigate(item.key)}
                  className={`group flex flex-col items-start gap-1.5 rounded-xl border p-3 text-left transition-all hover:-translate-y-0.5 hover:shadow-xs ${item.tone}`}
                >
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-surface/80 shadow-2xs">
                    {item.icon}
                  </span>
                  <span className="text-xs font-bold leading-tight text-ink">{item.label}</span>
                  <span className="text-[10px] leading-tight text-copy">{item.subtitle}</span>
                </button>
              ))}
            </div>
          </section>
        );
      })()}

      {showDefinitions && (
        <section className="amu-section-band overflow-hidden rounded-xl">
          <div className="flex items-center justify-between gap-2 border-b border-edge bg-brand-soft px-5 py-3">
            <h2 className="text-sm font-bold text-ink">Metric Definitions</h2>
            <StatusBadge tone="info">{summary.definitions.length} metrics</StatusBadge>
          </div>
          <div className="grid grid-cols-1 gap-3 p-5 md:grid-cols-2">
            {definitionPage.pageItems.map((def) => (
              <div key={def.id} className="amu-card-slate space-y-1.5 rounded-xl p-3.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-ink">{def.name}</span>
                  <StatusBadge tone="coral">{def.category}</StatusBadge>
                </div>
                <p className="text-copy">{def.businessMeaning}</p>
                <div className="text-[11px] text-copy">Formula: {def.calculation}</div>
                <div className="text-[11px] text-copy">Source: {def.sourceFields.join(', ')}</div>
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

      {showBriefing && (
        <section className="amu-section-band space-y-4 overflow-hidden rounded-xl">
          <div className="flex flex-col gap-3 border-b border-edge bg-success-soft px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-bold text-success-dark">AI Executive Briefing</h2>
              <p className="mt-0.5 text-xs text-success-dark">A quick plain-English summary of sales, stock alerts, and follow-ups for your current branch view.</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleGenerateBriefing}
                disabled={briefingLoading}
                className="inline-flex items-center gap-2 rounded-lg bg-success px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-success-dark disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${briefingLoading ? 'animate-spin' : ''}`} />
                {briefingLoading ? 'Preparing…' : briefing ? 'Refresh Briefing' : 'Generate Briefing'}
              </button>
              <button
                type="button"
                onClick={() => setShowBriefing(false)}
                className="inline-flex items-center rounded-lg border border-edge bg-surface/80 px-3 py-2 text-xs font-semibold text-success-dark transition-colors hover:bg-surface"
              >
                Close
              </button>
            </div>
          </div>
          <div className="space-y-4 px-5 pb-5">
            {briefingError && <SystemNotice tone="error">{briefingError}</SystemNotice>}

            {briefingLoading && !briefing && (
              <div className="flex items-center gap-2.5 rounded-xl bg-success-soft px-4 py-4 text-sm font-medium text-success-dark">
                <RefreshCw className="w-4 h-4 animate-spin text-success" />
                Preparing your briefing from the latest authorized records…
              </div>
            )}

            {!briefing && !briefingLoading && !briefingError && (
              <p className="text-sm text-copy">Click &ldquo;Generate Briefing&rdquo; to get a live summary of priorities and risks.</p>
            )}

            {briefing && (() => {
              const isDemoBriefing = /^\[Synthetic Demo Data\]\s*/i.test(briefing.headline);
              const cleanHeadline = briefing.headline.replace(/^\[Synthetic Demo Data\]\s*/i, '');
              const standLines = briefing.actualPerformanceSummary
                .split('\n')
                .map((l) => l.trim())
                .filter(Boolean)
                .filter((l) => !/^Synthetic Demo Notice\b/i.test(l));
              const watchLines = briefing.forecastAndRiskOutlook
                .split('\n')
                .map((l) => l.trim())
                .filter(Boolean);
              const watchNote =
                watchLines.length > 1 && /Odoo 18/i.test(watchLines[watchLines.length - 1])
                  ? watchLines.pop()
                  : null;
              return (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="text-base font-bold text-ink">{cleanHeadline}</div>
                  {isDemoBriefing && <StatusBadge tone="warning">Sample Demo Data</StatusBadge>}
                </div>
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div className="amu-card-sky rounded-xl p-4">
                    <div className="mb-2 text-xs font-bold uppercase tracking-wide text-brand-dark">Where Things Stand</div>
                    {standLines.length > 1 ? (
                      <ul className="space-y-1.5">
                        {standLines.map((line, i) => (
                          <li key={i} className="flex items-start gap-2 text-sm leading-relaxed text-copy">
                            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-brand" aria-hidden="true" />
                            <span>{line}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-sm leading-relaxed text-copy">{standLines[0] ?? briefing.actualPerformanceSummary}</p>
                    )}
                  </div>
                  <div className="amu-card-amber rounded-xl p-4">
                    <div className="mb-2 text-xs font-bold uppercase tracking-wide text-warning">What to Watch Next</div>
                    {watchLines.length > 1 ? (
                      <ul className="space-y-1.5">
                        {watchLines.map((line, i) => (
                          <li key={i} className="flex items-start gap-2 text-sm leading-relaxed text-warning">
                            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#d97706]" aria-hidden="true" />
                            <span>{line}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-sm leading-relaxed text-warning">{watchLines[0] ?? briefing.forecastAndRiskOutlook}</p>
                    )}
                    {watchNote && (
                      <p className="mt-2.5 border-t border-edge pt-2 text-xs text-warning">{watchNote}</p>
                    )}
                  </div>
                </div>
                <div>
                  <div className="mb-3 text-xs font-bold uppercase tracking-wide text-copy">Suggested Next Steps</div>
                  <div className="overflow-x-auto rounded-xl border border-edge">
                    <table className="w-full border-collapse text-left text-sm">
                      <thead>
                        <tr className="text-xs">
                          <th className="px-4 py-2.5">Area</th>
                          <th className="px-4 py-2.5">Priority</th>
                          <th className="px-4 py-2.5">What to Do</th>
                          <th className="px-4 py-2.5">Why It Helps</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {briefingActionPage.pageItems.map((act, i) => (
                          <tr key={i}>
                            <td className="whitespace-nowrap px-4 py-2.5 font-bold text-ink">{act.module}</td>
                            <td className="whitespace-nowrap px-4 py-2.5">
                              <StatusBadge
                                tone={
                                  act.priority.toLowerCase().includes('high') || act.priority.toLowerCase().includes('critical')
                                    ? 'danger'
                                    : 'warning'
                                }
                              >
                                {act.priority}
                              </StatusBadge>
                            </td>
                            <td className="px-4 py-2.5 text-copy">{act.action}</td>
                            <td className="px-4 py-2.5 text-copy">{act.impact}</td>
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
              );
            })()}
          </div>
        </section>
      )}

      {/* Section 1: Bright Multi-Tone KPI Strip */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {(() => {
          const canOpenSales = canNavigateTo('sales', perms, role, allowedAgents);
          return (
            <button
              type="button"
              disabled={!canOpenSales}
              onClick={() => canOpenSales && onNavigate('sales')}
              className={`amu-kpi-primary relative overflow-hidden rounded-xl p-4 text-left transition-transform duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                canOpenSales ? 'hover:-translate-y-0.5' : 'cursor-default'
              }`}
            >
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-xs font-semibold text-white/95">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-white/22 text-white">
                    <BarChart3 className="h-4 w-4" />
                  </span>
                  Sales Revenue
                </span>
                {canOpenSales && <ArrowUpRight className="h-4 w-4 text-white/85" />}
              </div>
              <div className="relative z-10 mt-3 text-xl font-bold tracking-tight text-white tabular-nums">
                {!perms.viewCostsAndMargins
                  ? 'Restricted'
                  : summary.sales.orderCount > 0
                    ? `$${metrics.totalRevenue.toLocaleString()}`
                    : '—'}
              </div>
              <div className="relative z-10 mt-1.5 text-xs font-medium text-white/90">
                {metrics.quotesCount} quotes · {metrics.conversionRate === null ? '—' : `${metrics.conversionRate}% converted`}
              </div>
              <svg aria-hidden="true" viewBox="0 0 280 54" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 bottom-0 h-11 w-full">
                <path d="M0,30 C48,8 92,48 144,24 C192,4 236,42 280,16 L280,54 L0,54 Z" fill="rgba(255,255,255,0.22)" />
              </svg>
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
              className={`amu-kpi-coral relative overflow-hidden rounded-xl p-4 text-left transition-transform duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-success ${
                canOpenInventory ? 'hover:-translate-y-0.5' : 'cursor-default'
              }`}
            >
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-xs font-semibold text-white/95">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-white/22 text-white">
                    <Boxes className="h-4 w-4" />
                  </span>
                  Inventory Value
                </span>
                {canOpenInventory && <ArrowUpRight className="h-4 w-4 text-white/85" />}
              </div>
              <div className="relative z-10 mt-3 text-xl font-bold tracking-tight text-white tabular-nums">
                {metrics.totalInventoryValue !== null
                  ? `$${Math.round(metrics.totalInventoryValue).toLocaleString()}`
                  : `${metrics.totalInventoryUnits.toLocaleString()} units`}
              </div>
              <div className="relative z-10 mt-1.5 text-xs font-semibold text-white/90">
                {metrics.stockoutRiskCount} reorder alerts
              </div>
              <svg aria-hidden="true" viewBox="0 0 280 54" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 bottom-0 h-11 w-full">
                <path d="M0,34 C44,10 88,48 142,26 C194,6 236,42 280,18 L280,54 L0,54 Z" fill="rgba(255,255,255,0.2)" />
              </svg>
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
              className={`amu-kpi-success relative overflow-hidden rounded-xl p-4 text-left transition-transform duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-success ${
                canOpenCustomer ? 'hover:-translate-y-0.5' : 'cursor-default'
              }`}
            >
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-xs font-semibold text-success-dark">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-success text-white">
                    <Users className="h-4 w-4" />
                  </span>
                  Customer Follow-ups
                </span>
                {canOpenCustomer && <ArrowUpRight className="h-4 w-4 text-success" />}
              </div>
              <div className="relative z-10 mt-3 text-xl font-bold tracking-tight text-success-dark tabular-nums">
                {metrics.dueReplenishment} Due
              </div>
              <div className="relative z-10 mt-1.5 text-xs font-medium text-success-dark">
                {metrics.activeCustomers} active ·{' '}
                <span className={metrics.atRiskCount > 0 ? 'font-bold text-warning' : 'font-bold text-success'}>
                  {metrics.atRiskCount} at risk
                </span>
              </div>
              <svg aria-hidden="true" viewBox="0 0 280 54" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 bottom-0 h-11 w-full">
                <path d="M0,32 C54,14 96,46 150,24 C198,8 238,44 280,20 L280,54 L0,54 Z" fill="rgba(10,168,158,0.18)" />
              </svg>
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
              className={`amu-kpi-warning relative overflow-hidden rounded-xl p-4 text-left transition-transform duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warning ${
                canOpenAssets ? 'hover:-translate-y-0.5' : 'cursor-default'
              }`}
            >
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-xs font-semibold text-warning">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-warning text-white">
                    <Wrench className="h-4 w-4" />
                  </span>
                  Installed Assets
                </span>
                {canOpenAssets && <ArrowUpRight className="h-4 w-4 text-warning" />}
              </div>
              <div className="relative z-10 mt-3 text-xl font-bold tracking-tight text-warning tabular-nums">
                {installedBaseLoading ? '…' : installedBase ? `${installedBase.summary.assetCount}` : '—'}
              </div>
              <div className="relative z-10 mt-1.5 text-xs font-semibold text-warning">
                {installedBase
                  ? `${installedBase.summary.approachingWarrantyCount + installedBase.summary.expiredWarrantyCount} warranty alerts`
                  : 'Loading…'}
              </div>
              <svg aria-hidden="true" viewBox="0 0 280 54" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 bottom-0 h-11 w-full">
                <path d="M0,36 C46,16 98,50 148,26 C198,6 240,42 280,18 L280,54 L0,54 Z" fill="rgba(230,149,0,0.18)" />
              </svg>
            </button>
          );
        })()}
      </div>

      {/* Section 2: Main Analytics Row — Distinct Banded Cards */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <section className="amu-section-band flex flex-col overflow-hidden rounded-xl xl:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-edge bg-brand-soft px-5 py-3.5">
            <div>
              <h2 className="text-sm font-bold text-ink">Revenue Trend</h2>
              <div className="mt-0.5 text-2xl font-bold tracking-tight text-brand-dark tabular-nums">
                {!perms.viewCostsAndMargins
                  ? 'Restricted'
                  : summary.sales.orderCount > 0
                    ? `$${metrics.totalRevenue.toLocaleString()}`
                    : '—'}
              </div>
            </div>
            <StatusBadge tone={summary.sales.trendStatus === 'sufficient' ? 'success' : 'warning'}>
              {summary.sales.periodRange.monthsCovered} months
            </StatusBadge>
          </div>
          <div className="p-5">
            {summary.sales.revenueTrend.length === 0 ? (
              <div className="flex h-60 items-center justify-center rounded-xl bg-brand-soft text-xs font-medium text-copy">
                No sales data available.
              </div>
            ) : (
              <div className="amu-chart-backdrop h-64 rounded-xl border border-line bg-mist p-3">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={summary.sales.revenueTrend}>
                    <defs>
                      <linearGradient id="amuRevenueBar" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#2563eb" />
                        <stop offset="100%" stopColor="#0aa89e" />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#cddcef" vertical={false} />
                    <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#2c4a73' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#2c4a73' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      formatter={(val) => `$${Number(val ?? 0).toLocaleString()}`}
                      contentStyle={{
                        borderRadius: '10px',
                        border: '1px solid #aac4e8',
                        backgroundColor: '#f3f7fd',
                        color: '#0e2647',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="revenue" fill="url(#amuRevenueBar)" radius={[8, 8, 0, 0]} maxBarSize={56} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </section>

        <section className="amu-section-band flex flex-col overflow-hidden rounded-xl xl:col-span-4">
          <div className="flex items-center justify-between border-b border-edge bg-success-soft px-5 py-3.5">
            <h2 className="text-sm font-bold text-danger">Items Needing Attention</h2>
            <StatusBadge tone="coral">{attentionItems.length} queues</StatusBadge>
          </div>
          {attentionItems.length === 0 ? (
            <p className="px-5 py-6 text-sm text-copy">
              {installedBaseLoading ? 'Checking…' : 'Nothing urgent to review right now.'}
            </p>
          ) : (
            <div className="divide-y divide-line">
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
                    className={`flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-success ${
                      canOpen ? 'hover:bg-brand-soft' : 'cursor-default'
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block text-[13px] font-bold text-ink">{item.title}</span>
                      <span className="mt-0.5 block text-xs text-copy">{item.detail}</span>
                    </span>
                    <StatusBadge tone={item.tone}>{item.count}</StatusBadge>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <details className="space-y-3" open={variant !== 'analytics'}>
        <summary className="cursor-pointer rounded-xl border border-line bg-surface px-4 py-3 text-xs font-semibold text-brand">Revenue by category, customer and branch</summary>
      {/* Section 3: Secondary Analytics — Tinted Domain Bands */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="amu-card-sky overflow-hidden rounded-xl">
          <div className="border-b border-edge bg-brand-soft px-4 py-2.5">
            <h3 className="text-sm font-bold text-brand-dark">Revenue by Category</h3>
          </div>
          <div className="h-56 p-3">
            {categoryChart.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={categoryChart}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#bfd4f3" vertical={false} />
                  <XAxis dataKey="category" tick={{ fontSize: 11, fill: '#284c7e' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#284c7e' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={(val) => `$${Number(val ?? 0).toLocaleString()}`}
                    contentStyle={{ borderRadius: '10px', border: '1px solid #9dbef0', backgroundColor: '#f3f7fd' }}
                  />
                  <Bar dataKey="revenue" radius={[7, 7, 0, 0]}>
                    {categoryChart.map((_, idx) => {
                      const palette = ['#2563eb', '#0ca678', '#0aa89e', '#e69500', '#334c6e', '#0284c7'];
                      return <Cell key={idx} fill={palette[idx % palette.length]} />;
                    })}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <EmptyState title="No data" />
            )}
          </div>
        </div>

        <div className="amu-card-coral overflow-hidden rounded-xl">
          <div className="border-b border-edge bg-success-soft px-4 py-2.5">
            <h3 className="text-sm font-bold text-success-dark">Customer Segments</h3>
          </div>
          <div className="h-56 p-3">
            {retentionChart.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={retentionChart}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#b9e3cf" vertical={false} />
                  <XAxis dataKey="tier" tick={{ fontSize: 11, fill: '#1c5345' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#1c5345' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ borderRadius: '10px', border: '1px solid #8fd6b5', backgroundColor: '#f2fbf7' }} />
                  <Bar dataKey="count" radius={[7, 7, 0, 0]}>
                    {retentionChart.map((entry, idx) => (
                      <Cell
                        key={idx}
                        fill={
                          entry.tier === 'At-Risk' ? '#e69500'
                            : entry.tier === 'Inactive' ? '#64748b'
                            : entry.tier === 'High-Value' ? '#2563eb'
                            : '#0ca678'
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

        <div className="amu-card-teal overflow-hidden rounded-xl">
          <div className="border-b border-edge bg-success-soft px-4 py-2.5">
            <h3 className="text-sm font-bold text-success-dark">Revenue by Branch</h3>
          </div>
          <div className="h-56 p-3">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={branchSalesChart}>
                <defs>
                  <linearGradient id="amuBranchBar" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#0aa89e" />
                    <stop offset="100%" stopColor="#2563eb" />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#9fdcd2" vertical={false} />
                <XAxis dataKey="branch" tick={{ fontSize: 11, fill: '#125a54' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#125a54' }} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={(val) => `$${Number(val ?? 0).toLocaleString()}`}
                  contentStyle={{ borderRadius: '10px', border: '1px solid #82d7ca', backgroundColor: '#eefaf8' }}
                />
                <Bar dataKey="revenue" fill="url(#amuBranchBar)" radius={[7, 7, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      </details>
      <details className="space-y-3" open={variant !== 'analytics'}>
        <summary className="cursor-pointer rounded-xl border border-line bg-surface px-4 py-3 text-xs font-semibold text-brand">Top products and customer activity</summary>
      {/* Section 4: Top Products & Customer Activity */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="amu-section-band overflow-hidden rounded-xl">
          <div className="flex items-center justify-between border-b border-edge bg-brand-soft px-5 py-3">
            <h3 className="text-sm font-bold text-ink">Top Products</h3>
            <button type="button" onClick={() => onNavigate('products')} className="text-xs font-bold text-brand hover:underline">
              View All →
            </button>
          </div>
          <div className="p-4">
            {summary.products.bestSellingProducts.length === 0 ? (
              <p className="text-xs text-copy">No orders yet.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-edge">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr>
                      <th className="px-3.5 py-2.5">Product</th>
                      <th className="px-3.5 py-2.5">SKU</th>
                      <th className="px-3.5 py-2.5 text-right">Units</th>
                      <th className="px-3.5 py-2.5 text-right">Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {summary.products.bestSellingProducts.slice(0, 5).map((prod) => (
                      <tr key={prod.productId}>
                        <td className="px-3.5 py-2.5 font-bold text-ink">{prod.name}</td>
                        <td className="px-3.5 py-2.5 font-mono text-copy">{prod.sku}</td>
                        <td className="px-3.5 py-2.5 text-right tabular-nums text-copy">{prod.unitsSold}</td>
                        <td className="px-3.5 py-2.5 text-right font-bold tabular-nums text-success">${prod.revenue.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="amu-section-band overflow-hidden rounded-xl">
          <div className="flex items-center justify-between border-b border-edge bg-warning-soft px-5 py-3">
            <h3 className="text-sm font-bold text-warning">Customer Activity</h3>
            <button type="button" onClick={() => onNavigate('customers')} className="text-xs font-bold text-warning hover:underline">
              View All →
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3 p-4 text-xs">
            {[
              { label: 'Repeat Buyers', value: summary.customers.repeatCustomers, style: 'amu-card-sky', labelClass: 'text-copy', valClass: 'text-brand-dark' },
              { label: 'New Accounts', value: summary.customers.newCustomers, style: 'amu-card-teal', labelClass: 'text-success-dark', valClass: 'text-success-dark' },
              { label: 'At Risk', value: summary.customers.decliningCustomers, style: 'amu-card-amber', labelClass: 'text-warning', valClass: 'text-warning' },
              { label: 'Avg. Frequency', value: summary.customers.averagePurchaseFrequencyDays !== null ? `${summary.customers.averagePurchaseFrequencyDays}d` : '—', style: 'amu-card-coral', labelClass: 'text-success-dark', valClass: 'text-success-dark' },
            ].map(({ label, value, style, labelClass, valClass }) => (
              <div key={label} className={`rounded-xl ${style} p-4`}>
                <div className={`text-xs font-bold ${labelClass}`}>{label}</div>
                <div className={`mt-1.5 text-2xl font-bold tabular-nums ${valClass}`}>
                  {value}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      </details>
    </div>
  );
};
