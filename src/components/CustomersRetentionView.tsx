import { UsersRound } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Eye,
  FileText,
  Mail,
  RefreshCw,
  Sparkles,
  TrendingUp,
  UserPlus,
  Users,
  Wrench,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import type {
  Customer360Profile,
  CustomerIntelligenceResult,
  CustomerOpportunityType,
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
  onStartRequirementsForCustomer?: (customer: {
    id: string;
    name: string;
    productSku?: string;
    title?: string;
    notes?: string;
    autoPrepareWithAi?: boolean;
  }) => void;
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
  const [followUpSubTab, setFollowUpSubTab] = useState<'all' | 'attention' | 'opportunities'>('all');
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
    if (mode === 'opportunities') {
      setFollowUpSubTab('opportunities');
    } else if (mode === 'retention' || mode === 'replenishment') {
      setFollowUpSubTab('all');
    }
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
          ? profile.retentionClassification === 'declining' ||
            profile.retentionClassification === 'inactive'
          : profile.retentionClassification === retentionFilter;
      return matchesSearch && matchesStatus;
    });
  }, [profiles, customerSearch, retentionFilter]);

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
      ? 'Add Customers'
      : isRetentionHub
        ? 'Customer Follow-ups'
        : activeTab === 'customers'
          ? selectedCustomer?.name ?? 'Customer Profile'
          : 'Customer Directory';

  const pageDescription =
    activeTab === 'intakes'
      ? 'Save new customer contacts, check for duplicates, and add them to your directory when ready.'
      : isRetentionHub
        ? 'See all your customers, check who needs a follow-up, and spot sales opportunities.'
        : activeTab === 'customers'
          ? 'Orders, documents, notes, and quick actions for this customer.'
          : 'Browse and open your customer accounts.';

  return (
    <div className="space-y-5">
      <PageHeader
        icon={<UsersRound />}
        title={pageTitle}
        subtitle={pageDescription}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'customers' && (
              <button
                type="button"
                onClick={() => setActiveTab('directory')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-copy hover:bg-mist"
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
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Add Customer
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
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-edge bg-surface text-muted hover:bg-mist hover:text-ink disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        }
      />

      {error && activeTab !== 'intakes' && (
        <div className="rounded-lg border border-danger/25 bg-danger-soft px-4 py-3 text-xs text-danger" role="alert">
          {error}
        </div>
      )}

      {isRetentionHub && (
        <ViewTabs
          label="Customer Follow-ups sections"
          activeId={followUpSubTab}
          onChange={(next) => {
            setFollowUpSubTab(next);
            setActiveTab(next === 'opportunities' ? 'opportunities' : 'retention');
          }}
          items={[
            {
              id: 'all',
              label: (
                <>
                  <Users className="h-3.5 w-3.5" />
                  All Customers
                </>
              ),
              badge: profiles.length,
            },
            {
              id: 'attention',
              label: (
                <>
                  <Activity className="h-3.5 w-3.5" />
                  Needs Attention
                </>
              ),
              badge: atRiskCount,
            },
            {
              id: 'opportunities',
              label: (
                <>
                  <TrendingUp className="h-3.5 w-3.5" />
                  Opportunities
                </>
              ),
              badge: copilotOpportunities.length,
            },
          ]}
        />
      )}

      {/* NEW LEADS */}
      {activeTab === 'intakes' ? (
        <CustomerIntakePanel
          branchFilter={branchFilter}
          defaultBranchId={authContext?.branchId || availableBranches[0]?.id || 'branch_addis_hq'}
          availableBranches={availableBranches}
          onPrepareQuotationForIntake={onPrepareQuotationForIntake}
          onOpenAiWithPrompt={onOpenAiWithPrompt}
        />
      ) : isRetentionHub && followUpSubTab === 'opportunities' ? (
        /* OPPORTUNITIES (cross-sell / up-sell / replacement) */
        <section className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface p-3">
            <SearchField
              label="Search pipeline"
              value={opportunitySearch}
              onChange={setOpportunitySearch}
              placeholder="Search customer, product, or action…"
              className="w-full min-w-0 sm:flex-1"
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
            <div className="rounded-lg border border-danger/25 bg-danger-soft px-4 py-3 text-xs text-danger">
              {copilotError}
            </div>
          )}

          {copilotLoading ? (
            <div className="rounded-xl border border-line bg-surface p-8 text-center text-xs text-muted">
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
                        ? () => {
                            const humanizedPrompt = buildHumanizedOpportunityPrompt(opp);
                            onStartRequirementsForCustomer({
                              id: opp.customerId,
                              name: opp.customerName,
                              productSku: opp.relevantProductSku,
                              title: `${opp.customerName} — ${opp.relevantProductName}`,
                              notes: `${humanizedPrompt}\n\nOpportunity reason: ${opp.recommendedNextAction}`,
                              autoPrepareWithAi: true,
                            });
                          }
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
        <div className="rounded-xl border border-line bg-surface p-8 text-center text-xs text-muted">
          Loading customers…
        </div>
      ) : !result ? (
        <div className="rounded-xl border border-danger/25 bg-danger-soft p-6 text-xs text-danger">
          <p>{error || 'Unable to load customers.'}</p>
          <button
            type="button"
            onClick={() => void loadIntelligence()}
            className="mt-3 rounded-lg border border-danger/25 bg-surface px-3 py-1.5 font-medium hover:bg-danger-soft"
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
          {/* CUSTOMER DIRECTORY & ALL CUSTOMERS IN FOLLOW-UPS */}
          {(activeTab === 'directory' ||
            activeTab === 'overview' ||
            (isRetentionHub && followUpSubTab === 'all')) && (
            <section className="space-y-4">
              <div className="overflow-hidden rounded-xl border border-line bg-surface">
                <div className="flex flex-wrap items-center gap-3 border-b border-mist p-4">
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
                    className="w-full sm:w-auto rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink"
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
                    <thead className="border-b border-line bg-wash text-muted">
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
                    <tbody className="divide-y divide-mist">
                      {matchingCustomers.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-8 text-center text-muted">
                            No customers match your search.
                          </td>
                        </tr>
                      ) : (
                        customerPage.pageItems.map((profile) => (
                          <tr key={profile.id} className="hover:bg-wash">
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => openCustomer(profile.id)}
                                className="text-left font-semibold text-ink hover:text-brand hover:underline"
                              >
                                {profile.name}
                              </button>
                              <div className="mt-0.5 text-[11px] text-muted">
                                {profile.branchId === 'unassigned'
                                  ? profile.city || 'Unassigned'
                                  : profile.branchName ?? profile.city}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-copy">{profile.segment}</td>
                            <td className="px-3 py-3">
                              <StatusBadge tone={retentionTone(profile.retentionClassification)}>
                                {retentionLabel(profile.retentionClassification)}
                              </StatusBadge>
                            </td>
                            <td className="px-3 py-3 text-right tabular-nums text-copy">
                              {profile.purchaseCount}
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap text-muted">
                              {profile.lastPurchaseDate ?? '—'}
                            </td>
                            {!result.redactions?.customerFinancialsRedacted && (
                              <td className="px-3 py-3 text-right font-medium tabular-nums text-ink">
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
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-edge bg-surface text-muted hover:bg-mist hover:text-ink"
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
                                    className="inline-flex items-center gap-1 rounded-md bg-brand px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-dark"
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

          {/* NEEDS ATTENTION / FOLLOW-UPS */}
          {isRetentionHub && followUpSubTab === 'attention' && (
            <section className="space-y-4">
              <div className="overflow-hidden rounded-xl border border-line bg-surface">
                <div className="flex flex-wrap items-center gap-3 border-b border-mist p-4">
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
                    className="rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink"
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
                  <div className="divide-y divide-mist">
                    {retentionPage.pageItems.map((profile) => (
                      <div
                        key={profile.id}
                        className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between hover:bg-wash"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openCustomer(profile.id)}
                              className="font-semibold text-ink hover:text-brand hover:underline"
                            >
                              {profile.name}
                            </button>
                            <StatusBadge tone={retentionTone(profile.retentionClassification)}>
                              {retentionLabel(profile.retentionClassification)}
                            </StatusBadge>
                          </div>
                          <p className="text-xs text-muted">{profile.retentionExplanation}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openCustomer(profile.id)}
                            title="View customer"
                            aria-label={`View ${profile.name}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-edge bg-surface text-muted hover:bg-mist hover:text-ink"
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
                              className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1.5 text-[11px] font-medium text-copy hover:bg-mist"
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
                              className="inline-flex items-center gap-1 rounded-md bg-brand px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-dark"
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
  onStartRequirementsForCustomer?: (customer: {
    id: string;
    name: string;
    productSku?: string;
    title?: string;
    notes?: string;
    autoPrepareWithAi?: boolean;
  }) => void;
  onDraftOutreach: (customer: Customer360Profile) => void;
  onViewCustomerAssets?: (customerName: string) => void;
  onPrepareQuotationForCustomer?: (customerId: string) => void;
  onOpenAiWithPrompt?: (prompt: string, context?: AiWorkflowLaunchContext) => void;
}) {
  const [profileTab, setProfileTab] = useState<'notes' | 'orders' | 'documents'>('notes');
  const [docSearch, setDocSearch] = useState('');
  const [orderSearch, setOrderSearch] = useState('');

  useEffect(() => {
    setProfileTab('notes');
    setDocSearch('');
    setOrderSearch('');
  }, [customer?.id]);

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

  const filteredCustomerDocs = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    if (!q) return customerDocs;
    return customerDocs.filter((doc) =>
      `${doc.title} ${doc.category} ${doc.linkedOpportunityRef ?? ''}`.toLowerCase().includes(q),
    );
  }, [customerDocs, docSearch]);

  const filteredOrders = useMemo(() => {
    const list = customer?.purchaseHistory ?? [];
    const q = orderSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((p) =>
      `${p.orderNumber} ${p.orderDate ?? ''} ${p.items.map((i) => i.productName).join(' ')}`
        .toLowerCase()
        .includes(q),
    );
  }, [customer?.purchaseHistory, orderSearch]);

  const purchaseHistoryPage = usePaginatedItems(filteredOrders, 8);
  const docsPage = usePaginatedItems(filteredCustomerDocs, 8);

  if (!customer) {
    return (
      <div className="rounded-xl border border-dashed border-edge bg-surface p-10 text-center text-xs text-muted">
        Select a customer from the directory to view their profile.
      </div>
    );
  }

  const initials = customer.name
    .replace(/\(demo\)/gi, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-xs">
        {/* Top identity + actions row */}
        <div className="flex flex-col gap-4 p-5 sm:p-6 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex min-w-0 items-start gap-3.5">
            <div
              aria-hidden="true"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-sm font-bold text-brand-dark border border-brand/20"
            >
              {initials || 'CU'}
            </div>
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-lg font-bold tracking-tight text-ink">
                  {customer.name}
                </h2>
                <StatusBadge tone={retentionTone(customer.retentionClassification)}>
                  {retentionLabel(customer.retentionClassification)}
                </StatusBadge>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                <span className="font-medium text-copy">{customer.segment}</span>
                <span>·</span>
                <span>{customer.branchName ?? customer.city}</span>
                {!piiRestricted && customer.contact?.email && (
                  <>
                    <span>·</span>
                    <span className="truncate">{customer.contact.email}</span>
                  </>
                )}
                {!piiRestricted && customer.contact?.phone && (
                  <>
                    <span>·</span>
                    <span className="tabular-nums">{customer.contact.phone}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onStartRequirementsForCustomer && (
              <button
                type="button"
                onClick={() =>
                  onStartRequirementsForCustomer({ id: customer.id, name: customer.name })
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-brand-dark"
              >
                Prepare Solution
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
            {onPrepareQuotationForCustomer && canCreateQuotations && (
              <button
                type="button"
                onClick={() => onPrepareQuotationForCustomer(customer.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-medium text-ink transition-colors hover:bg-mist"
              >
                <FileText className="h-3.5 w-3.5 text-muted" />
                Create Quote
              </button>
            )}
            {canDraftOutreach && (
              <button
                type="button"
                onClick={() => onDraftOutreach(customer)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-medium text-ink transition-colors hover:bg-mist"
              >
                <Mail className="h-3.5 w-3.5 text-muted" />
                Message
              </button>
            )}
            {onViewCustomerAssets && (
              <button
                type="button"
                onClick={() => onViewCustomerAssets(customer.name)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-medium text-ink transition-colors hover:bg-mist"
              >
                <Wrench className="h-3.5 w-3.5 text-muted" />
                Warranties &amp; Service
              </button>
            )}
          </div>
        </div>

        {/* Clean divided KPI bar */}
        <dl className="grid grid-cols-2 divide-x divide-y divide-mist border-t border-mist bg-wash/60 sm:grid-cols-4 sm:divide-y-0">
          <div className="px-5 py-3.5">
            <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">Orders</dt>
            <dd className="mt-1 text-lg font-bold tabular-nums text-ink">
              {customer.purchaseCount}
            </dd>
          </div>
          <div className="px-5 py-3.5">
            <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">Last Order</dt>
            <dd className="mt-1 text-sm font-semibold tabular-nums text-ink">
              {customer.lastPurchaseDate ?? '—'}
            </dd>
          </div>
          <div className="px-5 py-3.5">
            <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">Total Spent</dt>
            <dd className="mt-1 text-lg font-bold tabular-nums text-ink">
              {financialsRestricted ? '—' : formatCurrency(customer.totalObservedRevenue)}
            </dd>
          </div>
          <div className="px-5 py-3.5">
            <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">Avg. Order</dt>
            <dd className="mt-1 text-lg font-bold tabular-nums text-ink">
              {financialsRestricted ? '—' : formatCurrency(customer.averageOrderValue)}
            </dd>
          </div>
        </dl>
      </div>

      <ViewTabs
        label="Customer detail sections"
        activeId={profileTab}
        onChange={setProfileTab}
        items={[
          { id: 'notes', label: 'Notes & Follow-ups' },
          { id: 'orders', label: 'Orders', badge: customer.purchaseHistory.length },
          { id: 'documents', label: 'Documents & RFPs', badge: customerDocs.length },
        ]}
      />

      {profileTab === 'notes' && (
        <CustomerInteractionsPanel
          customerId={customer.id}
          entityName={customer.name}
          entityLabel="Customer"
          branchId={customer.branchId || 'branch_addis_hq'}
          onAnalyzeWithAi={onOpenAiWithPrompt}
        />
      )}

      {profileTab === 'documents' && (
        <div className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-mist px-4 py-3">
            <h3 className="text-sm font-semibold text-ink">
              Documents &amp; RFPs ({filteredCustomerDocs.length})
            </h3>
            {customerDocs.length > 5 && (
              <SearchField
                label="Search customer documents"
                value={docSearch}
                onChange={setDocSearch}
                placeholder="Search title or category…"
                className="min-w-48"
              />
            )}
          </div>
          {filteredCustomerDocs.length === 0 ? (
            <p className="p-6 text-center text-xs text-muted">
              {customerDocs.length === 0 ? 'No linked documents yet.' : 'No documents match your search.'}
            </p>
          ) : (
            <>
              <ul className="divide-y divide-mist">
                {docsPage.pageItems.map((doc) => (
                  <li key={doc.id} className="flex items-center justify-between gap-3 px-4 py-3 text-xs hover:bg-wash">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-ink">{doc.title}</div>
                      <div className="text-[11px] text-muted">{doc.category}</div>
                    </div>
                    {onOpenDocument && (
                      <button
                        type="button"
                        onClick={() => onOpenDocument(doc)}
                        title="View document"
                        aria-label={`View ${doc.title}`}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-edge bg-surface text-muted hover:bg-mist hover:text-ink"
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {docsPage.pageCount > 1 && (
                <PaginationControls
                  page={docsPage.page}
                  pageCount={docsPage.pageCount}
                  pageSize={docsPage.pageSize}
                  totalItems={docsPage.totalItems}
                  onPageChange={docsPage.setPage}
                  label="documents"
                />
              )}
            </>
          )}
        </div>
      )}

      {profileTab === 'orders' && (
        <div className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-mist px-4 py-3">
            <h3 className="text-sm font-semibold text-ink">
              Order History ({filteredOrders.length})
            </h3>
            {customer.purchaseHistory.length > 5 && (
              <SearchField
                label="Search customer orders"
                value={orderSearch}
                onChange={setOrderSearch}
                placeholder="Search order # or product…"
                className="min-w-48"
              />
            )}
          </div>
          {filteredOrders.length === 0 ? (
            <p className="p-6 text-center text-xs text-muted">
              {customer.purchaseHistory.length === 0
                ? 'No past orders recorded.'
                : 'No orders match your search.'}
            </p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line bg-wash text-muted">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Date</th>
                      <th className="px-3 py-2.5 font-medium">Products</th>
                      {!financialsRestricted && (
                        <th className="px-4 py-2.5 text-right font-medium">Total</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-mist">
                    {purchaseHistoryPage.pageItems.map((purchase) => (
                      <tr key={`${purchase.orderNumber}:${purchase.orderDate ?? 'undated'}`} className="hover:bg-wash">
                        <td className="px-4 py-3 align-top whitespace-nowrap text-muted">
                          {purchase.orderDate ?? '—'}
                        </td>
                        <td className="px-3 py-3 text-ink">
                          {purchase.items.map((item) => (
                            <div key={`${purchase.orderNumber}:${item.productId}`}>
                              {item.productName}{' '}
                              <span className="text-muted">× {item.quantity}</span>
                            </div>
                          ))}
                        </td>
                        {!financialsRestricted && (
                          <td className="px-4 py-3 text-right font-medium tabular-nums text-ink">
                            {formatCurrency(purchase.observedRevenue)}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {purchaseHistoryPage.pageCount > 1 && (
                <PaginationControls
                  page={purchaseHistoryPage.page}
                  pageCount={purchaseHistoryPage.pageCount}
                  pageSize={purchaseHistoryPage.pageSize}
                  totalItems={purchaseHistoryPage.totalItems}
                  onPageChange={purchaseHistoryPage.setPage}
                  label="orders"
                />
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function buildHumanizedOpportunityPrompt(opportunity: SalesCopilotOpportunity): string {
  const name = opportunity.relevantProductName;
  const type = opportunity.opportunityType.toLowerCase();
  if (type.includes('cross')) {
    return `Are you looking to add ${name} alongside your current setup?`;
  }
  if (type.includes('up')) {
    return `Do you want to upgrade to ${name} for better capacity and reliability?`;
  }
  if (type.includes('replace') || type.includes('renew') || type.includes('refresh')) {
    return `Would you like a fresh replacement option for ${name}?`;
  }
  if (type.includes('replenish') || type.includes('consumable') || type.includes('repeat')) {
    return `Do you need a restock of ${name} soon?`;
  }
  return `Are you looking for ${name}?`;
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
  const humanizedLine = buildHumanizedOpportunityPrompt(opportunity);
  return (
    <article className="flex flex-col justify-between gap-3 rounded-xl border border-line bg-surface p-4">
      <div className="space-y-1.5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <button
              type="button"
              onClick={() => onOpenCustomer(opportunity.customerId)}
              className="text-sm font-semibold text-ink hover:text-brand hover:underline"
            >
              {opportunity.customerName}
            </button>
            <div className="mt-0.5 text-xs font-medium text-copy">
              {opportunity.relevantProductName}{' '}
              <span className="font-mono text-muted">({opportunity.relevantProductSku})</span>
            </div>
          </div>
          <StatusBadge tone="neutral">
            {opportunity.opportunityType.replace('-', ' ')}
          </StatusBadge>
        </div>
        <p className="text-xs italic text-ink/85">&ldquo;{humanizedLine}&rdquo;</p>
        <p className="text-[11px] text-muted">{opportunity.recommendedNextAction}</p>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-mist pt-3">
        <button
          type="button"
          onClick={() => onOpenCustomer(opportunity.customerId)}
          title="View customer"
          aria-label={`View ${opportunity.customerName}`}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-edge bg-surface text-muted hover:bg-mist hover:text-ink"
        >
          <Eye className="h-3.5 w-3.5" />
        </button>
        {canDraftOutreach && (
          <button
            type="button"
            onClick={onDraftOutreach}
            className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1.5 text-[11px] font-medium text-copy hover:bg-mist"
          >
            <Mail className="h-3.5 w-3.5" />
            Message
          </button>
        )}
        {onPrepareQuotation && canCreateQuotations && (
          <button
            type="button"
            onClick={() => onPrepareQuotation(opportunity.customerId)}
            className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1.5 text-[11px] font-medium text-copy hover:bg-mist"
          >
            <FileText className="h-3.5 w-3.5" />
            Create Quote
          </button>
        )}
        {onStartSolution && (
          <button
            type="button"
            onClick={onStartSolution}
            className="inline-flex items-center gap-1 rounded-md bg-brand px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-dark"
          >
            <Sparkles className="h-3 w-3" />
            AI Solution
          </button>
        )}
      </div>
    </article>
  );
}
