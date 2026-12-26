import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Eye,
  FileText,
  Mail,
  PackageCheck,
  RefreshCw,
  TrendingUp,
  UserPlus,
  Wrench,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import type {
  Customer360Profile,
  CustomerIntelligenceResult,
  CustomerOpportunityType,
  ReplenishmentRecommendation,
  RetentionClassification,
  SalesCopilotOpportunity,
} from '../engines/customerIntelligence.ts';
import { recordRecentlyViewed } from '../lib/recentlyViewed.ts';
import type { NavigationKey } from '../navigation.ts';
import type {
  AiWorkflowLaunchContext,
  AuthContext,
  KnowledgeDoc,
  RolePermissions,
} from '../types/enterprise.ts';
import { OutreachDraftModal } from './OutreachDraftModal.tsx';
import { CustomerIntakePanel } from './CustomerIntakePanel.tsx';
import { CustomerInteractionsPanel } from './CustomerInteractionsPanel.tsx';
import {
  EmptyState,
  FilterSelect,
  PageHeader,
  PaginationControls,
  SearchField,
  StatusBadge,
  ViewTabs,
  type BadgeTone,
} from './ui/WorkspacePrimitives.tsx';

type CustomerViewMode =
  | 'overview'
  | 'directory'
  | 'customers'
  | 'intakes'
  | 'replenishment'
  | 'retention'
  | 'opportunities';
type CustomerIntelligenceTab = CustomerViewMode;

interface Props {
  mode: CustomerViewMode;
  hideTabs?: boolean;
  onSelectSection?: (key: NavigationKey) => void;
  branchFilter: string;
  authUid: string;
  permissions?: RolePermissions;
  authContext?: AuthContext;
  availableBranches?: Array<{ id: string; name: string }>;
  focusedCustomerId?: string;
  onClearFocusedCustomer?: () => void;
  knowledgeDocs?: KnowledgeDoc[];
  onOpenDocument?: (doc: KnowledgeDoc, page?: number) => void;
  onStartRequirementsForCustomer?: (customer: { id: string; name: string }) => void;
  onViewCustomerAssets?: (customerName: string) => void;
  onPrepareQuotationForCustomer?: (customerId: string) => void;
  onPrepareQuotationForIntake?: (intakeId: string) => void;
  onOpenAiWithPrompt?: (prompt: string, context?: AiWorkflowLaunchContext) => void;
}

interface SalesCopilotOpportunitiesResponse {
  opportunities: SalesCopilotOpportunity[];
}

interface CustomerIntelligenceResponse extends CustomerIntelligenceResult {
  redactions: {
    customerPiiRedacted: boolean;
    customerFinancialsRedacted: boolean;
  };
}

const RETENTION_STATUSES: RetentionClassification[] = [
  'healthy',
  'monitor',
  'declining',
  'inactive',
  'insufficient-history',
];

const OPPORTUNITY_TYPES: CustomerOpportunityType[] = [
  'cross-sell',
  'up-sell',
  'replacement',
  'category-expansion',
];

function branchQuery(branchFilter: string): string {
  return branchFilter && branchFilter.toLowerCase() !== 'all'
    ? `?branchId=${encodeURIComponent(branchFilter)}`
    : '';
}

function formatCurrency(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(value);
}

function retentionTone(status: RetentionClassification): BadgeTone {
  switch (status) {
    case 'healthy':
      return 'success';
    case 'monitor':
      return 'info';
    case 'declining':
      return 'warning';
    case 'inactive':
      return 'danger';
    default:
      return 'neutral';
  }
}

function retentionLabel(status: RetentionClassification): string {
  switch (status) {
    case 'healthy':
      return 'Active';
    case 'monitor':
      return 'Watch';
    case 'declining':
      return 'Slowing';
    case 'inactive':
      return 'Quiet';
    default:
      return 'New';
  }
}

function priorityTone(priority: string): BadgeTone {
  if (priority === 'high') return 'danger';
  if (priority === 'medium') return 'warning';
  if (priority === 'low') return 'info';
  return 'neutral';
}

export const CustomersRetentionView: React.FC<Props> = ({
  mode,
  onSelectSection,
  branchFilter,
  authUid,
  permissions,
  authContext,
  availableBranches = [],
  focusedCustomerId,
  onClearFocusedCustomer,
  knowledgeDocs = [],
  onOpenDocument,
  onStartRequirementsForCustomer,
  onViewCustomerAssets,
  onPrepareQuotationForCustomer,
  onPrepareQuotationForIntake,
  onOpenAiWithPrompt,
}) => {
  const [activeTab, setActiveTab] = useState<CustomerIntelligenceTab>(mode);
  const [result, setResult] = useState<CustomerIntelligenceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copilotOpportunities, setCopilotOpportunities] = useState<SalesCopilotOpportunity[]>([]);
  const [copilotLoading, setCopilotLoading] = useState(false);
  const [copilotError, setCopilotError] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerSearch, setCustomerSearch] = useState('');
  const [relationshipFilter, setRelationshipFilter] = useState('all');
  const [retentionFilter, setRetentionFilter] = useState('all');
  const [replenishmentSearch, setReplenishmentSearch] = useState('');
  const [replenishmentPriority, setReplenishmentPriority] = useState('all');
  const [opportunitySearch, setOpportunitySearch] = useState('');
  const [opportunityType, setOpportunityType] = useState('all');
  const [outreachTarget, setOutreachTarget] = useState<{
    customerId: string;
    customerName: string;
    sku?: string;
    expectedDate?: string;
    contextLabel: string;
  } | null>(null);
  const requestId = useRef(0);

  const effectivePerms = permissions ?? authContext?.permissions;
  const canDraftOutreach = Boolean(
    effectivePerms?.viewCustomerPii &&
      (effectivePerms.createQuotations || effectivePerms.approveOutreach),
  );

  const loadIntelligence = useCallback(async () => {
    const request = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const payload = await apiRequestJson<CustomerIntelligenceResponse>(
        `/api/customer-intelligence${branchQuery(branchFilter)}`,
        { method: 'GET' },
      );
      if (request === requestId.current && authUid) {
        setResult(payload);
        setSelectedCustomerId((current) =>
          payload.profiles.some((profile) => profile.id === current)
            ? current
            : payload.profiles[0]?.id ?? '',
        );
      }
    } catch (loadError) {
      if (request === requestId.current) {
        setError(loadError instanceof Error ? loadError.message : 'Unable to load customers.');
        setResult(null);
      }
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, [authUid, branchFilter]);

  const loadCopilotOpportunities = useCallback(async () => {
    setCopilotLoading(true);
    setCopilotError('');
    try {
      const payload = await apiRequestJson<SalesCopilotOpportunitiesResponse>(
        `/api/sales-copilot/opportunities${branchQuery(branchFilter)}`,
        { method: 'GET' },
      );
      setCopilotOpportunities(Array.isArray(payload.opportunities) ? payload.opportunities : []);
    } catch (err) {
      setCopilotOpportunities([]);
      setCopilotError(err instanceof Error ? err.message : 'Unable to load pipeline items.');
    } finally {
      setCopilotLoading(false);
    }
  }, [branchFilter]);

  useEffect(() => {
    setActiveTab(mode);
  }, [mode]);

  useEffect(() => {
    void loadIntelligence();
    return () => {
      requestId.current += 1;
    };
  }, [loadIntelligence]);

  useEffect(() => {
    if (activeTab === 'retention' || activeTab === 'replenishment' || activeTab === 'opportunities') {
      void loadCopilotOpportunities();
    }
  }, [activeTab, loadCopilotOpportunities]);

  useEffect(() => {
    if (!focusedCustomerId || !result) return;
    if (result.profiles.some((p) => p.id === focusedCustomerId)) {
      setSelectedCustomerId(focusedCustomerId);
      setActiveTab('customers');
    }
    onClearFocusedCustomer?.();
  }, [focusedCustomerId, result, onClearFocusedCustomer]);

  const profiles = result?.profiles ?? [];
  const selectedCustomer = profiles.find((profile) => profile.id === selectedCustomerId);

  const matchingCustomers = useMemo(() => {
    const query = customerSearch.trim().toLowerCase();
    return profiles.filter((profile) => {
      const matchesSearch =
        !query ||
        `${profile.name} ${profile.segment} ${profile.city} ${profile.branchName ?? ''}`
          .toLowerCase()
          .includes(query);
      const matchesRel =
        relationshipFilter === 'all' || profile.relationshipClassification === relationshipFilter;
      return matchesSearch && matchesRel;
    });
  }, [profiles, customerSearch, relationshipFilter]);

  const retentionCustomers = useMemo(() => {
    const query = customerSearch.trim().toLowerCase();
    return profiles.filter((profile) => {
      const matchesSearch = !query || profile.name.toLowerCase().includes(query);
      const matchesStatus =
        retentionFilter === 'all'
          ? profile.retentionClassification !== 'healthy'
          : profile.retentionClassification === retentionFilter;
      return matchesSearch && matchesStatus;
    });
  }, [profiles, customerSearch, retentionFilter]);

  const matchingReplenishments = useMemo(() => {
    const query = replenishmentSearch.trim().toLowerCase();
    return (result?.replenishmentRecommendations ?? []).filter((rec) => {
      const matchesQ =
        !query ||
        `${rec.customerName} ${rec.productName} ${rec.productSku}`.toLowerCase().includes(query);
      const matchesP = replenishmentPriority === 'all' || rec.priority === replenishmentPriority;
      return matchesQ && matchesP;
    });
  }, [result, replenishmentSearch, replenishmentPriority]);

  const matchingOpportunities = useMemo(() => {
    const query = opportunitySearch.trim().toLowerCase();
    return copilotOpportunities.filter((opp) => {
      const matchesQ =
        !query ||
        `${opp.customerName} ${opp.relevantProductName} ${opp.relevantProductSku} ${opp.recommendedNextAction}`
          .toLowerCase()
          .includes(query);
      const matchesType = opportunityType === 'all' || opp.opportunityType === opportunityType;
      return matchesQ && matchesType;
    });
  }, [copilotOpportunities, opportunitySearch, opportunityType]);

  const customerPage = usePaginatedItems(matchingCustomers, 10);
  const retentionPage = usePaginatedItems(retentionCustomers, 10);
  const replenishmentPage = usePaginatedItems(matchingReplenishments, 8);
  const opportunityPage = usePaginatedItems(matchingOpportunities, 8);

  const openCustomer = (customerId: string) => {
    const profile = profiles.find((p) => p.id === customerId);
    setSelectedCustomerId(customerId);
    setActiveTab('customers');
    if (profile && authUid) {
      recordRecentlyViewed(authUid, {
        kind: 'customer',
        id: profile.id,
        title: profile.name,
        subtitle: profile.segment,
      });
    }
  };

  const atRiskCount = profiles.filter(
    (p) => p.retentionClassification === 'declining' || p.retentionClassification === 'inactive',
  ).length;

  const isRetentionHub =
    activeTab === 'retention' || activeTab === 'replenishment' || activeTab === 'opportunities';

  const pageTitle =
    activeTab === 'intakes'
      ? 'Leads & Intake'
      : isRetentionHub
        ? 'Retention & Pipeline'
        : activeTab === 'customers'
          ? selectedCustomer?.name ?? 'Customer Profile'
          : 'Customer Directory';

  const pageDescription =
    activeTab === 'intakes'
      ? 'Capture new leads, check for duplicates, and track follow-ups.'
      : isRetentionHub
        ? 'Follow up with quiet accounts, spot repeat orders, and manage your sales pipeline.'
        : activeTab === 'customers'
          ? 'Orders, documents, notes, and quick actions for this customer.'
          : 'Browse and open your customer accounts.';

  return (
    <div className="space-y-5">
      <PageHeader
        title={pageTitle}
        subtitle={pageDescription}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'customers' && (
              <button
                type="button"
                onClick={() => setActiveTab('directory')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#d1d5db] bg-white px-3 py-1.5 text-xs font-medium text-[#374151] hover:bg-[#f3f4f6]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Directory
              </button>
            )}
            {activeTab !== 'intakes' && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('intakes');
                  onSelectSection?.('customers-intake');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0d625b]"
              >
                <UserPlus className="h-3.5 w-3.5" />
                New Lead
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                void loadIntelligence();
                if (isRetentionHub) void loadCopilotOpportunities();
              }}
              disabled={loading}
              aria-label="Refresh"
              title="Refresh"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#d1d5db] bg-white text-[#6b7280] hover:bg-[#f3f4f6] hover:text-[#111827] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        }
      />

      {error && activeTab !== 'intakes' && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700" role="alert">
          {error}
        </div>
      )}

      {isRetentionHub && (
        <ViewTabs
          label="Retention & Pipeline sections"
          activeId={activeTab}
          onChange={setActiveTab}
          items={[
            {
              id: 'retention',
              label: (
                <>
                  <Activity className="h-3.5 w-3.5" />
                  At Risk
                </>
              ),
              badge: atRiskCount,
            },
            {
              id: 'replenishment',
              label: (
                <>
                  <PackageCheck className="h-3.5 w-3.5" />
                  Repeat Purchases
                </>
              ),
              badge: result?.replenishmentRecommendations.length ?? 0,
            },
            {
              id: 'opportunities',
              label: (
                <>
                  <TrendingUp className="h-3.5 w-3.5" />
                  Sales Pipeline
                </>
              ),
              badge: copilotOpportunities.length,
            },
          ]}
        />
      )}

      {/* LEADS & INTAKE */}
      {activeTab === 'intakes' ? (
        <CustomerIntakePanel
          branchFilter={branchFilter}
          defaultBranchId={authContext?.branchId || availableBranches[0]?.id || 'branch_addis_hq'}
          availableBranches={availableBranches}
          onPrepareQuotationForIntake={onPrepareQuotationForIntake}
          onOpenAiWithPrompt={onOpenAiWithPrompt}
        />
      ) : activeTab === 'opportunities' ? (
        /* SALES PIPELINE (moved from Opportunities) */
        <section className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#e5e7eb] bg-white p-3">
            <SearchField
              label="Search pipeline"
              value={opportunitySearch}
              onChange={setOpportunitySearch}
              placeholder="Search customer, product, or action…"
              className="min-w-48 flex-1"
            />
            <FilterSelect
              label="Type"
              value={opportunityType}
              onChange={setOpportunityType}
              options={[
                { value: 'all', label: 'All types' },
                ...OPPORTUNITY_TYPES.map((type) => ({
                  value: type,
                  label: type.replace('-', ' '),
                })),
              ]}
            />
          </div>

          {copilotError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
              {copilotError}
            </div>
          )}

          {copilotLoading ? (
            <div className="rounded-xl border border-[#e5e7eb] bg-white p-8 text-center text-xs text-[#6b7280]">
              Loading pipeline…
            </div>
          ) : matchingOpportunities.length === 0 ? (
            <EmptyState title="No pipeline items found">
              Try a different search or filter.
            </EmptyState>
          ) : (
            <>
              <div className="grid gap-3 lg:grid-cols-2">
                {opportunityPage.pageItems.map((opp) => (
                  <OpportunityCard
                    key={opp.id}
                    opportunity={opp}
                    onOpenCustomer={openCustomer}
                    canDraftOutreach={canDraftOutreach}
                    canCreateQuotations={Boolean(effectivePerms?.createQuotations)}
                    onStartSolution={
                      onStartRequirementsForCustomer
                        ? () =>
                            onStartRequirementsForCustomer({
                              id: opp.customerId,
                              name: opp.customerName,
                            })
                        : undefined
                    }
                    onDraftOutreach={() =>
                      setOutreachTarget({
                        customerId: opp.customerId,
                        customerName: opp.customerName,
                        sku: opp.relevantProductSku,
                        contextLabel: `Pipeline · ${opp.relevantProductSku}`,
                      })
                    }
                    onPrepareQuotation={onPrepareQuotationForCustomer}
                  />
                ))}
              </div>
              <PaginationControls
                page={opportunityPage.page}
                pageCount={opportunityPage.pageCount}
                pageSize={opportunityPage.pageSize}
                totalItems={opportunityPage.totalItems}
                onPageChange={opportunityPage.setPage}
                label="pipeline items"
              />
            </>
          )}
        </section>
      ) : loading && !result ? (
        <div className="rounded-xl border border-[#e5e7eb] bg-white p-8 text-center text-xs text-[#6b7280]">
          Loading customers…
        </div>
      ) : !result ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-xs text-red-700">
          <p>{error || 'Unable to load customers.'}</p>
          <button
            type="button"
            onClick={() => void loadIntelligence()}
            className="mt-3 rounded-lg border border-red-300 bg-white px-3 py-1.5 font-medium hover:bg-red-100"
          >
            Retry
          </button>
        </div>
      ) : profiles.length === 0 ? (
        <EmptyState title="No customers found">
          No customer accounts are available in this branch view.
        </EmptyState>
      ) : (
        <>
          {/* CUSTOMER DIRECTORY */}
          {(activeTab === 'directory' || activeTab === 'overview') && (
            <section className="space-y-4">
              <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
                <div className="flex flex-wrap items-center gap-3 border-b border-[#f3f4f6] p-4">
                  <SearchField
                    label="Search customers"
                    value={customerSearch}
                    onChange={setCustomerSearch}
                    placeholder="Search customer, segment, or branch…"
                    className="min-w-48 flex-1"
                  />
                  <select
                    value={relationshipFilter}
                    onChange={(e) => setRelationshipFilter(e.target.value)}
                    aria-label="Filter status"
                    className="rounded-lg border border-[#d1d5db] bg-white px-3 py-2 text-xs text-[#111827]"
                  >
                    <option value="all">All customers ({profiles.length})</option>
                    <option value="repeat">Repeat</option>
                    <option value="new">New</option>
                    <option value="single-purchase">Single order</option>
                    <option value="inactive">Quiet</option>
                  </select>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[680px] text-left text-xs">
                    <thead className="border-b border-[#e5e7eb] bg-[#f9fafb] text-[#6b7280]">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Customer</th>
                        <th className="px-3 py-2.5 font-medium">Segment</th>
                        <th className="px-3 py-2.5 font-medium">Status</th>
                        <th className="px-3 py-2.5 text-right font-medium">Orders</th>
                        <th className="px-3 py-2.5 font-medium">Last Order</th>
                        {!result.redactions?.customerFinancialsRedacted && (
                          <th className="px-3 py-2.5 text-right font-medium">Revenue</th>
                        )}
                        <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#f3f4f6]">
                      {matchingCustomers.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-8 text-center text-[#6b7280]">
                            No customers match your search.
                          </td>
                        </tr>
                      ) : (
                        customerPage.pageItems.map((profile) => (
                          <tr key={profile.id} className="hover:bg-[#f9fafb]">
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => openCustomer(profile.id)}
                                className="text-left font-semibold text-[#111827] hover:text-[#0f766e] hover:underline"
                              >
                                {profile.name}
                              </button>
                              <div className="mt-0.5 text-[11px] text-[#6b7280]">
                                {profile.branchId === 'unassigned'
                                  ? profile.city || 'Unassigned'
                                  : profile.branchName ?? profile.city}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-[#374151]">{profile.segment}</td>
                            <td className="px-3 py-3">
                              <StatusBadge tone={retentionTone(profile.retentionClassification)}>
                                {retentionLabel(profile.retentionClassification)}
                              </StatusBadge>
                            </td>
                            <td className="px-3 py-3 text-right tabular-nums text-[#374151]">
                              {profile.purchaseCount}
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap text-[#6b7280]">
                              {profile.lastPurchaseDate ?? '—'}
                            </td>
                            {!result.redactions?.customerFinancialsRedacted && (
                              <td className="px-3 py-3 text-right font-medium tabular-nums text-[#111827]">
                                {formatCurrency(profile.totalObservedRevenue)}
                              </td>
                            )}
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openCustomer(profile.id)}
                                  title="View customer"
                                  aria-label={`View ${profile.name}`}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#d1d5db] bg-white text-[#6b7280] hover:bg-[#f3f4f6] hover:text-[#111827]"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                </button>
                                {onStartRequirementsForCustomer && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onStartRequirementsForCustomer({
                                        id: profile.id,
                                        name: profile.name,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded-md bg-[#0f766e] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#0d625b]"
                                  >
                                    Prepare Solution
                                    <ArrowRight className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <PaginationControls
                  page={customerPage.page}
                  pageCount={customerPage.pageCount}
                  pageSize={customerPage.pageSize}
                  totalItems={customerPage.totalItems}
                  onPageChange={customerPage.setPage}
                  label="customers"
                />
              </div>
            </section>
          )}

          {/* CUSTOMER PROFILE */}
          {activeTab === 'customers' && (
            <CustomerDetail
              customer={selectedCustomer}
              knowledgeDocs={knowledgeDocs}
              financialsRestricted={result.redactions?.customerFinancialsRedacted ?? false}
              piiRestricted={result.redactions?.customerPiiRedacted ?? false}
              canDraftOutreach={canDraftOutreach}
              canCreateQuotations={Boolean(effectivePerms?.createQuotations)}
              onOpenDocument={onOpenDocument}
              onStartRequirementsForCustomer={onStartRequirementsForCustomer}
              onDraftOutreach={(customer) =>
                setOutreachTarget({
                  customerId: customer.id,
                  customerName: customer.name,
                  contextLabel: `Customer Follow-up · ${retentionLabel(customer.retentionClassification)}`,
                })
              }
              onViewCustomerAssets={onViewCustomerAssets}
              onPrepareQuotationForCustomer={onPrepareQuotationForCustomer}
              onOpenAiWithPrompt={onOpenAiWithPrompt}
            />
          )}

          {/* AT RISK / RETENTION */}
          {activeTab === 'retention' && (
            <section className="space-y-4">
              <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
                <div className="flex flex-wrap items-center gap-3 border-b border-[#f3f4f6] p-4">
                  <SearchField
                    label="Search customers"
                    value={customerSearch}
                    onChange={setCustomerSearch}
                    placeholder="Search customers…"
                    className="flex-1"
                  />
                  <select
                    value={retentionFilter}
                    onChange={(e) => setRetentionFilter(e.target.value)}
                    aria-label="Filter status"
                    className="rounded-lg border border-[#d1d5db] bg-white px-3 py-2 text-xs text-[#111827]"
                  >
                    <option value="all">Needs attention</option>
                    {RETENTION_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {retentionLabel(status)}
                      </option>
                    ))}
                  </select>
                </div>

                {retentionCustomers.length === 0 ? (
                  <div className="p-8">
                    <EmptyState title="All quiet accounts clear">
                      No customers currently match this filter.
                    </EmptyState>
                  </div>
                ) : (
                  <div className="divide-y divide-[#f3f4f6]">
                    {retentionPage.pageItems.map((profile) => (
                      <div
                        key={profile.id}
                        className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between hover:bg-[#f9fafb]"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openCustomer(profile.id)}
                              className="font-semibold text-[#111827] hover:text-[#0f766e] hover:underline"
                            >
                              {profile.name}
                            </button>
                            <StatusBadge tone={retentionTone(profile.retentionClassification)}>
                              {retentionLabel(profile.retentionClassification)}
                            </StatusBadge>
                          </div>
                          <p className="text-xs text-[#6b7280]">{profile.retentionExplanation}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openCustomer(profile.id)}
                            title="View customer"
                            aria-label={`View ${profile.name}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#d1d5db] bg-white text-[#6b7280] hover:bg-[#f3f4f6] hover:text-[#111827]"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          {canDraftOutreach && (
                            <button
                              type="button"
                              onClick={() =>
                                setOutreachTarget({
                                  customerId: profile.id,
                                  customerName: profile.name,
                                  contextLabel: `Follow-up · ${retentionLabel(profile.retentionClassification)}`,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-[#d1d5db] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#374151] hover:bg-[#f3f4f6]"
                            >
                              <Mail className="h-3.5 w-3.5" />
                              Message
                            </button>
                          )}
                          {onStartRequirementsForCustomer && (
                            <button
                              type="button"
                              onClick={() =>
                                onStartRequirementsForCustomer({
                                  id: profile.id,
                                  name: profile.name,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-md bg-[#0f766e] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#0d625b]"
                            >
                              Prepare Solution
                              <ArrowRight className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <PaginationControls
                  page={retentionPage.page}
                  pageCount={retentionPage.pageCount}
                  pageSize={retentionPage.pageSize}
                  totalItems={retentionPage.totalItems}
                  onPageChange={retentionPage.setPage}
                  label="customers"
                />
              </div>
            </section>
          )}

          {/* REPEAT PURCHASES / REPLENISHMENT */}
          {activeTab === 'replenishment' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#e5e7eb] bg-white p-3">
                <SearchField
                  label="Search repeat purchases"
                  value={replenishmentSearch}
                  onChange={setReplenishmentSearch}
                  placeholder="Search customer or product…"
                  className="flex-1"
                />
                <FilterSelect
                  label="Priority"
                  value={replenishmentPriority}
                  onChange={setReplenishmentPriority}
                  options={[
                    { value: 'all', label: 'All priorities' },
                    { value: 'high', label: 'High priority' },
                    { value: 'medium', label: 'Medium priority' },
                    { value: 'low', label: 'Low priority' },
                  ]}
                />
              </div>

              {matchingReplenishments.length === 0 ? (
                <EmptyState title="No repeat orders due">
                  No reorder reminders match your current filter.
                </EmptyState>
              ) : (
                <div className="grid gap-3 lg:grid-cols-2">
                  {replenishmentPage.pageItems.map((rec) => (
                    <ReplenishmentCard
                      key={rec.id}
                      recommendation={rec}
                      onOpenCustomer={openCustomer}
                      canDraftOutreach={canDraftOutreach}
                      onStartSolution={
                        onStartRequirementsForCustomer
                          ? () =>
                              onStartRequirementsForCustomer({
                                id: rec.customerId,
                                name: rec.customerName,
                              })
                          : undefined
                      }
                      onDraftOutreach={() =>
                        setOutreachTarget({
                          customerId: rec.customerId,
                          customerName: rec.customerName,
                          sku: rec.productSku,
                          expectedDate: rec.expectedNextPurchaseDate,
                          contextLabel: `Reorder · ${rec.productSku}`,
                        })
                      }
                    />
                  ))}
                </div>
              )}

              <PaginationControls
                page={replenishmentPage.page}
                pageCount={replenishmentPage.pageCount}
                pageSize={replenishmentPage.pageSize}
                totalItems={replenishmentPage.totalItems}
                onPageChange={replenishmentPage.setPage}
                label="repeat purchases"
              />
            </section>
          )}
        </>
      )}

      {outreachTarget && (
        <OutreachDraftModal
          open={true}
          onClose={() => setOutreachTarget(null)}
          customerId={outreachTarget.customerId}
          customerName={outreachTarget.customerName}
          defaultSku={outreachTarget.sku}
          defaultExpectedDate={outreachTarget.expectedDate}
          contextLabel={outreachTarget.contextLabel}
          onOpenAiWithPrompt={onOpenAiWithPrompt}
        />
      )}
    </div>
  );
};

function CustomerDetail({
  customer,
  knowledgeDocs = [],
  financialsRestricted,
  piiRestricted,
  canDraftOutreach,
  canCreateQuotations,
  onOpenDocument,
  onStartRequirementsForCustomer,
  onDraftOutreach,
  onViewCustomerAssets,
  onPrepareQuotationForCustomer,
  onOpenAiWithPrompt,
}: {
  customer?: Customer360Profile;
  knowledgeDocs?: KnowledgeDoc[];
  financialsRestricted: boolean;
  piiRestricted: boolean;
  canDraftOutreach: boolean;
  canCreateQuotations: boolean;
  onOpenDocument?: (doc: KnowledgeDoc, page?: number) => void;
  onStartRequirementsForCustomer?: (customer: { id: string; name: string }) => void;
  onDraftOutreach: (customer: Customer360Profile) => void;
  onViewCustomerAssets?: (customerName: string) => void;
  onPrepareQuotationForCustomer?: (customerId: string) => void;
  onOpenAiWithPrompt?: (prompt: string, context?: AiWorkflowLaunchContext) => void;
}) {
  const purchaseHistoryPage = usePaginatedItems(customer?.purchaseHistory ?? [], 6);
  const customerDocs = useMemo(() => {
    if (!customer) return [];
    const nameLower = customer.name.toLowerCase();
    return knowledgeDocs.filter(
      (doc) =>
        doc.linkedCustomerId === customer.id ||
        (doc.linkedOpportunityRef && doc.linkedOpportunityRef.toLowerCase().includes(nameLower)) ||
        doc.title.toLowerCase().includes(nameLower),
    );
  }, [customer, knowledgeDocs]);

  if (!customer) {
    return (
      <div className="rounded-xl border border-dashed border-[#d1d5db] bg-white p-10 text-center text-xs text-[#6b7280]">
        Select a customer from the directory to view their profile.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-4 rounded-xl border border-[#e5e7eb] bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold text-[#111827]">{customer.name}</h2>
              <StatusBadge tone={retentionTone(customer.retentionClassification)}>
                {retentionLabel(customer.retentionClassification)}
              </StatusBadge>
            </div>
            <p className="mt-0.5 text-xs text-[#6b7280]">
              {customer.segment} · {customer.branchName ?? customer.city}
              {!piiRestricted && customer.contact?.email ? ` · ${customer.contact.email}` : ''}
              {!piiRestricted && customer.contact?.phone ? ` · ${customer.contact.phone}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onStartRequirementsForCustomer && (
              <button
                type="button"
                onClick={() =>
                  onStartRequirementsForCustomer({ id: customer.id, name: customer.name })
                }
                className="inline-flex items-center gap-1 rounded-md bg-[#0f766e] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#0d625b]"
              >
                Prepare Solution
                <ArrowRight className="h-3 w-3" />
              </button>
            )}
            {onPrepareQuotationForCustomer && canCreateQuotations && (
              <button
                type="button"
                onClick={() => onPrepareQuotationForCustomer(customer.id)}
                className="inline-flex items-center gap-1 rounded-md border border-[#d1d5db] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#374151] hover:bg-[#f3f4f6]"
              >
                <FileText className="h-3.5 w-3.5" />
                Create Quote
              </button>
            )}
            {canDraftOutreach && (
              <button
                type="button"
                onClick={() => onDraftOutreach(customer)}
                className="inline-flex items-center gap-1 rounded-md border border-[#d1d5db] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#374151] hover:bg-[#f3f4f6]"
              >
                <Mail className="h-3.5 w-3.5" />
                Message
              </button>
            )}
            {onViewCustomerAssets && (
              <button
                type="button"
                onClick={() => onViewCustomerAssets(customer.name)}
                className="inline-flex items-center gap-1 rounded-md border border-[#d1d5db] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#374151] hover:bg-[#f3f4f6]"
              >
                <Wrench className="h-3.5 w-3.5" />
                Equipment &amp; Service
              </button>
            )}
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-3 border-t border-[#f3f4f6] pt-4 sm:grid-cols-4">
          <div className="rounded-lg bg-[#f9fafb] p-3">
            <dt className="text-[11px] text-[#6b7280]">Orders</dt>
            <dd className="mt-0.5 text-base font-semibold tabular-nums text-[#111827]">
              {customer.purchaseCount}
            </dd>
          </div>
          <div className="rounded-lg bg-[#f9fafb] p-3">
            <dt className="text-[11px] text-[#6b7280]">Last Order</dt>
            <dd className="mt-0.5 text-sm font-semibold text-[#111827]">
              {customer.lastPurchaseDate ?? '—'}
            </dd>
          </div>
          <div className="rounded-lg bg-[#f9fafb] p-3">
            <dt className="text-[11px] text-[#6b7280]">Total Spent</dt>
            <dd className="mt-0.5 text-base font-semibold tabular-nums text-[#111827]">
              {financialsRestricted ? '—' : formatCurrency(customer.totalObservedRevenue)}
            </dd>
          </div>
          <div className="rounded-lg bg-[#f9fafb] p-3">
            <dt className="text-[11px] text-[#6b7280]">Avg. Order</dt>
            <dd className="mt-0.5 text-base font-semibold tabular-nums text-[#111827]">
              {financialsRestricted ? '—' : formatCurrency(customer.averageOrderValue)}
            </dd>
          </div>
        </dl>
      </div>

      {/* Documents */}
      <div className="rounded-xl border border-[#e5e7eb] bg-white p-5 space-y-3">
        <h3 className="text-sm font-semibold text-[#111827]">
          Documents &amp; RFPs ({customerDocs.length})
        </h3>
        {customerDocs.length === 0 ? (
          <p className="text-xs text-[#6b7280]">No linked documents yet.</p>
        ) : (
          <ul className="divide-y divide-[#f3f4f6]">
            {customerDocs.map((doc) => (
              <li key={doc.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                <div className="min-w-0">
                  <div className="truncate font-medium text-[#111827]">{doc.title}</div>
                  <div className="text-[11px] text-[#6b7280]">{doc.category}</div>
                </div>
                {onOpenDocument && (
                  <button
                    type="button"
                    onClick={() => onOpenDocument(doc)}
                    title="View document"
                    aria-label={`View ${doc.title}`}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#d1d5db] bg-white text-[#6b7280] hover:bg-[#f3f4f6] hover:text-[#111827]"
                  >
                    <Eye className="h-3.5 w-3.5" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Purchase History */}
      <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
        <div className="border-b border-[#f3f4f6] px-5 py-3">
          <h3 className="text-sm font-semibold text-[#111827]">Order History</h3>
        </div>
        {customer.purchaseHistory.length === 0 ? (
          <p className="p-5 text-xs text-[#6b7280]">No past orders recorded.</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#e5e7eb] bg-[#f9fafb] text-[#6b7280]">
                  <tr>
                    <th className="px-5 py-2.5 font-medium">Date</th>
                    <th className="px-3 py-2.5 font-medium">Products</th>
                    {!financialsRestricted && (
                      <th className="px-5 py-2.5 text-right font-medium">Total</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f3f4f6]">
                  {purchaseHistoryPage.pageItems.map((purchase) => (
                    <tr key={`${purchase.orderNumber}:${purchase.orderDate ?? 'undated'}`}>
                      <td className="px-5 py-3 align-top whitespace-nowrap text-[#6b7280]">
                        {purchase.orderDate ?? '—'}
                      </td>
                      <td className="px-3 py-3 text-[#111827]">
                        {purchase.items.map((item) => (
                          <div key={`${purchase.orderNumber}:${item.productId}`}>
                            {item.productName}{' '}
                            <span className="text-[#6b7280]">× {item.quantity}</span>
                          </div>
                        ))}
                      </td>
                      {!financialsRestricted && (
                        <td className="px-5 py-3 text-right font-medium tabular-nums text-[#111827]">
                          {formatCurrency(purchase.observedRevenue)}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationControls
              page={purchaseHistoryPage.page}
              pageCount={purchaseHistoryPage.pageCount}
              pageSize={purchaseHistoryPage.pageSize}
              totalItems={purchaseHistoryPage.totalItems}
              onPageChange={purchaseHistoryPage.setPage}
              label="orders"
            />
          </>
        )}
      </div>

      <CustomerInteractionsPanel
        customerId={customer.id}
        entityName={customer.name}
        entityLabel="Customer"
        branchId={customer.branchId || 'branch_addis_hq'}
        onAnalyzeWithAi={onOpenAiWithPrompt}
        onOpenQuotation={
          onPrepareQuotationForCustomer && canCreateQuotations
            ? () => onPrepareQuotationForCustomer(customer.id)
            : undefined
        }
      />
    </div>
  );
}

function ReplenishmentCard({
  recommendation,
  onOpenCustomer,
  canDraftOutreach,
  onStartSolution,
  onDraftOutreach,
}: {
  recommendation: ReplenishmentRecommendation;
  onOpenCustomer: (customerId: string) => void;
  canDraftOutreach: boolean;
  onStartSolution?: () => void;
  onDraftOutreach: () => void;
}) {
  return (
    <article className="flex flex-col justify-between gap-3 rounded-xl border border-[#e5e7eb] bg-white p-4">
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-3">
          <div>
            <button
              type="button"
              onClick={() => onOpenCustomer(recommendation.customerId)}
              className="text-sm font-semibold text-[#111827] hover:text-[#0f766e] hover:underline"
            >
              {recommendation.customerName}
            </button>
            <div className="mt-0.5 text-xs text-[#374151]">{recommendation.productName}</div>
            <div className="font-mono text-[11px] text-[#6b7280]">{recommendation.productSku}</div>
          </div>
          <StatusBadge tone={priorityTone(recommendation.priority)}>
            {recommendation.priority}
          </StatusBadge>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#6b7280]">
          <span>Last order: {recommendation.lastPurchaseDate}</span>
          <span>Every ~{recommendation.historicalIntervalDays} days</span>
          <span>Next due: <strong className="text-[#111827]">{recommendation.expectedNextPurchaseDate}</strong></span>
        </div>
      </div>

      <div className="flex items-center justify-end gap-1.5 border-t border-[#f3f4f6] pt-3">
        <button
          type="button"
          onClick={() => onOpenCustomer(recommendation.customerId)}
          title="View customer"
          aria-label={`View ${recommendation.customerName}`}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#d1d5db] bg-white text-[#6b7280] hover:bg-[#f3f4f6] hover:text-[#111827]"
        >
          <Eye className="h-3.5 w-3.5" />
        </button>
        {canDraftOutreach && (
          <button
            type="button"
            onClick={onDraftOutreach}
            className="inline-flex items-center gap-1 rounded-md border border-[#d1d5db] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#374151] hover:bg-[#f3f4f6]"
          >
            <Mail className="h-3.5 w-3.5" />
            Message
          </button>
        )}
        {onStartSolution && (
          <button
            type="button"
            onClick={onStartSolution}
            className="inline-flex items-center gap-1 rounded-md bg-[#0f766e] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#0d625b]"
          >
            Prepare Solution
            <ArrowRight className="h-3 w-3" />
          </button>
        )}
      </div>
    </article>
  );
}

function OpportunityCard({
  opportunity,
  onOpenCustomer,
  canDraftOutreach,
  canCreateQuotations,
  onStartSolution,
  onDraftOutreach,
  onPrepareQuotation,
}: {
  opportunity: SalesCopilotOpportunity;
  onOpenCustomer: (customerId: string) => void;
  canDraftOutreach: boolean;
  canCreateQuotations: boolean;
  onStartSolution?: () => void;
  onDraftOutreach: () => void;
  onPrepareQuotation?: (customerId: string) => void;
}) {
  return (
    <article className="flex flex-col justify-between gap-3 rounded-xl border border-[#e5e7eb] bg-white p-4">
      <div className="space-y-1.5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <button
              type="button"
              onClick={() => onOpenCustomer(opportunity.customerId)}
              className="text-sm font-semibold text-[#111827] hover:text-[#0f766e] hover:underline"
            >
              {opportunity.customerName}
            </button>
            <div className="mt-0.5 text-xs font-medium text-[#374151]">
              {opportunity.relevantProductName}{' '}
              <span className="font-mono text-[#6b7280]">({opportunity.relevantProductSku})</span>
            </div>
          </div>
          <StatusBadge tone="neutral">
            {opportunity.opportunityType.replace('-', ' ')}
          </StatusBadge>
        </div>
        <p className="text-xs text-[#6b7280]">{opportunity.recommendedNextAction}</p>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-[#f3f4f6] pt-3">
        <button
          type="button"
          onClick={() => onOpenCustomer(opportunity.customerId)}
          title="View customer"
          aria-label={`View ${opportunity.customerName}`}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#d1d5db] bg-white text-[#6b7280] hover:bg-[#f3f4f6] hover:text-[#111827]"
        >
          <Eye className="h-3.5 w-3.5" />
        </button>
        {canDraftOutreach && (
          <button
            type="button"
            onClick={onDraftOutreach}
            className="inline-flex items-center gap-1 rounded-md border border-[#d1d5db] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#374151] hover:bg-[#f3f4f6]"
          >
            <Mail className="h-3.5 w-3.5" />
            Message
          </button>
        )}
        {onPrepareQuotation && canCreateQuotations && (
          <button
            type="button"
            onClick={() => onPrepareQuotation(opportunity.customerId)}
            className="inline-flex items-center gap-1 rounded-md border border-[#d1d5db] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#374151] hover:bg-[#f3f4f6]"
          >
            <FileText className="h-3.5 w-3.5" />
            Create Quote
          </button>
        )}
        {onStartSolution && (
          <button
            type="button"
            onClick={onStartSolution}
            className="inline-flex items-center gap-1 rounded-md bg-[#0f766e] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#0d625b]"
          >
            Prepare Solution
            <ArrowRight className="h-3 w-3" />
          </button>
        )}
      </div>
    </article>
  );
}
