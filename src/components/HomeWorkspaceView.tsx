import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Boxes,
  Clock,
  FileSpreadsheet,
  FileText,
  Layers,
  Lightbulb,
  Package,
  Sparkles,
  Users,
  Wrench,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import { getRecentlyViewed, type RecentlyViewedItem } from '../lib/recentlyViewed.ts';
import { ACTIONS, TERMS } from '../lib/terminology.ts';
import { canNavigateTo, type AgentKey, type NavigationKey } from '../navigation.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import type {
  AuthContext,
  EnterpriseRole,
  RolePermissions,
  SavedOpportunityRecord,
} from '../types/enterprise.ts';
import { NotificationsPage } from './NotificationsPage.tsx';
import { EmptyState, PageHeader, StatusBadge } from './ui/WorkspacePrimitives.tsx';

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
      meta: string;
      priority: 'High' | 'Medium' | 'Normal';
      dest: NavigationKey;
      icon: React.ReactNode;
    }> = [];

    if (lowStockCount > 0 && canNavigateTo('inventory-risks', permissions, role, allowedAgents)) {
      list.push({
        id: 'stock',
        title: `${lowStockCount} low-stock or reorder alert${lowStockCount === 1 ? '' : 's'}`,
        meta: 'Review branch stock cover in Low Stock & Stockout Risks',
        priority: 'High',
        dest: 'inventory-risks',
        icon: <AlertTriangle className="h-4 w-4 text-[#b42318]" />,
      });
    }
    if (
      pendingReviewReqsCount > 0 &&
      canNavigateTo('requirements-extracted', permissions, role, allowedAgents)
    ) {
      list.push({
        id: 'rfp-review',
        title: `${pendingReviewReqsCount} extracted requirement${pendingReviewReqsCount === 1 ? '' : 's'} pending review`,
        meta: `Confirm ${TERMS.customerRequestRfp} requirements before matching products`,
        priority: 'High',
        dest: 'requirements-extracted',
        icon: <FileText className="h-4 w-4 text-[#1748a8]" />,
      });
    }
    if (
      openQuotes.length > 0 &&
      canNavigateTo('quotations-followups', permissions, role, allowedAgents)
    ) {
      list.push({
        id: 'quotes',
        title: `${openQuotes.length} open quotation${openQuotes.length === 1 ? '' : 's'} awaiting follow-up`,
        meta: 'Check pending reviews and customer responses in Quotation Follow-ups',
        priority: 'Medium',
        dest: 'quotations-followups',
        icon: <FileSpreadsheet className="h-4 w-4 text-[#1748a8]" />,
      });
    }
    if (
      quietCustomersCount > 0 &&
      canNavigateTo('customers-retention', permissions, role, allowedAgents)
    ) {
      list.push({
        id: 'retention',
        title: `${quietCustomersCount} customer${quietCustomersCount === 1 ? '' : 's'} showing lower activity`,
        meta: `Review supporting details and prepare a message in ${TERMS.customerActivityRetention}`,
        priority: 'Medium',
        dest: 'customers-retention',
        icon: <Users className="h-4 w-4 text-[#b54708]" />,
      });
    }
    if (
      opportunitiesToEvaluate.length > 0 &&
      canNavigateTo('opportunities-followups', permissions, role, allowedAgents)
    ) {
      list.push({
        id: 'opps',
        title: `${opportunitiesToEvaluate.length} saved opportunit${opportunitiesToEvaluate.length === 1 ? 'y' : 'ies'} awaiting evaluation`,
        meta: 'Review product fit and follow-up dates',
        priority: 'Normal',
        dest: 'opportunities-followups',
        icon: <Lightbulb className="h-4 w-4 text-[#1748a8]" />,
      });
    }
    if (
      warrantyAttentionCount > 0 &&
      canNavigateTo('service-warranty', permissions, role, allowedAgents)
    ) {
      list.push({
        id: 'warranty',
        title: `${warrantyAttentionCount} service or out-of-warranty item${warrantyAttentionCount === 1 ? '' : 's'}`,
        meta: 'Review installed equipment coverage and service needs',
        priority: 'Medium',
        dest: 'service-warranty',
        icon: <Wrench className="h-4 w-4 text-[#b54708]" />,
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

  const allQuickShortcuts: Array<{
    label: string;
    dest: NavigationKey;
    icon: React.ReactNode;
  }> = [
    { label: 'Customer Directory', dest: 'customers-directory', icon: <Users className="h-3.5 w-3.5 text-[#1748a8]" /> },
    { label: 'Product Catalogue', dest: 'products-catalogue', icon: <Package className="h-3.5 w-3.5 text-[#066862]" /> },
    { label: 'Find Tenders', dest: 'opportunities-discover', icon: <Lightbulb className="h-3.5 w-3.5 text-[#925800]" /> },
    { label: 'Solution Builder', dest: 'requirements-solution-builder', icon: <Layers className="h-3.5 w-3.5 text-[#066862]" /> },
    { label: ACTIONS.prepareQuotation, dest: 'quotations-prepare', icon: <FileSpreadsheet className="h-3.5 w-3.5 text-[#1748a8]" /> },
    { label: 'Stock Availability', dest: 'inventory-availability', icon: <Boxes className="h-3.5 w-3.5 text-[#925800]" /> },
    { label: 'Notifications', dest: 'home-notifications', icon: <Bell className="h-3.5 w-3.5 text-[#1748a8]" /> },
  ];
  const quickShortcuts = allQuickShortcuts.filter((s) =>
    canNavigateTo(s.dest, permissions, role, allowedAgents),
  );

  const firstName = (authContext.displayName || authContext.email || 'there').split(/[\s@]/)[0];
  const isSynthetic = data.provenance?.isSynthetic !== false;

  if (section === 'activities') {
    return (
      <div className="space-y-5">
        <PageHeader
          title="My Activities"
          subtitle="Actionable follow-ups across customer retention, open quotations, requirement reviews, stock risks, and saved opportunities."
          badge={<StatusBadge tone={activities.length > 0 ? 'info' : 'success'}>{activities.length} Open</StatusBadge>}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('home-notifications')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#b8cde8] bg-white px-3 py-2 text-xs font-semibold text-[#173f7d] transition-colors hover:bg-[#edf4fc] whitespace-nowrap"
              >
                <Bell className="h-3.5 w-3.5" />
                Notifications
              </button>
              <button
                type="button"
                onClick={() =>
                  onOpenAiWithPrompt(
                    'Prioritize my open activities today across low-stock risks, quiet customers, pending RFPs, and open quotations.',
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0ca678] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#098c65] whitespace-nowrap"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Prioritize with AMU
              </button>
            </div>
          }
        />

        {activities.length === 0 ? (
          <EmptyState title="All caught up">
            There are no urgent follow-ups, pending requirement reviews, or low-stock alerts in your current branch view.
          </EmptyState>
        ) : (
          <section className="overflow-hidden rounded-xl border border-[#c8d8ee] bg-white">
            <ul className="divide-y divide-[#edf2f9]">
              {activities.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onNavigate(item.dest)}
                    className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition-colors hover:bg-[#f4f8fd]"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <span className="mt-0.5 shrink-0">{item.icon}</span>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#0f2544]">{item.title}</div>
                        <div className="mt-0.5 text-xs text-slate-600">{item.meta}</div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <StatusBadge
                        tone={
                          item.priority === 'High'
                            ? 'danger'
                            : item.priority === 'Medium'
                              ? 'warning'
                              : 'info'
                        }
                      >
                        {item.priority}
                      </StatusBadge>
                      <ArrowRight className="h-4 w-4 text-slate-400" />
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {canNavigateTo('opportunities-saved', permissions, role, allowedAgents) && (
            <section className="overflow-hidden rounded-xl border border-[#c8d8ee] bg-white">
              <div className="flex items-center justify-between border-b border-[#e1ebf7] px-5 py-3">
                <h2 className="text-sm font-bold text-[#0f2544]">Saved Opportunities to Evaluate</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('opportunities-saved')}
                  className="text-xs font-semibold text-[#1d4ed8] hover:underline"
                >
                  Open Saved →
                </button>
              </div>
              {opportunitiesToEvaluate.length === 0 ? (
                <p className="px-5 py-5 text-xs text-slate-500">No saved opportunities pending evaluation.</p>
              ) : (
                <ul className="divide-y divide-[#edf2f9]">
                  {opportunitiesToEvaluate.slice(0, 6).map((opp) => (
                    <li key={opp.id} className="flex items-center justify-between gap-3 px-5 py-3 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-[#0f2544]">{opp.title}</div>
                        <div className="truncate text-[11px] text-slate-500">
                          {opp.procuringOrganization}
                          {opp.deadline ? ` · Due ${opp.deadline}` : ''}
                        </div>
                      </div>
                      <StatusBadge tone={opp.priority === 'High' ? 'danger' : 'info'}>
                        {opp.internalStatus}
                      </StatusBadge>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {canNavigateTo('quotations-followups', permissions, role, allowedAgents) && (
            <section className="overflow-hidden rounded-xl border border-[#c8d8ee] bg-white">
              <div className="flex items-center justify-between border-b border-[#e1ebf7] px-5 py-3">
                <h2 className="text-sm font-bold text-[#0f2544]">Quotations Awaiting Follow-up</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('quotations-followups')}
                  className="text-xs font-semibold text-[#1d4ed8] hover:underline"
                >
                  Open Follow-ups →
                </button>
              </div>
              {openQuotes.length === 0 ? (
                <p className="px-5 py-5 text-xs text-slate-500">No open quotations awaiting review.</p>
              ) : (
                <ul className="divide-y divide-[#edf2f9]">
                  {openQuotes.slice(0, 6).map((q) => (
                    <li key={q.id} className="flex items-center justify-between gap-3 px-5 py-3 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-[#0f2544]">
                          {q.quoteNumber} · {q.customerName}
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          ${Math.round(q.totalAmount).toLocaleString()}
                        </div>
                      </div>
                      <StatusBadge tone={q.status === 'Pending Approval' ? 'warning' : 'info'}>
                        {q.status}
                      </StatusBadge>
                    </li>
                  ))}
                </ul>
              )}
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
    <div className="space-y-5">
      <PageHeader
        title={`Welcome back, ${firstName}`}
        subtitle="Your daily dashboard for customer follow-ups, opportunities, active requirements, pending reviews, and quick record access."
        badge={
          <StatusBadge tone={isSynthetic ? 'warning' : 'success'}>
            {isSynthetic ? 'Demo Data' : 'Live · Odoo 18'}
          </StatusBadge>
        }
        actions={
          <button
            type="button"
            onClick={() =>
              onOpenAiWithPrompt(
                'Summarize my top priorities today across open quotations, low-stock risks, customer follow-ups, and active opportunities.',
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0ca678] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#098c65] whitespace-nowrap"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Ask AMU
          </button>
        }
      />

      {quickShortcuts.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {quickShortcuts.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => onNavigate(item.dest)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#c5d6ec] bg-white px-3 py-1.5 text-xs font-semibold text-[#173f7d] transition-colors hover:border-[#8bb3e8] hover:bg-[#edf4fc] whitespace-nowrap"
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      )}

      {summary && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {permissions.viewCostsAndMargins && (
            <div className="rounded-xl border border-[#c8d8ee] bg-white px-4 py-3">
              <div className="text-[11px] font-medium text-slate-500">Confirmed revenue</div>
              <div className="mt-1 text-xl font-bold tracking-tight text-[#0f2544] tabular-nums">
                ${Math.round(summary.sales.revenue).toLocaleString()}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                {summary.sales.orderCount} order{summary.sales.orderCount === 1 ? '' : 's'}
              </div>
            </div>
          )}
          <div className="rounded-xl border border-[#c8d8ee] bg-white px-4 py-3">
            <div className="text-[11px] font-medium text-slate-500">Open quotations</div>
            <div className="mt-1 text-xl font-bold tracking-tight text-[#0f2544] tabular-nums">
              {openQuotes.length}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              ${Math.round(summary.sales.openQuotationsValue).toLocaleString()} pipeline
            </div>
          </div>
          <div className="rounded-xl border border-[#c8d8ee] bg-white px-4 py-3">
            <div className="text-[11px] font-medium text-slate-500">Active {TERMS.customerRequestRfp}s</div>
            <div className="mt-1 text-xl font-bold tracking-tight text-[#0f2544] tabular-nums">
              {pendingRfpDocs.length}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {pendingReviewReqsCount} requirement{pendingReviewReqsCount === 1 ? '' : 's'} to review
            </div>
          </div>
          <div className="rounded-xl border border-[#c8d8ee] bg-white px-4 py-3">
            <div className="text-[11px] font-medium text-slate-500">Catalogue &amp; references</div>
            <div className="mt-1 text-xl font-bold tracking-tight text-[#0f2544] tabular-nums">
              {data.products.length}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {data.knowledgeDocs.length} linked reference{data.knowledgeDocs.length === 1 ? '' : 's'}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-7">
          <section className="overflow-hidden rounded-xl border border-[#c8d8ee] bg-white">
            <div className="flex items-center justify-between border-b border-[#e1ebf7] px-5 py-3">
              <h2 className="text-sm font-bold text-[#0f2544]">My activities &amp; follow-ups</h2>
              <button
                type="button"
                onClick={() => onNavigate('home-activities')}
                className="text-xs font-semibold text-[#1d4ed8] hover:underline"
              >
                View all ({activities.length}) →
              </button>
            </div>
            {activities.length === 0 ? (
              <p className="px-5 py-6 text-xs text-slate-500">
                All caught up for this branch view.
              </p>
            ) : (
              <ul className="divide-y divide-[#edf2f9]">
                {activities.slice(0, 5).map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onNavigate(item.dest)}
                      className="flex w-full items-center justify-between gap-3 px-5 py-3 text-left transition-colors hover:bg-[#f4f8fd]"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <span className="mt-0.5 shrink-0">{item.icon}</span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#0f2544]">{item.title}</div>
                          <div className="text-[11px] text-slate-500">{item.meta}</div>
                        </div>
                      </div>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {canNavigateTo('opportunities', permissions, role, allowedAgents) && (
            <section className="overflow-hidden rounded-xl border border-[#c8d8ee] bg-white">
              <div className="flex items-center justify-between border-b border-[#e1ebf7] px-5 py-3">
                <h2 className="text-sm font-bold text-[#0f2544]">Opportunities requiring evaluation</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('opportunities-saved')}
                  className="text-xs font-semibold text-[#1d4ed8] hover:underline"
                >
                  Open Saved →
                </button>
              </div>
              {opportunitiesToEvaluate.length === 0 ? (
                <div className="px-5 py-5 text-xs text-slate-500">
                  No saved opportunities awaiting evaluation yet.{' '}
                  <button
                    type="button"
                    onClick={() => onNavigate('opportunities-discover')}
                    className="font-semibold text-[#1d4ed8] hover:underline"
                  >
                    Find tenders &amp; opportunities
                  </button>
                </div>
              ) : (
                <ul className="divide-y divide-[#edf2f9]">
                  {opportunitiesToEvaluate.slice(0, 5).map((opp) => (
                    <li key={opp.id} className="flex items-center justify-between gap-3 px-5 py-3 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-[#0f2544]">{opp.title}</div>
                        <div className="truncate text-[11px] text-slate-500">
                          {opp.procuringOrganization}
                          {opp.deadline ? ` · Due ${opp.deadline}` : ''}
                        </div>
                      </div>
                      <StatusBadge tone={opp.priority === 'High' ? 'danger' : 'info'}>
                        {opp.internalStatus}
                      </StatusBadge>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>

        <div className="space-y-5 lg:col-span-5">
          {canNavigateTo('requirements-solutions', permissions, role, allowedAgents) && (
            <section className="overflow-hidden rounded-xl border border-[#c8d8ee] bg-white">
              <div className="flex items-center justify-between border-b border-[#e1ebf7] px-5 py-3">
                <h2 className="text-sm font-bold text-[#0f2544]">Active customer requirements</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('requirements-rfps')}
                  className="text-xs font-semibold text-[#1d4ed8] hover:underline"
                >
                  Open Customer Requests →
                </button>
              </div>
              {pendingRfpDocs.length === 0 ? (
                <div className="px-5 py-5 text-xs text-slate-500">
                  No uploaded Customer Requests (RFPs) yet.
                </div>
              ) : (
                <ul className="divide-y divide-[#edf2f9]">
                  {pendingRfpDocs.slice(0, 4).map((doc) => {
                    const pendingCount = (doc.extractedRequirements ?? []).filter(
                      (r) => r.reviewStatus === 'pending-review',
                    ).length;
                    return (
                      <li key={doc.id} className="flex items-center justify-between gap-2 px-5 py-3 text-xs">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-semibold text-[#0f2544]">
                            <FileText className="h-3.5 w-3.5 shrink-0 text-[#1d4ed8]" />
                            <span className="truncate">{doc.title}</span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {doc.category}
                            {doc.linkedOpportunityRef ? ` · ${doc.linkedOpportunityRef}` : ''}
                          </div>
                        </div>
                        <span className="shrink-0 text-[11px] font-medium text-amber-800 tabular-nums">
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
            <section className="overflow-hidden rounded-xl border border-[#c8d8ee] bg-white">
              <div className="flex items-center justify-between border-b border-[#e1ebf7] px-5 py-3">
                <h2 className="text-sm font-bold text-[#0f2544]">Pending commercial reviews</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('quotations-followups')}
                  className="text-xs font-semibold text-[#1d4ed8] hover:underline"
                >
                  Follow-ups →
                </button>
              </div>
              {openQuotes.length === 0 ? (
                <p className="px-5 py-5 text-xs text-slate-500">No open quotations awaiting review.</p>
              ) : (
                <ul className="divide-y divide-[#edf2f9]">
                  {openQuotes.slice(0, 4).map((q) => (
                    <li key={q.id} className="flex items-center justify-between gap-2 px-5 py-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-[#0f2544]">
                          {q.quoteNumber} · {q.customerName}
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {q.status} · ${Math.round(q.totalAmount).toLocaleString()}
                        </div>
                      </div>
                      <StatusBadge tone={q.status === 'Pending Approval' ? 'warning' : 'info'}>
                        {q.status}
                      </StatusBadge>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <section className="overflow-hidden rounded-xl border border-[#c8d8ee] bg-white">
            <div className="flex items-center justify-between border-b border-[#e1ebf7] px-5 py-3">
              <h2 className="flex items-center gap-1.5 text-sm font-bold text-[#0f2544]">
                <Clock className="h-3.5 w-3.5 text-slate-500" />
                Recently viewed
              </h2>
            </div>
            {recentItems.length === 0 ? (
              <p className="px-5 py-5 text-xs text-slate-500">
                Customers, products, and quotations you open will appear here for quick return.
              </p>
            ) : (
              <ul className="divide-y divide-[#edf2f9]">
                {recentItems.slice(0, 6).map((item) => (
                  <li key={`${item.kind}-${item.id}`}>
                    <button
                      type="button"
                      onClick={() => {
                        if (item.kind === 'customer') onNavigate('customers-profile', { customerId: item.id });
                        else if (item.kind === 'product') onNavigate('products-catalogue', { productId: item.id });
                        else onNavigate('quotations-drafts');
                      }}
                      className="flex w-full items-center justify-between gap-2 px-5 py-2.5 text-left text-xs transition-colors hover:bg-[#f4f8fd]"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[#0f2544]">{item.title}</div>
                        <div className="text-[11px] capitalize text-slate-500">
                          {item.kind}
                          {item.subtitle ? ` · ${item.subtitle}` : ''}
                        </div>
                      </div>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      {canNavigateTo('insights', permissions, role, allowedAgents) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#d6e3f3] bg-white px-5 py-3 text-xs text-slate-600">
          <span>Looking for sales trends, customer insights, product performance, or executive briefings?</span>
          <button
            type="button"
            onClick={() => onNavigate('insights-executive')}
            className="font-semibold text-[#1d4ed8] hover:underline"
          >
            Open Executive Overview →
          </button>
        </div>
      )}
    </div>
  );
};
