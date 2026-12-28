import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import { PaginationControls } from './ui/WorkspacePrimitives.tsx';
import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, ArrowUpRight, CalendarDays, Boxes, BriefcaseBusiness, CircleDollarSign, ClipboardList, Clock3, FileText, Inbox, ListChecks } from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import { getRecentlyViewed, type RecentlyViewedItem } from '../lib/recentlyViewed.ts';
import { ACTIONS } from '../lib/terminology.ts';
import { canNavigateTo, type AgentKey, type NavigationKey } from '../navigation.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import type {
  AuthContext,
  EnterpriseRole,
  RolePermissions,
  SavedOpportunityRecord,
} from '../types/enterprise.ts';
import { NotificationsPage } from './NotificationsPage.tsx';
import { EmptyState, PageHeader, ViewTabs } from './ui/WorkspacePrimitives.tsx';

export type HomeSection = 'dashboard' | 'activities' | 'notifications';

interface HomeWorkspaceViewProps {
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions: RolePermissions;
  allowedAgents?: AgentKey[];
  authContext: AuthContext;
  branchFilter: string;
  section?: HomeSection;
  selectedNotificationId?: string;
  onClearSelectedNotification?: () => void;
  onNavigate: (
    key: NavigationKey,
    opts?: {
      resourceTab?: 'product-docs' | 'customer-requirements';
      customerId?: string;
      productId?: string;
    },
  ) => void;
  onOpenAiWithPrompt: (prompt: string) => void;
}

const PRIORITY_TEXT_CLASS: Record<'High' | 'Medium' | 'Normal', string> = {
  High: 'text-danger',
  Medium: 'text-warning',
  Normal: 'text-muted',
};

export const HomeWorkspaceView: React.FC<HomeWorkspaceViewProps> = ({
  data,
  role,
  permissions,
  allowedAgents,
  authContext,
  branchFilter,
  section = 'dashboard',
  selectedNotificationId,
  onClearSelectedNotification,
  onNavigate,
  onOpenAiWithPrompt,
}) => {
  const [savedOpps, setSavedOpps] = useState<SavedOpportunityRecord[]>([]);
  const [recentItems, setRecentItems] = useState<RecentlyViewedItem[]>([]);

  useEffect(() => {
    setRecentItems(getRecentlyViewed(authContext.uid));
  }, [authContext.uid]);

  useEffect(() => {
    let active = true;
    if (!canNavigateTo('opportunities', permissions, role, allowedAgents)) {
      return;
    }
    const qs =
      branchFilter && branchFilter.toLowerCase() !== 'all'
        ? `?branchId=${encodeURIComponent(branchFilter)}`
        : '';
    apiRequestJson<{ opportunities: SavedOpportunityRecord[] }>(
      `/api/opportunities/saved${qs}`,
      { method: 'GET' },
    )
      .then((res) => {
        if (active) setSavedOpps(Array.isArray(res.opportunities) ? res.opportunities : []);
      })
      .catch(() => {
        if (active) setSavedOpps([]);
      });
    return () => {
      active = false;
    };
  }, [branchFilter, permissions, role, allowedAgents]);

  const allBranches = !branchFilter || branchFilter.toLowerCase() === 'all';
  const summary = data.metricsSummary;

  const pendingRfpDocs = useMemo(() => {
    return data.knowledgeDocs.filter(
      (d) =>
        d.resourceGroup === 'customer-requirements' ||
        ['Customer RFP', 'Customer RFQ', 'Customer Requirements', 'Clarification Document'].includes(
          d.category,
        ),
    );
  }, [data.knowledgeDocs]);

  const pendingReviewReqsCount = useMemo(
    () =>
      pendingRfpDocs.reduce(
        (sum, doc) =>
          sum +
          (doc.extractedRequirements ?? []).filter((r) => r.reviewStatus === 'pending-review')
            .length,
        0,
      ),
    [pendingRfpDocs],
  );

  const openQuotes = useMemo(
    () =>
      data.quotations.filter(
        (q) =>
          (allBranches || q.branchId === branchFilter) &&
          !['Approved', 'Rejected', 'Expired', 'Converted'].includes(q.status),
      ),
    [data.quotations, allBranches, branchFilter],
  );

  const opportunitiesToEvaluate = useMemo(
    () => savedOpps.filter((o) => o.internalStatus === 'New' || o.internalStatus === 'Under Evaluation'),
    [savedOpps],
  );

  const lowStockCount =
    (summary?.inventory.potentialStockoutCount ?? 0) + (summary?.inventory.reorderRiskCount ?? 0);
  const warrantyAttentionCount =
    (summary?.assetsAndService.serviceRequiredAssets ?? 0) +
    (summary?.assetsAndService.outOfWarrantyServiceCount ?? 0);
  const quietCustomersCount = summary?.customers.decliningCustomers ?? 0;

  const activities = useMemo(() => {
    const list: Array<{
      id: string;
      title: string;
      detail: string;
      priority: 'High' | 'Medium' | 'Normal';
      dest: NavigationKey;
    }> = [];

    if (lowStockCount > 0 && canNavigateTo('inventory-risks', permissions, role, allowedAgents)) {
      list.push({
        id: 'stock',
        title: `${lowStockCount} low-stock alert${lowStockCount === 1 ? '' : 's'}`,
        detail: 'Check stock by branch',
        priority: 'High',
        dest: 'inventory-risks',
      });
    }
    if (
      pendingReviewReqsCount > 0 &&
      canNavigateTo('requirements-extracted', permissions, role, allowedAgents)
    ) {
      list.push({
        id: 'rfp-review',
        title: `${pendingReviewReqsCount} requirement${pendingReviewReqsCount === 1 ? '' : 's'} to review`,
        detail: 'Customer Requests',
        priority: 'High',
        dest: 'requirements-extracted',
      });
    }
    if (
      openQuotes.length > 0 &&
      canNavigateTo('quotations-followups', permissions, role, allowedAgents)
    ) {
      list.push({
        id: 'quotes',
        title: `${openQuotes.length} open quotation${openQuotes.length === 1 ? '' : 's'}`,
        detail: 'Follow up with customers',
        priority: 'Medium',
        dest: 'quotations-followups',
      });
    }
    if (
      quietCustomersCount > 0 &&
      canNavigateTo('customers-retention', permissions, role, allowedAgents)
    ) {
      list.push({
        id: 'retention',
        title: `${quietCustomersCount} less active customer${quietCustomersCount === 1 ? '' : 's'}`,
        detail: 'Review customer activity',
        priority: 'Medium',
        dest: 'customers-retention',
      });
    }
    if (
      opportunitiesToEvaluate.length > 0 &&
      canNavigateTo('opportunities-followups', permissions, role, allowedAgents)
    ) {
      list.push({
        id: 'opps',
        title: `${opportunitiesToEvaluate.length} opportunit${opportunitiesToEvaluate.length === 1 ? 'y' : 'ies'} to review`,
        detail: 'Opportunities',
        priority: 'Normal',
        dest: 'opportunities-followups',
      });
    }
    if (
      warrantyAttentionCount > 0 &&
      canNavigateTo('service-warranty', permissions, role, allowedAgents)
    ) {
      list.push({
        id: 'warranty',
        title: `${warrantyAttentionCount} service item${warrantyAttentionCount === 1 ? '' : 's'}`,
        detail: 'Warranties & Service',
        priority: 'Medium',
        dest: 'service-warranty',
      });
    }
    return list;
  }, [
    lowStockCount,
    pendingReviewReqsCount,
    openQuotes.length,
    quietCustomersCount,
    opportunitiesToEvaluate.length,
    warrantyAttentionCount,
    permissions,
    role,
    allowedAgents,
  ]);

  const allQuickShortcuts: Array<{ label: string; dest: NavigationKey }> = [
    { label: 'Customers', dest: 'customers-directory' },
    { label: 'Products', dest: 'products-catalogue' },
    { label: 'Tenders', dest: 'opportunities-discover' },
    { label: 'Solution Builder', dest: 'requirements-solution-builder' },
    { label: ACTIONS.prepareQuotation, dest: 'quotations-prepare' },
    { label: 'Stock', dest: 'inventory-availability' },
    { label: 'Reports', dest: 'executive-reports' },
  ];
  const quickShortcuts = allQuickShortcuts.filter((s) =>
    canNavigateTo(s.dest, permissions, role, allowedAgents),
  );

  const firstName = (authContext.displayName || authContext.email || 'there').split(/[\s@]/)[0];

  const [activityTab, setActivityTab] = useState<'tasks' | 'quotes' | 'opportunities'>('tasks');
  const quotePage = usePaginatedItems(openQuotes, 6);
  const opportunityPage = usePaginatedItems(opportunitiesToEvaluate, 6);

  if (section === 'activities') {
    const canViewQuotes = canNavigateTo('quotations-followups', permissions, role, allowedAgents);
    const canViewOpportunities = canNavigateTo('opportunities-saved', permissions, role, allowedAgents);
    const currentTab = (activityTab === 'quotes' && !canViewQuotes) ||
      (activityTab === 'opportunities' && !canViewOpportunities) ? 'tasks' : activityTab;
    return (
      <div className="space-y-4">
        <PageHeader
          icon={<ListChecks />}
          title="My Activities"
          actions={
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('home-notifications')}
                className="rounded-lg border border-edge bg-surface px-3.5 py-2 text-xs font-medium text-copy transition-colors hover:bg-mist whitespace-nowrap"
              >
                Notifications
              </button>
              <button
                type="button"
                onClick={() =>
                  onOpenAiWithPrompt(
                    'Prioritize my open activities today across low-stock risks, quiet customers, pending RFPs, and open quotations.',
                  )
                }
                className="rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-dark whitespace-nowrap"
              >
                Prioritize with AMU
              </button>
            </div>
          }
        />

        <ViewTabs
          className="activity-tabs"
          label="Activities"
          activeId={currentTab}
          onChange={setActivityTab}
          items={[
            { id: 'tasks', label: 'To review', badge: activities.length },
            ...(canViewQuotes ? [{ id: 'quotes' as const, label: 'Quotations', badge: openQuotes.length }] : []),
            ...(canViewOpportunities ? [{ id: 'opportunities' as const, label: 'Opportunities', badge: opportunitiesToEvaluate.length }] : []),
          ]}
        />
        {currentTab === 'tasks' && (activities.length === 0 ? (
          <EmptyState title="All caught up" description="No pending follow-ups or alerts right now." />
        ) : (
          <section className="overflow-hidden rounded-xl border border-line bg-surface">
            <ul className="divide-y divide-mist">
              {activities.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onNavigate(item.dest)}
                    className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors hover:bg-wash"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-ink">{item.title}</div>
                      <div className="mt-0.5 text-xs text-muted">{item.detail}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-4">
                      <span className={`text-xs font-medium ${PRIORITY_TEXT_CLASS[item.priority]}`}>
                        {item.priority}
                      </span>
                      <ArrowRight className="h-4 w-4 text-quiet" />
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}

        <div>
          {currentTab === 'opportunities' && (
            <section className="overflow-hidden rounded-xl border border-line bg-surface">
              <div className="flex items-center justify-between border-b border-mist px-5 py-3.5">
                <h2 className="text-sm font-semibold text-ink">Opportunities to review</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('opportunities-saved')}
                  className="text-xs font-medium text-brand hover:underline"
                >
                  View all
                </button>
              </div>
              {opportunitiesToEvaluate.length === 0 ? (
                <p className="px-5 py-6 text-xs text-muted">No opportunities waiting for review.</p>
              ) : (
                <ul className="divide-y divide-mist">
                  {opportunityPage.pageItems.map((opp) => (
                    <li key={opp.id} className="flex items-center justify-between gap-3 px-5 py-3 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-ink">{opp.title}</div>
                        <div className="mt-0.5 truncate text-muted">
                          {opp.procuringOrganization}
                          {opp.deadline ? ` · Due ${opp.deadline}` : ''}
                        </div>
                      </div>
                      <span className="shrink-0 text-muted">{opp.internalStatus}</span>
                    </li>
                  ))}
                </ul>
              )}
              {opportunityPage.pageCount > 1 && <PaginationControls {...opportunityPage} onPageChange={opportunityPage.setPage} label="opportunities" />}
            </section>
          )}

          {currentTab === 'quotes' && (
            <section className="overflow-hidden rounded-xl border border-line bg-surface">
              <div className="flex items-center justify-between border-b border-mist px-5 py-3.5">
                <h2 className="text-sm font-semibold text-ink">Open Quotations</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('quotations-followups')}
                  className="text-xs font-medium text-brand hover:underline"
                >
                  View all
                </button>
              </div>
              {openQuotes.length === 0 ? (
                <p className="px-5 py-6 text-xs text-muted">No open quotations right now.</p>
              ) : (
                <ul className="divide-y divide-mist">
                  {quotePage.pageItems.map((q) => (
                    <li key={q.id} className="flex items-center justify-between gap-3 px-5 py-3 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-ink">
                          {q.customerName}
                        </div>
                        <div className="mt-0.5 text-muted tabular-nums">
                          <span className="font-mono">{q.quoteNumber}</span> · ${Math.round(q.totalAmount).toLocaleString()}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 font-medium ${
                          q.status === 'Pending Approval' ? 'text-warning' : 'text-muted'
                        }`}
                      >
                        {q.status}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {quotePage.pageCount > 1 && <PaginationControls {...quotePage} onPageChange={quotePage.setPage} label="quotations" />}
            </section>
          )}
        </div>
      </div>
    );
  }

  if (section === 'notifications') {
    return (
      <NotificationsPage
        data={data}
        role={role}
        permissions={permissions}
        allowedAgents={allowedAgents}
        authContext={authContext}
        branchFilter={branchFilter}
        selectedNotificationId={selectedNotificationId}
        onClearSelectedNotification={onClearSelectedNotification}
        onNavigate={onNavigate}
        onOpenAiWithPrompt={onOpenAiWithPrompt}
      />
    );
  }

  return (
    <div className="amu-home space-y-4">
      <div className="amu-welcome relative isolate overflow-hidden rounded-2xl border border-brand-line/60 px-4 py-4 sm:px-6 sm:py-5">
        <svg aria-hidden="true" viewBox="0 0 380 150" preserveAspectRatio="xMaxYMax meet"
          className="pointer-events-none absolute inset-y-0 right-0 -z-10 h-full w-[42%] max-w-[420px] opacity-50 sm:w-[32%] sm:opacity-100">
          <circle cx="282" cy="52" r="35" fill="#fff2cf" />
          <path d="M0 150Q95 25 222 84T380 40V150Z" fill="#c3c1fa" />
          <path d="M60 150C160 138 242 44 380 67V150Z" fill="#9494eb" />
          <path d="M110 150Q239 60 380 118V150Z" fill="#6867d7" />
          <path d="M230 150Q310 138 380 86V150Z" fill="#4545ae" />
          <path d="M182 41q6 -4 12 2q4 -7 12 -5M214 26q5 -3 9 2q4 -5 9 -4" stroke="#5755a8" strokeWidth="1.6" fill="none" strokeLinecap="round" />
        </svg>
        <div className="sm:w-[72%]">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-brand-dark">
            <CalendarDays className="h-4 w-4" aria-hidden="true" />
            {new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())}
          </div>
          <h1 className="mt-1.5 text-xl font-bold tracking-tight text-ink">
            Welcome back, <span className="text-brand-dark">{firstName}</span>
          </h1>
          {quickShortcuts.length > 0 && (
            <nav aria-label="Quick links" className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
              {quickShortcuts.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => onNavigate(item.dest)}
                  className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 font-medium text-copy hover:border-brand-line hover:bg-brand-soft hover:text-brand"
                >
                  {item.label}
                  <ArrowUpRight aria-hidden="true" className="hidden h-3.5 w-3.5 text-brand sm:block" />
                </button>
              ))}
            </nav>
          )}
        </div>
      </div>

      {summary && (
        <section
          aria-label="Key metrics"
          className={`grid gap-3 ${permissions.viewCostsAndMargins ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-1 sm:grid-cols-3'}`}
        >
          {permissions.viewCostsAndMargins && (
            <div className="amu-kpi-primary rounded-xl px-4 py-4">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-white">
                <span className="rounded-lg p-1.5 bg-white/15 text-white">
                  <CircleDollarSign aria-hidden="true" className="h-4 w-4" />
                </span>
                Confirmed revenue
              </div>
              <div className="mt-2 text-xl font-bold wrap-anywhere tracking-tight text-white tabular-nums">
                ${Math.round(summary.sales.revenue).toLocaleString()}
              </div>
              <div className="mt-1 text-xs text-white/85 tabular-nums">
                {summary.sales.orderCount} order{summary.sales.orderCount === 1 ? '' : 's'}
              </div>
            </div>
          )}
          <div className="rounded-xl border border-line bg-surface px-4 py-4">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-copy">
              <span className="rounded-lg p-1.5 bg-brand-soft text-brand">
                <FileText aria-hidden="true" className="h-4 w-4" />
              </span>
              Open quotations
            </div>
            <div className="mt-2 text-xl font-bold wrap-anywhere tracking-tight text-ink tabular-nums">
              {openQuotes.length}
            </div>
            <div className="mt-1 text-xs text-muted tabular-nums">
              ${Math.round(summary.sales.openQuotationsValue).toLocaleString()} total value
            </div>
          </div>
          <div className="rounded-xl border border-line bg-surface px-4 py-4">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-copy">
              <span className="rounded-lg p-1.5 bg-warning-soft text-warning">
                <Inbox aria-hidden="true" className="h-4 w-4" />
              </span>
              Customer requests
            </div>
            <div className="mt-2 text-xl font-bold wrap-anywhere tracking-tight text-ink tabular-nums">
              {pendingRfpDocs.length}
            </div>
            <div className="mt-1 text-xs text-muted tabular-nums">
              {pendingReviewReqsCount} to review
            </div>
          </div>
          <div className="rounded-xl border border-line bg-surface px-4 py-4">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-copy">
              <span className="rounded-lg p-1.5 bg-success-soft text-success">
                <Boxes aria-hidden="true" className="h-4 w-4" />
              </span>
              Products
            </div>
            <div className="mt-2 text-xl font-bold wrap-anywhere tracking-tight text-ink tabular-nums">
              {data.products.length}
            </div>
            <div className="mt-1 text-xs text-muted tabular-nums">
              {data.knowledgeDocs.length} document{data.knowledgeDocs.length === 1 ? '' : 's'}
            </div>
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-7">
          <section className="overflow-hidden rounded-xl border border-line bg-surface">
            <div className="flex items-center justify-between border-b border-mist px-4 py-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
                <ListChecks aria-hidden="true" className="h-4 w-4 text-brand" />
                Priorities
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('home-activities')}
                className="text-xs font-medium text-brand hover:underline"
              >
                View all ({activities.length})
              </button>
            </div>
            {activities.length === 0 ? (
              <p className="px-4 py-8 text-xs text-muted">All caught up.</p>
            ) : (
              <ul className="divide-y divide-mist">
                {activities.slice(0, 5).map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onNavigate(item.dest)}
                      className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition-colors hover:bg-wash"
                    >
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium text-ink">{item.title}</div>
                        <div className="mt-0.5 text-xs text-muted">{item.detail}</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        <span className={`amu-priority text-xs font-semibold ${PRIORITY_TEXT_CLASS[item.priority]}`}>
                          {item.priority}
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 text-quiet" />
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {canNavigateTo('opportunities', permissions, role, allowedAgents) && (
            <section className="overflow-hidden rounded-xl border border-line bg-surface">
              <div className="flex items-center justify-between border-b border-mist px-4 py-3">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <BriefcaseBusiness aria-hidden="true" className="h-4 w-4 text-brand" />
                  Opportunities
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate('opportunities-saved')}
                  className="text-xs font-medium text-brand hover:underline"
                >
                  Open saved
                </button>
              </div>
              {opportunitiesToEvaluate.length === 0 ? (
                <div className="px-4 py-6 text-xs text-muted">
                  No opportunities waiting.{' '}
                  <button
                    type="button"
                    onClick={() => onNavigate('opportunities-discover')}
                    className="font-medium text-brand hover:underline"
                  >
                    Find opportunities
                  </button>
                </div>
              ) : (
                <ul className="divide-y divide-mist">
                  {opportunitiesToEvaluate.slice(0, 5).map((opp) => (
                    <li key={opp.id} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-ink">{opp.title}</div>
                        <div className="mt-0.5 truncate text-muted">
                          {opp.procuringOrganization}
                          {opp.deadline ? ` · Due ${opp.deadline}` : ''}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 font-medium ${
                          opp.priority === 'High' ? 'text-danger' : 'text-muted'
                        }`}
                      >
                        {opp.internalStatus}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>

        <div className="space-y-4 lg:col-span-5">
          {canNavigateTo('requirements-solutions', permissions, role, allowedAgents) && (
            <section className="overflow-hidden rounded-xl border border-line bg-surface">
              <div className="flex items-center justify-between border-b border-mist px-4 py-3">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <ClipboardList aria-hidden="true" className="h-4 w-4 text-brand" />
                  Customer Requests
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate('requirements-rfps')}
                  className="text-xs font-medium text-brand hover:underline"
                >
                  Open
                </button>
              </div>
              {pendingRfpDocs.length === 0 ? (
                <p className="px-4 py-6 text-xs text-muted">No customer requests yet.</p>
              ) : (
                <ul className="divide-y divide-mist">
                  {pendingRfpDocs.slice(0, 4).map((doc) => {
                    const pendingCount = (doc.extractedRequirements ?? []).filter(
                      (r) => r.reviewStatus === 'pending-review',
                    ).length;
                    return (
                      <li key={doc.id} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                        <div className="min-w-0">
                          <div className="truncate font-medium text-ink">{doc.title}</div>
                          <div className="mt-0.5 text-muted">{doc.category}</div>
                        </div>
                        <span
                          className={`shrink-0 font-medium tabular-nums ${
                            pendingCount > 0 ? 'text-warning' : 'text-success'
                          }`}
                        >
                          {pendingCount > 0 ? `${pendingCount} to review` : 'Ready'}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          {canNavigateTo('quotations', permissions, role, allowedAgents) && (
            <section className="overflow-hidden rounded-xl border border-line bg-surface">
              <div className="flex items-center justify-between border-b border-mist px-4 py-3">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <FileText aria-hidden="true" className="h-4 w-4 text-brand" />
                  Open Quotations
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate('quotations-followups')}
                  className="text-xs font-medium text-brand hover:underline"
                >
                  Follow-ups
                </button>
              </div>
              {openQuotes.length === 0 ? (
                <p className="px-4 py-6 text-xs text-muted">No open quotations right now.</p>
              ) : (
                <ul className="divide-y divide-mist">
                  {openQuotes.slice(0, 4).map((q) => (
                    <li key={q.id} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-ink">{q.customerName}</div>
                        <div className="mt-0.5 text-muted tabular-nums">
                          <span className="font-mono">{q.quoteNumber}</span> · ${Math.round(q.totalAmount).toLocaleString()}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 font-medium ${
                          q.status === 'Pending Approval' ? 'text-warning' : 'text-muted'
                        }`}
                      >
                        {q.status}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <section className="overflow-hidden rounded-xl border border-line bg-surface">
            <div className="border-b border-mist px-4 py-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
                <Clock3 aria-hidden="true" className="h-4 w-4 text-brand" />
                Recently Viewed
              </h2>
            </div>
            {recentItems.length === 0 ? (
              <p className="px-4 py-6 text-xs text-muted">
                Items you open will appear here.
              </p>
            ) : (
              <ul className="divide-y divide-mist">
                {recentItems.slice(0, 5).map((item) => (
                  <li key={`${item.kind}-${item.id}`}>
                    <button
                      type="button"
                      onClick={() => {
                        if (item.kind === 'customer') onNavigate('customers-profile', { customerId: item.id });
                        else if (item.kind === 'product') onNavigate('products-catalogue', { productId: item.id });
                        else onNavigate('quotations-drafts');
                      }}
                      className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs transition-colors hover:bg-wash"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-ink">{item.title}</div>
                        <div className="capitalize text-muted">
                          {item.kind}
                          {item.subtitle ? ` · ${item.subtitle}` : ''}
                        </div>
                      </div>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-quiet" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
