import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  FileText,
  Lightbulb,
  Mail,
  PackageCheck,
  RefreshCw,
  UserPlus,
  Users,
  Wrench,
} from 'lucide-react';
import {
  apiRequestJson,
} from '../lib/firebase.ts';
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
import { OpportunityDiscoveryPanel } from './OpportunityDiscoveryPanel.tsx';
import { OutreachDraftModal } from './OutreachDraftModal.tsx';
import { CustomerIntakePanel } from './CustomerIntakePanel.tsx';
import { CustomerInteractionsPanel } from './CustomerInteractionsPanel.tsx';
import {
  EmptyState,
  FilterSelect,
  KpiCard,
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
  advisoryOnly: true;
  provenance?: { isSynthetic?: boolean; label?: string };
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

const TAB_LABELS: Array<{ id: CustomerIntelligenceTab; label: string; icon: React.ReactNode }> = [
  { id: 'overview', label: 'Customer Overview', icon: <Users className="h-4 w-4" /> },
  { id: 'directory', label: 'Customer Directory', icon: <Users className="h-4 w-4" /> },
  { id: 'customers', label: 'Customer Profile & Purchase History', icon: <Users className="h-4 w-4" /> },
  { id: 'intakes', label: 'New Customer Intake & Leads', icon: <UserPlus className="h-4 w-4" /> },
  { id: 'retention', label: 'Customer Retention & At-Risk Accounts', icon: <Activity className="h-4 w-4" /> },
  { id: 'replenishment', label: 'Repeat Purchase Opportunities', icon: <PackageCheck className="h-4 w-4" /> },
];

function retentionLabel(classification: RetentionClassification): string {
  return classification === 'insufficient-history'
    ? 'Insufficient history'
    : classification[0].toUpperCase() + classification.slice(1);
}

function retentionTone(classification: RetentionClassification): BadgeTone {
  switch (classification) {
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

function priorityTone(priority: string): BadgeTone {
  if (priority === 'high') return 'danger';
  if (priority === 'medium') return 'warning';
  if (priority === 'low') return 'info';
  return 'neutral';
}

function relationshipTone(classification: string): BadgeTone {
  if (classification === 'repeat') return 'success';
  if (classification === 'new') return 'info';
  if (classification === 'inactive') return 'warning';
  return 'neutral';
}

function formatCurrency(value: number | null | undefined): string {
  return typeof value === 'number'
    ? new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value)
    : 'Not available';
}

function branchQuery(branchFilter: string): string {
  return branchFilter && branchFilter !== 'all'
    ? `?branchId=${encodeURIComponent(branchFilter)}`
    : '';
}

export const CustomersRetentionView: React.FC<Props> = ({
  mode,
  hideTabs = false,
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
  const [historyFilter, setHistoryFilter] = useState<'all' | 'with-history' | 'without-history'>('all');
  const [branchAssignmentFilter, setBranchAssignmentFilter] = useState<'all' | 'assigned' | 'unassigned'>('all');
  const [retentionFilter, setRetentionFilter] = useState('all');
  const [replenishmentSearch, setReplenishmentSearch] = useState('');
  const [replenishmentPriority, setReplenishmentPriority] = useState('all');
  const [opportunitySearch, setOpportunitySearch] = useState('');
  const [opportunityType, setOpportunityType] = useState('all');
  const [opportunitiesSubView, setOpportunitiesSubView] = useState<'external' | 'account-signals'>('external');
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
          payload.profiles.some((profile) => profile.id === current) ? current : '',
        );
      }
    } catch (loadError) {
      if (request === requestId.current) {
        setError(loadError instanceof Error ? loadError.message : 'Unable to load customer intelligence.');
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
      setCopilotError(
        err instanceof Error ? err.message : 'Unable to load sales copilot opportunities.',
      );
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
    if (activeTab === 'opportunities') {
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
  const categories = useMemo(
    () => Array.from(new Set(profiles.flatMap((profile) => profile.productCategories))).sort(),
    [profiles],
  );
  const matchingCustomers = useMemo(() => {
    const query = customerSearch.trim().toLowerCase();
    return profiles.filter((profile) => {
      const matchesSearch =
        !query ||
        `${profile.name} ${profile.segment} ${profile.city} ${profile.branchName ?? ''} ${profile.productCategories.join(' ')}`
          .toLowerCase()
          .includes(query);
      const matchesRelationship =
        relationshipFilter === 'all' || profile.relationshipClassification === relationshipFilter;
      const matchesHistory =
        historyFilter === 'all' ||
        (historyFilter === 'with-history' ? profile.purchaseCount > 0 : profile.purchaseCount === 0);
      const isUnassignedBranch = !profile.branchId || profile.branchId === 'unassigned Depot' || profile.branchId === 'unassigned';
      const matchesBranchAssign =
        branchAssignmentFilter === 'all' ||
        (branchAssignmentFilter === 'unassigned' ? isUnassignedBranch : !isUnassignedBranch);
      const matchesRetention =
        retentionFilter === 'all' || profile.retentionClassification === retentionFilter;
      return matchesSearch && matchesRelationship && matchesHistory && matchesBranchAssign && matchesRetention;
    });
  }, [profiles, customerSearch, relationshipFilter, historyFilter, branchAssignmentFilter, retentionFilter]);
  const retentionCustomers = useMemo(() => {
    const query = customerSearch.trim().toLowerCase();
    return profiles.filter((profile) => {
      const matchesSearch =
        !query ||
        `${profile.name} ${profile.segment} ${profile.city} ${profile.branchName ?? ''}`
          .toLowerCase()
          .includes(query);
      return matchesSearch &&
        (retentionFilter === 'all' || profile.retentionClassification === retentionFilter) &&
        profile.retentionClassification !== 'healthy';
    });
  }, [profiles, customerSearch, retentionFilter]);
  const matchingReplenishments = useMemo(() => {
    const query = replenishmentSearch.trim().toLowerCase();
    return (result?.replenishmentRecommendations ?? []).filter((item) => {
      const matchesSearch =
        !query || `${item.customerName} ${item.productSku} ${item.productName} ${item.category}`.toLowerCase().includes(query);
      return matchesSearch && (replenishmentPriority === 'all' || item.priority === replenishmentPriority);
    });
  }, [result?.replenishmentRecommendations, replenishmentSearch, replenishmentPriority]);
  const matchingOpportunities = useMemo(() => {
    const query = opportunitySearch.trim().toLowerCase();
    return copilotOpportunities.filter((item) => {
      const matchesSearch =
        !query ||
        `${item.customerName} ${item.relevantProductSku} ${item.relevantProductName} ${item.recommendedNextAction}`
          .toLowerCase()
          .includes(query);
      return matchesSearch && (opportunityType === 'all' || item.opportunityType === opportunityType);
    });
  }, [copilotOpportunities, opportunitySearch, opportunityType]);
  const prioritizedRetentionCustomers = useMemo(
    () => [...retentionCustomers].sort((a, b) => priorityOrder(a.followUpPriority) - priorityOrder(b.followUpPriority)),
    [retentionCustomers],
  );
  const customerPage = usePaginatedItems(matchingCustomers, 10);
  const retentionPage = usePaginatedItems(prioritizedRetentionCustomers, 8);
  const replenishmentPage = usePaginatedItems(matchingReplenishments, 6);
  const opportunityPage = usePaginatedItems(matchingOpportunities, 6);

  function openCustomer(customerId: string) {
    setSelectedCustomerId(customerId);
    setActiveTab('customers');
    const found = profiles.find((p) => p.id === customerId);
    if (found) {
      recordRecentlyViewed(authUid, {
        kind: 'customer',
        id: found.id,
        title: found.name,
        subtitle: found.segment,
      });
    }
  }

  const counts = result?.summary.retentionDistribution ?? {
    healthy: 0,
    monitor: 0,
    declining: 0,
    inactive: 0,
    'insufficient-history': 0,
  };
  const noCustomers = profiles.length === 0;
  const pageTitle =
    activeTab === 'intakes'
      ? 'New Customer Intake & Leads'
      : activeTab === 'retention' || activeTab === 'replenishment'
        ? 'Customer Activity & Retention'
        : activeTab === 'customers'
          ? selectedCustomer?.name ?? 'Customer Directory'
          : 'Customer Directory';
  const pageDescription =
    activeTab === 'intakes'
      ? 'Pre-Odoo customer intakes with server-side duplicate checks and explicit confirmation handoffs.'
      : activeTab === 'retention'
        ? 'Identify changes in customer purchasing activity, review evidence, and prepare follow-up actions.'
        : activeTab === 'replenishment'
          ? 'Evidence-based repeat purchase and replenishment recommendations from observed customer purchase patterns.'
          : activeTab === 'customers'
            ? 'Complete customer profile with purchase history, interactions, linked documents, retention signals, and replenishment actions.'
            : 'Overview of authorized customers across branches. Select any account to open its complete profile and purchase history.';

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
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-[#b0c6e3] bg-white px-3 py-2 text-xs font-semibold text-[#173f7d] hover:bg-[#edf3fb]"
              >
                ← Back to Directory
              </button>
            )}
            {activeTab !== 'intakes' && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('intakes');
                  onSelectSection?.('customers-intake');
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#2563eb] px-3 py-2 text-xs font-medium text-white hover:bg-[#1d4ed8]"
              >
                <UserPlus className="h-4 w-4" />
                New Customer Intake &amp; Leads
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadIntelligence()}
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm font-medium text-slate-700 hover:bg-blue-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        }
      />

      {result?.provenance.isSynthetic && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <strong>Demo Data – Not Live Business Records.</strong> These examples are not actual AMU customer activity or performance. Retention indicators are not definitive churn predictions.
        </div>
      )}
      {result && !result.provenance.isSynthetic && (
        <div className="rounded-lg border border-[#bfd1ea] bg-[#e6eef8] px-4 py-3 text-xs text-slate-700">
          Source: {result.provenance.label}. Metrics reflect only the available, authorized records.
        </div>
      )}
      {error && activeTab !== 'intakes' && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800" role="alert">
          Refresh failed: {error}
        </div>
      )}

      {(activeTab === 'retention' || activeTab === 'replenishment') && (
        <ViewTabs
          label="Customer Activity & Retention tabs"
          activeId={activeTab}
          onChange={(next) => setActiveTab(next)}
          items={[
            {
              id: 'retention',
              label: (
                <>
                  <Activity className="h-3.5 w-3.5" />
                  Retention &amp; At-Risk Accounts ({counts.declining + counts.inactive})
                </>
              ),
            },
            {
              id: 'replenishment',
              label: (
                <>
                  <PackageCheck className="h-3.5 w-3.5" />
                  Repeat Purchase Opportunities ({result?.replenishmentRecommendations.length ?? 0})
                </>
              ),
            },
          ]}
        />
      )}

      {!hideTabs && activeTab !== 'retention' && activeTab !== 'replenishment' && (
        <ViewTabs
          label="Customer intelligence views"
          activeId={activeTab}
          onChange={setActiveTab}
          items={TAB_LABELS.map((tab) => ({
            id: tab.id,
            label: <>{tab.icon}{tab.label}</>,
          }))}
        />
      )}

      {activeTab === 'overview' && result && (
        <section className="space-y-5">
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
            <KpiCard label="Total customers" value={result.summary.customerCount} variant="blue-teal" />
            <KpiCard label="With order history" value={result.summary.customersWithOrderHistory} tone="success" />
            <KpiCard label="Declining activity" value={counts.declining} tone={counts.declining > 0 ? 'warning' : 'neutral'} />
            <KpiCard label="Inactive accounts" value={counts.inactive} tone={counts.inactive > 0 ? 'danger' : 'neutral'} />
            <KpiCard
              label="Replenishment signals"
              value={result.replenishmentRecommendations.length}
              tone="info"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[
              {
                key: 'customers-directory' as NavigationKey,
                title: 'Customer Directory',
                desc: 'Browse and filter all authorized customer accounts.',
                meta: `${profiles.length} accounts`,
              },
              {
                key: 'customers-profile' as NavigationKey,
                title: 'Customer Profile & Purchase History',
                desc: 'View orders, notes, interactions, linked RFPs, and assets.',
                meta: `${result.summary.customersWithOrderHistory} with orders`,
              },
              {
                key: 'customers-intake' as NavigationKey,
                title: 'New Customer Intake & Leads',
                desc: 'Create pre-Odoo intakes with duplicate checking and handoff.',
                meta: 'Pre-Odoo workflow',
              },
              {
                key: 'customers-retention' as NavigationKey,
                title: 'Customer Retention & At-Risk Accounts',
                desc: 'Identify changes in customer purchasing activity and prepare follow-ups.',
                meta: `${counts.declining + counts.inactive} need review`,
              },
              {
                key: 'customers-replenishment' as NavigationKey,
                title: 'Repeat Purchase Opportunities',
                desc: 'Review observed consumable and hardware reorder intervals.',
                meta: `${result.replenishmentRecommendations.length} opportunities`,
              },
            ].map((card) => (
              <button
                key={card.key}
                type="button"
                onClick={() => {
                  if (card.key === 'customers-directory') setActiveTab('directory');
                  else if (card.key === 'customers-profile') setActiveTab('customers');
                  else if (card.key === 'customers-intake') setActiveTab('intakes');
                  else if (card.key === 'customers-retention') setActiveTab('retention');
                  else setActiveTab('replenishment');
                  onSelectSection?.(card.key);
                }}
                className="flex flex-col justify-between gap-2 rounded-xl border border-[#c8d8ee] bg-white p-4 text-left transition-colors hover:border-[#8bb3e8] hover:bg-[#f6faff]"
              >
                <div>
                  <div className="text-sm font-bold text-[#0f2544]">{card.title}</div>
                  <p className="mt-0.5 text-xs text-slate-600">{card.desc}</p>
                </div>
                <div className="text-xs font-semibold text-[#173f7d] tabular-nums">{card.meta} →</div>
              </button>
            ))}
          </div>
          {profiles.length > 0 && (
            <div className="overflow-hidden rounded-xl border border-[#c8d8ee] bg-white">
              <div className="flex items-center justify-between border-b border-[#e1ebf7] px-5 py-3">
                <h2 className="text-sm font-bold text-[#0f2544]">Recent Customer Activity</h2>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('directory');
                    onSelectSection?.('customers-directory');
                  }}
                  className="text-xs font-semibold text-[#1d4ed8] hover:underline"
                >
                  Open Directory →
                </button>
              </div>
              <ul className="divide-y divide-[#edf2f9]">
                {profiles.slice(0, 6).map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => openCustomer(c.id)}
                      className="flex w-full items-center justify-between gap-3 px-5 py-3 text-left text-xs hover:bg-[#f4f8fd]"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-[#0f2544]">{c.name}</div>
                        <div className="truncate text-[11px] text-slate-500">
                          {c.segment || 'Standard'} · {c.purchaseCount} order(s)
                          {c.lastPurchaseDate ? ` · Last ${c.lastPurchaseDate}` : ''}
                        </div>
                      </div>
                      <StatusBadge tone={retentionTone(c.retentionClassification)}>
                        {retentionLabel(c.retentionClassification)}
                      </StatusBadge>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {activeTab === 'intakes' ? (
        <CustomerIntakePanel
          branchFilter={branchFilter}
          defaultBranchId={authContext?.branchId || availableBranches[0]?.id || 'branch_addis_hq'}
          availableBranches={availableBranches}
          onPrepareQuotationForIntake={onPrepareQuotationForIntake}
          onOpenAiWithPrompt={onOpenAiWithPrompt}
        />
      ) : activeTab === 'opportunities' ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#b7cef0] bg-[#edf3fb] p-2">
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Opportunities & Tenders views">
              <button
                type="button"
                role="tab"
                aria-selected={opportunitiesSubView === 'external'}
                onClick={() => setOpportunitiesSubView('external')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                  opportunitiesSubView === 'external'
                    ? 'bg-[#1d4ed8] text-white shadow-xs'
                    : 'bg-white/80 text-[#1e3e6b] hover:bg-white'
                }`}
              >
                <Lightbulb className="h-3.5 w-3.5" />
                External Tenders &amp; Discovery
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={opportunitiesSubView === 'account-signals'}
                onClick={() => setOpportunitiesSubView('account-signals')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                  opportunitiesSubView === 'account-signals'
                    ? 'bg-[#1d4ed8] text-white shadow-xs'
                    : 'bg-white/80 text-[#1e3e6b] hover:bg-white'
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                Account Signals ({matchingOpportunities.length})
              </button>
            </div>
            <span className="px-2 text-[11px] font-medium text-[#3b5b84]">
              Public procurement portals &amp; internal saved tracking
            </span>
          </div>

          {opportunitiesSubView === 'external' ? (
            <OpportunityDiscoveryPanel
              branchFilter={branchFilter}
              canManageSaved={Boolean(
                effectivePerms?.createQuotations ||
                  effectivePerms?.approveQuotations ||
                  effectivePerms?.manageUsersAndIntegrations,
              )}
              onOpenAiWithPrompt={
                onOpenAiWithPrompt
                  ? (prompt) => onOpenAiWithPrompt(prompt, { label: 'External Opportunity Evaluation' })
                  : undefined
              }
            />
          ) : (
            <div className="space-y-4">
              <div className="rounded-lg border border-[#bfd1ea] bg-[#e6eef8] px-4 py-3 text-xs text-slate-700">
                Advisory cross-sell, up-sell, and replacement suggestions derived from authorized purchase history and catalog relationships.
              </div>
              {copilotError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800" role="alert">
                  {copilotError}
                </div>
              )}
              <FilterBar
                search={opportunitySearch}
                onSearch={setOpportunitySearch}
                placeholder="Search customer, product, SKU, or recommended action"
                filter={opportunityType}
                onFilter={setOpportunityType}
                filterLabel="Opportunity type"
                options={OPPORTUNITY_TYPES.map((type) => [type, type.replace('-', ' ')])}
              />
              {copilotLoading ? (
                <div className="amu-section-band rounded-xl p-6 text-center text-sm text-slate-500" role="status">
                  Loading account opportunity signals…
                </div>
              ) : matchingOpportunities.length === 0 ? (
                <EmptyState>No evidence-backed account opportunities match this scope.</EmptyState>
              ) : (
                <div className="grid gap-3 lg:grid-cols-2">
                  {opportunityPage.pageItems.map((opportunity) => (
                    <OpportunityCard
                      key={opportunity.id}
                      opportunity={opportunity}
                      onOpenCustomer={openCustomer}
                      canDraftOutreach={canDraftOutreach}
                      canCreateQuotations={Boolean(effectivePerms?.createQuotations)}
                      onDraftOutreach={() =>
                        setOutreachTarget({
                          customerId: opportunity.customerId,
                          customerName: opportunity.customerName,
                          sku: opportunity.relevantProductSku,
                          contextLabel: `Opportunity (${opportunity.opportunityType}) · ${opportunity.relevantProductSku}`,
                        })
                      }
                      onPrepareQuotation={onPrepareQuotationForCustomer}
                    />
                  ))}
                </div>
              )}
              <PaginationControls
                page={opportunityPage.page}
                pageCount={opportunityPage.pageCount}
                pageSize={opportunityPage.pageSize}
                totalItems={opportunityPage.totalItems}
                onPageChange={opportunityPage.setPage}
                label="opportunities"
              />
            </div>
          )}
        </section>
      ) : loading && !result ? (
        <div className="amu-section-band rounded-xl p-8 text-center text-sm text-slate-600" role="status">
          Loading server-verified customer intelligence…
        </div>
      ) : !result ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-5 text-sm text-red-800" role="alert">
          <p>{error || 'Unable to load customer intelligence.'}</p>
          <button
            type="button"
            onClick={() => void loadIntelligence()}
            className="mt-3 rounded-md border border-red-300 bg-[#f4f8fd] px-3 py-1.5 text-xs font-medium hover:bg-red-100"
          >
            Retry
          </button>
        </div>
      ) : noCustomers ? (
        <div className="amu-section-band rounded-xl p-8 text-center text-sm text-slate-600">
          No customers are available in the authorized branch scope.
        </div>
      ) : (
        <>
          {(activeTab === 'customers' || activeTab === 'directory') && (
            <section className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                <KpiCard label="All authorized records" value={result.summary.customerCount} />
                <KpiCard label="With purchasing history" value={result.summary.customersWithOrderHistory} tone="success" />
                <KpiCard
                  label="Without purchase history"
                  value={Math.max(0, result.summary.customerCount - result.summary.customersWithOrderHistory)}
                  tone="neutral"
                />
                <KpiCard
                  label="Unassigned branch"
                  value={profiles.filter((p) => !p.branchId || p.branchId === 'unassigned').length}
                  tone="warning"
                />
                <KpiCard
                  label="Observed revenue"
                  value={
                    result.redactions?.customerFinancialsRedacted
                      ? 'Restricted'
                      : formatCurrency(result.summary.totalObservedRevenue)
                  }
                />
              </div>

              <div
                className={
                  activeTab === 'directory'
                    ? 'grid gap-4'
                    : 'grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(340px,0.9fr)]'
                }
              >
                <div className="overflow-hidden amu-section-band rounded-xl">
                  <div className="flex flex-col flex-wrap gap-3 border-b border-[#bfd1ea] p-4 md:flex-row">
                    <SearchField
                      label="Search customers"
                      value={customerSearch}
                      onChange={setCustomerSearch}
                      placeholder="Search name, segment, branch, or product"
                      className="min-w-48 flex-1"
                    />
                    <select
                      value={historyFilter}
                      onChange={(event) => setHistoryFilter(event.target.value as typeof historyFilter)}
                      aria-label="Filter by purchasing history"
                      className="rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm"
                    >
                      <option value="all">All purchase states</option>
                      <option value="with-history">With purchasing history</option>
                      <option value="without-history">Without purchasing history</option>
                    </select>
                    <select
                      value={branchAssignmentFilter}
                      onChange={(event) => setBranchAssignmentFilter(event.target.value as typeof branchAssignmentFilter)}
                      aria-label="Filter by branch assignment"
                      className="rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm"
                    >
                      <option value="all">All branch assignments</option>
                      <option value="assigned">Confirmed branch</option>
                      <option value="unassigned">Unassigned branch</option>
                    </select>
                    <select
                      value={relationshipFilter}
                      onChange={(event) => setRelationshipFilter(event.target.value)}
                      aria-label="Filter by relationship status"
                      className="rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm"
                    >
                      <option value="all">All relationship statuses</option>
                      <option value="new">New</option>
                      <option value="repeat">Repeat</option>
                      <option value="single-purchase">Single purchase</option>
                      <option value="inactive">Inactive purchasing</option>
                      <option value="insufficient-history">Insufficient history</option>
                    </select>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[720px] text-left text-xs">
                      <thead className="bg-[#dce8f8] text-slate-700">
                        <tr>
                          <th className="px-4 py-3 font-medium">Customer</th>
                          <th className="px-3 py-3 font-medium">Segment / Branch</th>
                          <th className="px-3 py-3 font-medium">Relationship</th>
                          <th className="px-3 py-3 text-right font-medium">Orders</th>
                          <th className="px-3 py-3 font-medium">Last purchase</th>
                          <th className="px-4 py-3 text-right font-medium">Observed revenue</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#cad9ee]">
                        {matchingCustomers.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                              No customers match these filters.
                            </td>
                          </tr>
                        ) : (
                          customerPage.pageItems.map((profile) => (
                            <tr
                              key={profile.id}
                              className={selectedCustomerId === profile.id ? 'bg-blue-50/80' : 'hover:bg-blue-50'}
                            >
                              <td className="px-4 py-3">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedCustomerId(profile.id);
                                    if (activeTab === 'directory') {
                                      openCustomer(profile.id);
                                    }
                                  }}
                                  className="text-left font-semibold text-[#2563eb] hover:underline"
                                >
                                  {profile.name}
                                </button>
                              </td>
                              <td className="px-3 py-3 text-slate-600">
                                {profile.segment}
                                <div className="mt-0.5 text-slate-400">
                                  {profile.branchId === 'unassigned'
                                    ? 'Unassigned branch (Odoo)'
                                    : profile.branchName ?? profile.city}
                                </div>
                              </td>
                              <td className="px-3 py-3">
                                <StatusBadge tone={relationshipTone(profile.relationshipClassification)}>
                                  {profile.relationshipClassification.replace('-', ' ')}
                                </StatusBadge>
                              </td>
                              <td className="px-3 py-3 text-right tabular-nums">{profile.purchaseCount}</td>
                              <td className="px-3 py-3 text-slate-600">
                                {profile.lastPurchaseDate ?? 'No order history'}
                              </td>
                              <td className="px-4 py-3 text-right font-mono tabular-nums">
                                {result.redactions?.customerFinancialsRedacted
                                  ? 'Restricted'
                                  : formatCurrency(profile.totalObservedRevenue)}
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
                        contextLabel: `Customer Profile & Purchase History · ${retentionLabel(customer.retentionClassification)}`,
                      })
                    }
                    onViewCustomerAssets={onViewCustomerAssets}
                    onPrepareQuotationForCustomer={onPrepareQuotationForCustomer}
                    onOpenAiWithPrompt={onOpenAiWithPrompt}
                  />
                )}
              </div>
            </section>
          )}

          {activeTab === 'retention' && (
            <section className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                {RETENTION_STATUSES.map((status) => (
                  <KpiCard key={status} label={retentionLabel(status)} value={counts[status]} tone={retentionTone(status)} />
                ))}
              </div>
              <div className="amu-section-band rounded-xl">
                <div className="flex flex-col gap-3 border-b border-[#bfd1ea] p-4 sm:flex-row">
                  <SearchField
                    label="Search retention list"
                    value={customerSearch}
                    onChange={setCustomerSearch}
                    placeholder="Search customers"
                    className="flex-1"
                  />
                  <select
                    value={retentionFilter}
                    onChange={(event) => setRetentionFilter(event.target.value)}
                    aria-label="Filter retention classification"
                    className="rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm"
                  >
                    <option value="all">All retention signals</option>
                    {RETENTION_STATUSES.map((status) => (
                      <option key={status} value={status}>{retentionLabel(status)}</option>
                    ))}
                  </select>
                </div>
                <div className="divide-y divide-[#cad9ee]">
                  {retentionCustomers.length === 0 ? (
                    <EmptyState>No non-healthy retention signals match the selected filters.</EmptyState>
                  ) : (
                    retentionPage.pageItems.map((profile) => (
                        <div key={profile.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
                          <div>
                            <button
                              type="button"
                              onClick={() => openCustomer(profile.id)}
                              className="font-semibold text-[#2563eb] hover:underline"
                            >
                              {profile.name}
                            </button>
                            <p className="mt-1 text-sm text-slate-700">{profile.retentionExplanation}</p>
                            <p className="mt-1 text-xs text-slate-500">{profile.activityExplanation}</p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <StatusBadge tone={priorityTone(profile.followUpPriority)}>
                              {profile.followUpPriority === 'none' ? 'No priority' : `${profile.followUpPriority} priority`}
                            </StatusBadge>
                            {canDraftOutreach && (
                              <button
                                type="button"
                                onClick={() =>
                                  setOutreachTarget({
                                    customerId: profile.id,
                                    customerName: profile.name,
                                    contextLabel: `Retention follow-up · ${retentionLabel(profile.retentionClassification)}`,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100"
                              >
                                <Mail className="h-3.5 w-3.5" />
                                Prepare Customer Message
                              </button>
                            )}
                          </div>
                        </div>
                      ))
                  )}
                </div>
                <PaginationControls
                  page={retentionPage.page}
                  pageCount={retentionPage.pageCount}
                  pageSize={retentionPage.pageSize}
                  totalItems={retentionPage.totalItems}
                  onPageChange={retentionPage.setPage}
                  label="customers"
                />
              </div>
              <p className="text-xs text-slate-500">
                “Inactive” is a purchasing-activity signal, not a churn claim. Classifications require at least three distinct purchase dates; customers with less history remain unclassified.
              </p>
            </section>
          )}

          {activeTab === 'replenishment' && (
            <section className="space-y-4">
              <div className="rounded-md border border-[#bfd1ea] bg-blue-50 px-4 py-3 text-xs text-[#1d4ed8]">
                Recommendations require repeated observed purchases and active catalog products. No order quantities or expected revenue are inferred.
              </div>
              <FilterBar
                search={replenishmentSearch}
                onSearch={setReplenishmentSearch}
                placeholder="Search customer, product, or SKU"
                filter={replenishmentPriority}
                onFilter={setReplenishmentPriority}
                filterLabel="Priority"
                options={[
                  ['high', 'High priority'],
                  ['medium', 'Medium priority'],
                  ['low', 'Low priority'],
                ]}
              />
              {matchingReplenishments.length === 0 ? (
                <EmptyState>No evidence-backed replenishment recommendations match this scope.</EmptyState>
              ) : (
                <div className="grid gap-3 lg:grid-cols-2">
                  {replenishmentPage.pageItems.map((recommendation) => (
                    <ReplenishmentCard
                      key={recommendation.id}
                      recommendation={recommendation}
                      onOpenCustomer={openCustomer}
                      canDraftOutreach={canDraftOutreach}
                      onDraftOutreach={() =>
                        setOutreachTarget({
                          customerId: recommendation.customerId,
                          customerName: recommendation.customerName,
                          sku: recommendation.productSku,
                          expectedDate: recommendation.expectedNextPurchaseDate,
                          contextLabel: `Replenishment · ${recommendation.productSku}`,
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
                label="recommendations"
              />
            </section>
          )}


          {categories.length > 0 && activeTab === 'customers' && (
            <p className="text-xs text-slate-500">
              Categories present in observed customer history: {categories.join(' · ')}.
            </p>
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

function priorityOrder(priority: string): number {
  if (priority === 'high') return 0;
  if (priority === 'medium') return 1;
  if (priority === 'low') return 2;
  return 3;
}

function FilterBar({
  search,
  onSearch,
  placeholder,
  filter,
  onFilter,
  filterLabel,
  options,
}: {
  search: string;
  onSearch: (value: string) => void;
  placeholder: string;
  filter: string;
  onFilter: (value: string) => void;
  filterLabel: string;
  options: Array<[string, string]>;
}) {
  return (
    <div className="flex flex-col gap-3 amu-section-band rounded-xl p-4 sm:flex-row">
      <SearchField
        label={placeholder}
        value={search}
        onChange={onSearch}
        placeholder={placeholder}
        className="flex-1"
      />
      <FilterSelect
        label={`Filter by ${filterLabel}`}
        value={filter}
        onChange={onFilter}
        options={[
          { value: 'all', label: `All ${filterLabel}` },
          ...options.map(([value, label]) => ({ value, label })),
        ]}
      />
    </div>
  );
}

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
  const purchaseHistoryPage = usePaginatedItems(customer?.purchaseHistory ?? [], 5);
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
      <div className="rounded-lg border border-dashed border-[#b0c6e3] bg-[#f4f8fd] p-8 text-center text-sm text-slate-500">
        Select a customer to review purchase history, linked documents, and account signals.
      </div>
    );
  }

  return (
    <article className="space-y-4 amu-section-band rounded-xl p-4">
      <header className="space-y-3 border-b border-[#cad9ee] pb-3">
        <div>
          <h2 className="text-lg font-semibold text-[#0f2544]">{customer.name}</h2>
          <p className="mt-1 text-xs text-slate-500">
            {customer.segment} · {customer.branchName ?? customer.city} · CRM tier: {customer.crmRetentionTier}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {onStartRequirementsForCustomer && (
            <button
              type="button"
              onClick={() => onStartRequirementsForCustomer({ id: customer.id, name: customer.name })}
              className="inline-flex items-center gap-1 rounded-md bg-[#0ca678] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#098c65]"
            >
              <FileText className="h-3.5 w-3.5" />
              Requirements &amp; Solution
            </button>
          )}
          {canDraftOutreach && (
            <button
              type="button"
              onClick={() => onDraftOutreach(customer)}
              className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100"
            >
              <Mail className="h-3.5 w-3.5" />
              Prepare Customer Message
            </button>
          )}
          {onViewCustomerAssets && (
            <button
              type="button"
              onClick={() => onViewCustomerAssets(customer.name)}
              className="inline-flex items-center gap-1 rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-blue-50"
            >
              <Wrench className="h-3.5 w-3.5" />
              Installed Assets
            </button>
          )}
          {onPrepareQuotationForCustomer && canCreateQuotations && (
            <button
              type="button"
              onClick={() => onPrepareQuotationForCustomer(customer.id)}
              className="inline-flex items-center gap-1 rounded-md bg-[#2563eb] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#1d4ed8]"
            >
              <FileText className="h-3.5 w-3.5" />
              Prepare Quotation
            </button>
          )}
        </div>
      </header>

      {/* Contextual Customer Documents & RFPs */}
      <div className="space-y-2 rounded-lg border border-[#d2e1f3] bg-[#f8fbff] p-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-[#0f2544]">
            Documents &amp; RFPs ({customerDocs.length})
          </h3>
        </div>
        {customerDocs.length === 0 ? (
          <p className="text-[11px] text-slate-500">
            No customer-linked RFPs, clarifications, or reference documents yet.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {customerDocs.map((doc) => (
              <li
                key={doc.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#dbe7f5] bg-white px-2.5 py-1.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="truncate font-semibold text-[#0f2544]">{doc.title}</div>
                  <div className="text-[10px] text-slate-500">
                    {doc.category}
                    {doc.version ? ` · v${doc.version}` : ''}
                    {doc.extractedRequirements?.length
                      ? ` · ${doc.extractedRequirements.length} requirement(s)`
                      : ''}
                  </div>
                </div>
                {onOpenDocument && (
                  <button
                    type="button"
                    onClick={() => onOpenDocument(doc)}
                    className="shrink-0 text-[11px] font-semibold text-[#1d4ed8] hover:underline"
                  >
                    Open →
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <DetailMetric label="First purchase" value={customer.firstPurchaseDate ?? 'Unknown'} />
        <DetailMetric label="Most recent purchase" value={customer.lastPurchaseDate ?? 'Unknown'} />
        <DetailMetric label="Recorded orders" value={customer.purchaseCount} />
        <DetailMetric
          label="Average order value"
          value={financialsRestricted ? 'Restricted' : formatCurrency(customer.averageOrderValue)}
        />
        <DetailMetric
          label="Historical interval"
          value={customer.purchaseFrequencyDays === null ? 'Insufficient history' : `${customer.purchaseFrequencyDays} days`}
        />
        <DetailMetric
          label="Last-purchase recency"
          value={customer.recencyDays === null ? 'Unknown' : `${customer.recencyDays} days`}
        />
      </div>

      <div>
        <h3 className="text-sm font-semibold text-slate-800">Activity assessment</h3>
        <StatusBadge className="mt-2" tone={retentionTone(customer.retentionClassification)}>
          {retentionLabel(customer.retentionClassification)}
        </StatusBadge>
        <p className="mt-2 text-xs leading-relaxed text-slate-700">{customer.retentionExplanation}</p>
        <p className="mt-1 text-xs text-slate-500">{customer.activityExplanation}</p>
      </div>

      <div>
        <h3 className="text-sm font-semibold text-slate-800">Product interests</h3>
        {customer.productInterests.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">No product history is available.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {customer.productInterests.map((interest) => (
              <li key={interest.productId} className="flex justify-between gap-3 text-xs">
                <span className="min-w-0">
                  <span className="font-medium text-slate-800">{interest.name}</span>
                  <span className="ml-1 font-mono text-slate-500">{interest.sku}</span>
                  <span className="block text-slate-500">{interest.category} · last {interest.lastPurchasedOn ?? 'date unknown'}</span>
                </span>
                <span className="shrink-0 text-right text-slate-600">
                  {interest.orderCount} order(s)
                  <span className="block">{interest.quantityPurchased} units</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h3 className="text-sm font-semibold text-slate-800">Purchase history</h3>
        {customer.purchaseHistory.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">No sales orders are available in this branch scope.</p>
        ) : (
          <>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#dce8f8] text-slate-700">
                <tr>
                  <th className="px-2 py-2 font-medium">Date</th>
                  <th className="px-2 py-2 font-medium">Products</th>
                  <th className="px-2 py-2 text-right font-medium">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#cad9ee]">
                {purchaseHistoryPage.pageItems.map((purchase) => (
                  <tr key={`${purchase.orderNumber}:${purchase.orderDate ?? 'undated'}`}>
                    <td className="px-2 py-2 align-top text-slate-600">{purchase.orderDate ?? 'Undated'}</td>
                    <td className="px-2 py-2">
                      {purchase.items.map((item) => (
                        <div key={`${purchase.orderNumber}:${item.productId}`}>
                          {item.productName} <span className="text-slate-500">× {item.quantity}</span>
                        </div>
                      ))}
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums">
                      {financialsRestricted ? 'Restricted' : formatCurrency(purchase.observedRevenue)}
                    </td>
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
        entityLabel="Linked Customer"
        branchId={customer.branchId || 'branch_addis_hq'}
        onAnalyzeWithAi={onOpenAiWithPrompt}
        onOpenQuotation={
          onPrepareQuotationForCustomer && canCreateQuotations
            ? () => onPrepareQuotationForCustomer(customer.id)
            : undefined
        }
      />

      <div className="border-t border-[#cad9ee] pt-3 text-xs text-slate-500">
        Observed customer revenue: {financialsRestricted ? 'Restricted by role permissions.' : formatCurrency(customer.totalObservedRevenue)}.
        {' '}Contact details: {piiRestricted ? 'restricted by role permissions.' : customer.contact?.email || 'not recorded'}.
        {!piiRestricted && customer.contact && (
          <div className="mt-1 text-slate-600">
            {customer.contact.name}{customer.contact.phone ? ` · ${customer.contact.phone}` : ''}
            {' · Consent: '}{customer.contact.consentChannels.length ? customer.contact.consentChannels.join(', ') : 'none recorded'}
          </div>
        )}
      </div>
    </article>
  );
}

function DetailMetric({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-[#e6eef8] p-2.5">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="mt-0.5 text-sm font-medium text-slate-800">{value}</div>
    </div>
  );
}

function ReplenishmentCard({
  recommendation,
  onOpenCustomer,
  canDraftOutreach,
  onDraftOutreach,
}: {
  recommendation: ReplenishmentRecommendation;
  onOpenCustomer: (customerId: string) => void;
  canDraftOutreach: boolean;
  onDraftOutreach: () => void;
}) {
  return (
    <article className="amu-section-band rounded-xl p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={() => onOpenCustomer(recommendation.customerId)}
            className="font-semibold text-[#2563eb] hover:underline"
          >
            {recommendation.customerName}
          </button>
          <h3 className="mt-1 text-sm font-semibold text-[#0f2544]">{recommendation.productName}</h3>
          <p className="font-mono text-xs text-slate-500">{recommendation.productSku} · {recommendation.category}</p>
        </div>
        <StatusBadge tone={priorityTone(recommendation.priority)}>
          {recommendation.priority} priority
        </StatusBadge>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <div><dt className="text-slate-500">Last purchase</dt><dd className="mt-0.5 font-medium">{recommendation.lastPurchaseDate}</dd></div>
        <div><dt className="text-slate-500">Historical interval</dt><dd className="mt-0.5 font-medium">{recommendation.historicalIntervalDays} days</dd></div>
        <div><dt className="text-slate-500">Expected repeat date</dt><dd className="mt-0.5 font-medium">{recommendation.expectedNextPurchaseDate}</dd></div>
        <div><dt className="text-slate-500">Evidence strength</dt><dd className="mt-0.5 font-medium capitalize">{recommendation.evidenceStrength}</dd></div>
      </dl>
      <p className="mt-3 text-xs leading-relaxed text-slate-700">{recommendation.evidence}</p>
      <p className="mt-1 text-xs text-slate-500">{recommendation.compatibilityEvidence}</p>
      {canDraftOutreach && (
        <div className="mt-3 border-t border-[#cad9ee] pt-3">
          <button
            type="button"
            onClick={onDraftOutreach}
            className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100"
          >
            <Mail className="h-3.5 w-3.5" />
            Prepare Customer Message
          </button>
        </div>
      )}
    </article>
  );
}

function OpportunityCard({
  opportunity,
  onOpenCustomer,
  canDraftOutreach,
  canCreateQuotations,
  onDraftOutreach,
  onPrepareQuotation,
}: {
  opportunity: SalesCopilotOpportunity;
  onOpenCustomer: (customerId: string) => void;
  canDraftOutreach: boolean;
  canCreateQuotations: boolean;
  onDraftOutreach: () => void;
  onPrepareQuotation?: (customerId: string) => void;
}) {
  return (
    <article className="amu-section-band rounded-xl p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={() => onOpenCustomer(opportunity.customerId)}
            className="font-semibold text-[#2563eb] hover:underline"
          >
            {opportunity.customerName}
          </button>
          <h3 className="mt-1 text-sm font-semibold text-[#0f2544]">{opportunity.relevantProductName}</h3>
          <p className="font-mono text-xs text-slate-500">
            {opportunity.relevantProductSku} · Branch: {opportunity.branchId}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <StatusBadge tone={priorityTone(opportunity.priority)}>
            {`${opportunity.priority} priority`}
          </StatusBadge>
          <StatusBadge tone="neutral">Advisory Only</StatusBadge>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-full bg-[#dce8f8] px-2 py-1 capitalize text-slate-700">
          {opportunity.opportunityType.replace('-', ' ')}
        </span>
        <span className="text-slate-500">Evidence: {opportunity.evidenceQuality}</span>
      </div>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-slate-700">
        {opportunity.evidence.map((item) => <li key={item}>{item}</li>)}
      </ul>
      <p className="mt-3 text-xs leading-relaxed text-slate-700">
        <strong className="font-semibold">Next action:</strong> {opportunity.recommendedNextAction}
      </p>
      {opportunity.missingInformation.length > 0 && (
        <p className="mt-1.5 text-[11px] text-amber-800">
          Missing information: {opportunity.missingInformation.join(' ')}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2 border-t border-[#cad9ee] pt-3">
        {canDraftOutreach && (
          <button
            type="button"
            onClick={onDraftOutreach}
            className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100"
          >
            <Mail className="h-3.5 w-3.5" />
            Prepare Customer Message
          </button>
        )}
        {onPrepareQuotation && canCreateQuotations && (
          <button
            type="button"
            onClick={() => onPrepareQuotation(opportunity.customerId)}
            className="inline-flex items-center gap-1 rounded-md border border-[#bfd1ea] bg-blue-50 px-2.5 py-1.5 text-xs font-medium text-[#2563eb] hover:bg-slate-200/70"
          >
            <FileText className="h-3.5 w-3.5" />
            Prepare Quotation Draft
          </button>
        )}
      </div>
    </article>
  );
}
