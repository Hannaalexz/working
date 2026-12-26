import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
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
import { EmptyState, PageHeader } from './ui/WorkspacePrimitives.tsx';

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
  High: 'text-[#b91c1c]',
  Medium: 'text-[#b45309]',
  Normal: 'text-[#6b7280]',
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
        detail: 'Low Stock & Risks',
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
        detail: 'Quotation Follow-ups',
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
        title: `${quietCustomersCount} quiet customer${quietCustomersCount === 1 ? '' : 's'}`,
        detail: 'Retention',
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
        detail: 'Equipment & Service',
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
    { label: 'Reports', dest: 'insights-executive' },
  ];
  const quickShortcuts = allQuickShortcuts.filter((s) =>
    canNavigateTo(s.dest, permissions, role, allowedAgents),
  );

  const firstName = (authContext.displayName || authContext.email || 'there').split(/[\s@]/)[0];

  if (section === 'activities') {
    return (
      <div className="space-y-6">
        <PageHeader
          title="My Activities"
          subtitle={
            activities.length > 0
              ? `${activities.length} open item${activities.length === 1 ? '' : 's'} across your workspace.`
              : 'All caught up.'
          }
          actions={
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('home-notifications')}
                className="rounded-lg border border-[#d1d5db] bg-white px-3.5 py-2 text-xs font-medium text-[#374151] transition-colors hover:bg-[#f3f4f6] whitespace-nowrap"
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
                className="rounded-lg bg-[#0f766e] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0d625b] whitespace-nowrap"
              >
                Prioritize
              </button>
            </div>
          }
        />

        {activities.length === 0 ? (
          <EmptyState title="All caught up" description="No pending follow-ups or alerts right now." />
        ) : (
          <section className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
            <ul className="divide-y divide-[#f3f4f6]">
              {activities.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onNavigate(item.dest)}
                    className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors hover:bg-[#f9fafb]"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#111827]">{item.title}</div>
                      <div className="mt-0.5 text-xs text-[#6b7280]">{item.detail}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-4">
                      <span className={`text-xs font-medium ${PRIORITY_TEXT_CLASS[item.priority]}`}>
                        {item.priority}
                      </span>
                      <ArrowRight className="h-4 w-4 text-[#9ca3af]" />
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {canNavigateTo('opportunities-saved', permissions, role, allowedAgents) && (
            <section className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
              <div className="flex items-center justify-between border-b border-[#f3f4f6] px-5 py-3.5">
                <h2 className="text-sm font-semibold text-[#111827]">Saved Opportunities</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('opportunities-saved')}
                  className="text-xs font-medium text-[#0f766e] hover:underline"
                >
                  View all
                </button>
              </div>
              {opportunitiesToEvaluate.length === 0 ? (
                <p className="px-5 py-6 text-xs text-[#6b7280]">No opportunities waiting for review.</p>
              ) : (
                <ul className="divide-y divide-[#f3f4f6]">
                  {opportunitiesToEvaluate.slice(0, 6).map((opp) => (
                    <li key={opp.id} className="flex items-center justify-between gap-3 px-5 py-3 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[#111827]">{opp.title}</div>
                        <div className="mt-0.5 truncate text-[#6b7280]">
                          {opp.procuringOrganization}
                          {opp.deadline ? ` · Due ${opp.deadline}` : ''}
                        </div>
                      </div>
                      <span className="shrink-0 text-[#6b7280]">{opp.internalStatus}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {canNavigateTo('quotations-followups', permissions, role, allowedAgents) && (
            <section className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
              <div className="flex items-center justify-between border-b border-[#f3f4f6] px-5 py-3.5">
                <h2 className="text-sm font-semibold text-[#111827]">Open Quotations</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('quotations-followups')}
                  className="text-xs font-medium text-[#0f766e] hover:underline"
                >
                  View all
                </button>
              </div>
              {openQuotes.length === 0 ? (
                <p className="px-5 py-6 text-xs text-[#6b7280]">No open quotations right now.</p>
              ) : (
                <ul className="divide-y divide-[#f3f4f6]">
                  {openQuotes.slice(0, 6).map((q) => (
                    <li key={q.id} className="flex items-center justify-between gap-3 px-5 py-3 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[#111827]">
                          {q.customerName}
                        </div>
                        <div className="mt-0.5 text-[#6b7280] tabular-nums">
                          <span className="font-mono">{q.quoteNumber}</span> · ${Math.round(q.totalAmount).toLocaleString()}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 font-medium ${
                          q.status === 'Pending Approval' ? 'text-[#b45309]' : 'text-[#6b7280]'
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
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#111827]">
            Welcome back, {firstName}
          </h1>
          {quickShortcuts.length > 0 && (
            <nav aria-label="Quick links" className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              {quickShortcuts.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => onNavigate(item.dest)}
                  className="font-medium text-[#6b7280] transition-colors hover:text-[#0f766e] hover:underline whitespace-nowrap"
                >
                  {item.label}
                </button>
              ))}
            </nav>
          )}
        </div>
      </div>

      {summary && (
        <section
          aria-label="Key metrics"
          className="grid grid-cols-2 gap-4 lg:grid-cols-4"
        >
          {permissions.viewCostsAndMargins && (
            <div className="rounded-xl border border-[#e5e7eb] bg-white px-5 py-4">
              <div className="text-xs font-medium text-[#6b7280]">Confirmed revenue</div>
              <div className="mt-2 text-2xl font-semibold tracking-tight text-[#111827] tabular-nums">
                ${Math.round(summary.sales.revenue).toLocaleString()}
              </div>
              <div className="mt-1 text-xs text-[#6b7280] tabular-nums">
                {summary.sales.orderCount} order{summary.sales.orderCount === 1 ? '' : 's'}
              </div>
            </div>
          )}
          <div className="rounded-xl border border-[#e5e7eb] bg-white px-5 py-4">
            <div className="text-xs font-medium text-[#6b7280]">Open quotations</div>
            <div className="mt-2 text-2xl font-semibold tracking-tight text-[#111827] tabular-nums">
              {openQuotes.length}
            </div>
            <div className="mt-1 text-xs text-[#6b7280] tabular-nums">
              ${Math.round(summary.sales.openQuotationsValue).toLocaleString()} total value
            </div>
          </div>
          <div className="rounded-xl border border-[#e5e7eb] bg-white px-5 py-4">
            <div className="text-xs font-medium text-[#6b7280]">Customer requests</div>
            <div className="mt-2 text-2xl font-semibold tracking-tight text-[#111827] tabular-nums">
              {pendingRfpDocs.length}
            </div>
            <div className="mt-1 text-xs text-[#6b7280] tabular-nums">
              {pendingReviewReqsCount} to review
            </div>
          </div>
          <div className="rounded-xl border border-[#e5e7eb] bg-white px-5 py-4">
            <div className="text-xs font-medium text-[#6b7280]">Products</div>
            <div className="mt-2 text-2xl font-semibold tracking-tight text-[#111827] tabular-nums">
              {data.products.length}
            </div>
            <div className="mt-1 text-xs text-[#6b7280] tabular-nums">
              {data.knowledgeDocs.length} document{data.knowledgeDocs.length === 1 ? '' : 's'}
            </div>
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-7">
          <section className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
            <div className="flex items-center justify-between border-b border-[#f3f4f6] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-[#111827]">Priorities</h2>
              <button
                type="button"
                onClick={() => onNavigate('home-activities')}
                className="text-xs font-medium text-[#0f766e] hover:underline"
              >
                View all ({activities.length})
              </button>
            </div>
            {activities.length === 0 ? (
              <p className="px-5 py-8 text-xs text-[#6b7280]">All caught up.</p>
            ) : (
              <ul className="divide-y divide-[#f3f4f6]">
                {activities.slice(0, 5).map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onNavigate(item.dest)}
                      className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors hover:bg-[#f9fafb]"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#111827]">{item.title}</div>
                        <div className="mt-0.5 text-xs text-[#6b7280]">{item.detail}</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        <span className={`text-xs font-medium ${PRIORITY_TEXT_CLASS[item.priority]}`}>
                          {item.priority}
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 text-[#9ca3af]" />
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {canNavigateTo('opportunities', permissions, role, allowedAgents) && (
            <section className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
              <div className="flex items-center justify-between border-b border-[#f3f4f6] px-5 py-3.5">
                <h2 className="text-sm font-semibold text-[#111827]">Opportunities</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('opportunities-saved')}
                  className="text-xs font-medium text-[#0f766e] hover:underline"
                >
                  Open saved
                </button>
              </div>
              {opportunitiesToEvaluate.length === 0 ? (
                <div className="px-5 py-6 text-xs text-[#6b7280]">
                  No opportunities waiting.{' '}
                  <button
                    type="button"
                    onClick={() => onNavigate('opportunities-discover')}
                    className="font-medium text-[#0f766e] hover:underline"
                  >
                    Find opportunities
                  </button>
                </div>
              ) : (
                <ul className="divide-y divide-[#f3f4f6]">
                  {opportunitiesToEvaluate.slice(0, 5).map((opp) => (
                    <li key={opp.id} className="flex items-center justify-between gap-3 px-5 py-3 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[#111827]">{opp.title}</div>
                        <div className="mt-0.5 truncate text-[#6b7280]">
                          {opp.procuringOrganization}
                          {opp.deadline ? ` · Due ${opp.deadline}` : ''}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 font-medium ${
                          opp.priority === 'High' ? 'text-[#b91c1c]' : 'text-[#6b7280]'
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

        <div className="space-y-6 lg:col-span-5">
          {canNavigateTo('requirements-solutions', permissions, role, allowedAgents) && (
            <section className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
              <div className="flex items-center justify-between border-b border-[#f3f4f6] px-5 py-3.5">
                <h2 className="text-sm font-semibold text-[#111827]">Customer Requests</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('requirements-rfps')}
                  className="text-xs font-medium text-[#0f766e] hover:underline"
                >
                  Open
                </button>
              </div>
              {pendingRfpDocs.length === 0 ? (
                <p className="px-5 py-6 text-xs text-[#6b7280]">No customer requests yet.</p>
              ) : (
                <ul className="divide-y divide-[#f3f4f6]">
                  {pendingRfpDocs.slice(0, 4).map((doc) => {
                    const pendingCount = (doc.extractedRequirements ?? []).filter(
                      (r) => r.reviewStatus === 'pending-review',
                    ).length;
                    return (
                      <li key={doc.id} className="flex items-center justify-between gap-3 px-5 py-3 text-xs">
                        <div className="min-w-0">
                          <div className="truncate font-medium text-[#111827]">{doc.title}</div>
                          <div className="mt-0.5 text-[#6b7280]">{doc.category}</div>
                        </div>
                        <span
                          className={`shrink-0 font-medium tabular-nums ${
                            pendingCount > 0 ? 'text-[#b45309]' : 'text-[#15803d]'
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
            <section className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
              <div className="flex items-center justify-between border-b border-[#f3f4f6] px-5 py-3.5">
                <h2 className="text-sm font-semibold text-[#111827]">Open Quotations</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('quotations-followups')}
                  className="text-xs font-medium text-[#0f766e] hover:underline"
                >
                  Follow-ups
                </button>
              </div>
              {openQuotes.length === 0 ? (
                <p className="px-5 py-6 text-xs text-[#6b7280]">No open quotations right now.</p>
              ) : (
                <ul className="divide-y divide-[#f3f4f6]">
                  {openQuotes.slice(0, 4).map((q) => (
                    <li key={q.id} className="flex items-center justify-between gap-3 px-5 py-3 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[#111827]">{q.customerName}</div>
                        <div className="mt-0.5 text-[#6b7280] tabular-nums">
                          <span className="font-mono">{q.quoteNumber}</span> · ${Math.round(q.totalAmount).toLocaleString()}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 font-medium ${
                          q.status === 'Pending Approval' ? 'text-[#b45309]' : 'text-[#6b7280]'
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

          <section className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
            <div className="border-b border-[#f3f4f6] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-[#111827]">Recently Viewed</h2>
            </div>
            {recentItems.length === 0 ? (
              <p className="px-5 py-6 text-xs text-[#6b7280]">
                Items you open will appear here.
              </p>
            ) : (
              <ul className="divide-y divide-[#f3f4f6]">
                {recentItems.slice(0, 5).map((item) => (
                  <li key={`${item.kind}-${item.id}`}>
                    <button
                      type="button"
                      onClick={() => {
                        if (item.kind === 'customer') onNavigate('customers-profile', { customerId: item.id });
                        else if (item.kind === 'product') onNavigate('products-catalogue', { productId: item.id });
                        else onNavigate('quotations-drafts');
                      }}
                      className="flex w-full items-center justify-between gap-2 px-5 py-2.5 text-left text-xs transition-colors hover:bg-[#f9fafb]"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[#111827]">{item.title}</div>
                        <div className="capitalize text-[#6b7280]">
                          {item.kind}
                          {item.subtitle ? ` · ${item.subtitle}` : ''}
                        </div>
                      </div>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#9ca3af]" />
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
