import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, ArrowRight, Lightbulb, PackageCheck, RefreshCw, Search, Users } from 'lucide-react';
import {
  apiRequestJson,
} from '../lib/firebase.ts';
import type {
  Customer360Profile,
  CustomerIntelligenceResult,
  CustomerOpportunity,
  CustomerOpportunityType,
  ReplenishmentRecommendation,
  RetentionClassification,
} from '../engines/customerIntelligence.ts';

type CustomerViewMode = 'customers' | 'replenishment' | 'retention' | 'opportunities';
type CustomerIntelligenceTab = CustomerViewMode;

interface Props {
  mode: CustomerViewMode;
  branchFilter: string;
  authUid: string;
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
  { id: 'customers', label: 'Customer 360°', icon: <Users className="h-4 w-4" /> },
  { id: 'retention', label: 'Retention', icon: <Activity className="h-4 w-4" /> },
  { id: 'replenishment', label: 'Replenishment', icon: <PackageCheck className="h-4 w-4" /> },
  { id: 'opportunities', label: 'Opportunities', icon: <Lightbulb className="h-4 w-4" /> },
];

function retentionLabel(classification: RetentionClassification): string {
  return classification === 'insufficient-history'
    ? 'Insufficient history'
    : classification[0].toUpperCase() + classification.slice(1);
}

function retentionTone(classification: RetentionClassification): string {
  switch (classification) {
    case 'healthy':
      return 'bg-emerald-50 text-emerald-800';
    case 'monitor':
      return 'bg-blue-50 text-blue-800';
    case 'declining':
      return 'bg-amber-50 text-amber-800';
    case 'inactive':
      return 'bg-red-50 text-red-800';
    default:
      return 'bg-slate-100 text-slate-700';
  }
}

function priorityTone(priority: string): string {
  if (priority === 'high') return 'bg-red-50 text-red-800';
  if (priority === 'medium') return 'bg-amber-50 text-amber-800';
  if (priority === 'low') return 'bg-blue-50 text-blue-800';
  return 'bg-slate-100 text-slate-700';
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

export const CustomersRetentionView: React.FC<Props> = ({ mode, branchFilter, authUid }) => {
  const [activeTab, setActiveTab] = useState<CustomerIntelligenceTab>(mode);
  const [result, setResult] = useState<CustomerIntelligenceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerSearch, setCustomerSearch] = useState('');
  const [relationshipFilter, setRelationshipFilter] = useState('all');
  const [retentionFilter, setRetentionFilter] = useState('all');
  const [replenishmentSearch, setReplenishmentSearch] = useState('');
  const [replenishmentPriority, setReplenishmentPriority] = useState('all');
  const [opportunitySearch, setOpportunitySearch] = useState('');
  const [opportunityType, setOpportunityType] = useState('all');
  const requestId = useRef(0);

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

  useEffect(() => {
    setActiveTab(mode);
  }, [mode]);

  useEffect(() => {
    void loadIntelligence();
    return () => {
      requestId.current += 1;
    };
  }, [loadIntelligence]);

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
      const matchesRetention =
        retentionFilter === 'all' || profile.retentionClassification === retentionFilter;
      return matchesSearch && matchesRelationship && matchesRetention;
    });
  }, [profiles, customerSearch, relationshipFilter, retentionFilter]);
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
    return (result?.opportunities ?? []).filter((item) => {
      const matchesSearch =
        !query ||
        `${item.customerName} ${item.suggestedProductSku} ${item.suggestedProductName} ${item.suggestedCategory}`
          .toLowerCase()
          .includes(query);
      return matchesSearch && (opportunityType === 'all' || item.type === opportunityType);
    });
  }, [result?.opportunities, opportunitySearch, opportunityType]);

  function openCustomer(customerId: string) {
    setSelectedCustomerId(customerId);
    setActiveTab('customers');
  }

  if (loading && !result) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-600" role="status">
        Loading server-verified customer intelligence…
      </div>
    );
  }

  if (error && !result) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 p-5 text-sm text-red-800" role="alert">
        <p>{error}</p>
        <button
          type="button"
          onClick={() => void loadIntelligence()}
          className="mt-3 rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-red-100"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!result) return null;

  const counts = result.summary.retentionDistribution;
  const noCustomers = profiles.length === 0;
  const pageTitle =
    activeTab === 'customers'
      ? 'Customer 360°'
      : activeTab === 'replenishment'
        ? 'Auto-Replenishment'
        : activeTab === 'retention'
          ? 'Retention Analytics'
          : 'Opportunity Intelligence';
  const pageDescription =
    activeTab === 'customers'
      ? 'Authorized customer history, relationships, and recorded purchasing evidence.'
      : activeTab === 'replenishment'
        ? 'Evidence-based replenishment recommendations from observed customer purchase patterns.'
        : activeTab === 'retention'
          ? 'Explainable retention signals based on available customer purchase history.'
          : 'Advisory opportunities supported by recorded customer and product evidence.';

  return (
    <div className="space-y-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{pageTitle}</h1>
          <p className="mt-1 text-sm text-slate-600">{pageDescription}</p>
        </div>
        <button
          type="button"
          onClick={() => void loadIntelligence()}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </header>

      {result.provenance.isSynthetic && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <strong>Synthetic demonstration data.</strong> These examples are not actual AMU customer activity or performance.
        </div>
      )}
      {!result.provenance.isSynthetic && (
        <div className="rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
          Source: {result.provenance.label}. Metrics reflect only the available, authorized records.
        </div>
      )}
      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800" role="alert">
          Refresh failed: {error}
        </div>
      )}

      <nav className="flex flex-wrap gap-2 border-b border-slate-200 pb-3" aria-label="Customer intelligence views">
        {TAB_LABELS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            aria-current={activeTab === tab.id ? 'page' : undefined}
            className={`inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium ${
              activeTab === tab.id
                ? 'bg-blue-700 text-white'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </nav>

      {noCustomers ? (
        <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
          No customers are available in the authorized branch scope.
        </div>
      ) : (
        <>
          {activeTab === 'customers' && (
            <section className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <MetricCard label="Customers in scope" value={result.summary.customerCount} />
                <MetricCard label="With order history" value={result.summary.customersWithOrderHistory} />
                <MetricCard
                  label="Repeat customers"
                  value={`${result.summary.repeatCustomerCount} (${result.summary.repeatCustomerRatePct ?? '—'}%)`}
                />
                <MetricCard
                  label="Observed revenue"
                  value={
                    result.redactions?.customerFinancialsRedacted
                      ? 'Restricted'
                      : formatCurrency(result.summary.totalObservedRevenue)
                  }
                />
              </div>

              <div className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(340px,0.9fr)]">
                <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <div className="flex flex-col gap-3 border-b border-slate-200 p-4 md:flex-row">
                    <label className="relative min-w-0 flex-1">
                      <span className="sr-only">Search customers</span>
                      <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                      <input
                        value={customerSearch}
                        onChange={(event) => setCustomerSearch(event.target.value)}
                        placeholder="Search name, segment, branch, or product"
                        className="w-full rounded-md border border-slate-300 py-2 pl-9 pr-3 text-sm"
                      />
                    </label>
                    <select
                      value={relationshipFilter}
                      onChange={(event) => setRelationshipFilter(event.target.value)}
                      aria-label="Filter by relationship status"
                      className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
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
                      <thead className="bg-slate-50 text-slate-500">
                        <tr>
                          <th className="px-4 py-3 font-medium">Customer</th>
                          <th className="px-3 py-3 font-medium">Segment / Branch</th>
                          <th className="px-3 py-3 font-medium">Relationship</th>
                          <th className="px-3 py-3 text-right font-medium">Orders</th>
                          <th className="px-3 py-3 font-medium">Last purchase</th>
                          <th className="px-4 py-3 text-right font-medium">Observed revenue</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {matchingCustomers.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                              No customers match these filters.
                            </td>
                          </tr>
                        ) : (
                          matchingCustomers.map((profile) => (
                            <tr
                              key={profile.id}
                              className={selectedCustomerId === profile.id ? 'bg-blue-50/60' : 'hover:bg-slate-50'}
                            >
                              <td className="px-4 py-3">
                                <button
                                  type="button"
                                  onClick={() => setSelectedCustomerId(profile.id)}
                                  className="text-left font-semibold text-blue-800 hover:underline"
                                >
                                  {profile.name}
                                </button>
                              </td>
                              <td className="px-3 py-3 text-slate-600">
                                {profile.segment}
                                <div className="mt-0.5 text-slate-400">{profile.branchName ?? profile.city}</div>
                              </td>
                              <td className="px-3 py-3">
                                <span className={`rounded-full px-2 py-1 font-medium ${retentionTone(profile.retentionClassification)}`}>
                                  {profile.relationshipClassification.replace('-', ' ')}
                                </span>
                              </td>
                              <td className="px-3 py-3 text-right tabular-nums">{profile.purchaseCount}</td>
                              <td className="px-3 py-3 text-slate-600">{profile.lastPurchaseDate ?? 'Unknown'}</td>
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
                </div>

                <CustomerDetail
                  customer={selectedCustomer}
                  financialsRestricted={result.redactions?.customerFinancialsRedacted ?? false}
                  piiRestricted={result.redactions?.customerPiiRedacted ?? false}
                />
              </div>
            </section>
          )}

          {activeTab === 'retention' && (
            <section className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                {RETENTION_STATUSES.map((status) => (
                  <MetricCard key={status} label={retentionLabel(status)} value={counts[status]} />
                ))}
              </div>
              <div className="rounded-lg border border-slate-200 bg-white">
                <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row">
                  <label className="relative min-w-0 flex-1">
                    <span className="sr-only">Search retention list</span>
                    <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                    <input
                      value={customerSearch}
                      onChange={(event) => setCustomerSearch(event.target.value)}
                      placeholder="Search customers"
                      className="w-full rounded-md border border-slate-300 py-2 pl-9 pr-3 text-sm"
                    />
                  </label>
                  <select
                    value={retentionFilter}
                    onChange={(event) => setRetentionFilter(event.target.value)}
                    aria-label="Filter retention classification"
                    className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="all">All retention signals</option>
                    {RETENTION_STATUSES.map((status) => (
                      <option key={status} value={status}>{retentionLabel(status)}</option>
                    ))}
                  </select>
                </div>
                <div className="divide-y divide-slate-100">
                  {retentionCustomers.length === 0 ? (
                    <EmptyState>No non-healthy retention signals match the selected filters.</EmptyState>
                  ) : (
                    retentionCustomers
                      .sort((a, b) => priorityOrder(a.followUpPriority) - priorityOrder(b.followUpPriority))
                      .map((profile) => (
                        <div key={profile.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
                          <div>
                            <button
                              type="button"
                              onClick={() => openCustomer(profile.id)}
                              className="font-semibold text-blue-800 hover:underline"
                            >
                              {profile.name}
                            </button>
                            <p className="mt-1 text-sm text-slate-700">{profile.retentionExplanation}</p>
                            <p className="mt-1 text-xs text-slate-500">{profile.activityExplanation}</p>
                          </div>
                          <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${priorityTone(profile.followUpPriority)}`}>
                            {profile.followUpPriority === 'none' ? 'No priority' : `${profile.followUpPriority} priority`}
                          </span>
                        </div>
                      ))
                  )}
                </div>
              </div>
              <p className="text-xs text-slate-500">
                “Inactive” is a purchasing-activity signal, not a churn claim. Classifications require at least three distinct purchase dates; customers with less history remain unclassified.
              </p>
            </section>
          )}

          {activeTab === 'replenishment' && (
            <section className="space-y-4">
              <div className="rounded-md border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900">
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
                  {matchingReplenishments.map((recommendation) => (
                    <ReplenishmentCard
                      key={recommendation.id}
                      recommendation={recommendation}
                      onOpenCustomer={openCustomer}
                    />
                  ))}
                </div>
              )}
            </section>
          )}

          {activeTab === 'opportunities' && (
            <section className="space-y-4">
              <div className="rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
                Advisory possibilities only. Suggestions are based on documented catalog relationships, structured specifications, lifecycle status, or recorded assets—not confirmed customer requirements.
              </div>
              <FilterBar
                search={opportunitySearch}
                onSearch={setOpportunitySearch}
                placeholder="Search customer, category, product, or SKU"
                filter={opportunityType}
                onFilter={setOpportunityType}
                filterLabel="Opportunity type"
                options={OPPORTUNITY_TYPES.map((type) => [type, type.replace('-', ' ')])}
              />
              {matchingOpportunities.length === 0 ? (
                <EmptyState>No evidence-backed opportunities match this scope.</EmptyState>
              ) : (
                <div className="grid gap-3 lg:grid-cols-2">
                  {matchingOpportunities.map((opportunity) => (
                    <OpportunityCard
                      key={opportunity.id}
                      opportunity={opportunity}
                      onOpenCustomer={openCustomer}
                    />
                  ))}
                </div>
              )}
            </section>
          )}

          {categories.length > 0 && activeTab === 'customers' && (
            <p className="text-xs text-slate-500">
              Categories present in observed customer history: {categories.join(' · ')}.
            </p>
          )}
        </>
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

function MetricCard({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums text-slate-900">{value}</div>
    </div>
  );
}

function EmptyState({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
      {children}
    </div>
  );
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
    <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:flex-row">
      <label className="relative min-w-0 flex-1">
        <span className="sr-only">{placeholder}</span>
        <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
        <input
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          placeholder={placeholder}
          className="w-full rounded-md border border-slate-300 py-2 pl-9 pr-3 text-sm"
        />
      </label>
      <select
        value={filter}
        onChange={(event) => onFilter(event.target.value)}
        aria-label={`Filter by ${filterLabel}`}
        className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
      >
        <option value="all">All {filterLabel}</option>
        {options.map(([value, label]) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </select>
    </div>
  );
}

function CustomerDetail({
  customer,
  financialsRestricted,
  piiRestricted,
}: {
  customer?: Customer360Profile;
  financialsRestricted: boolean;
  piiRestricted: boolean;
}) {
  if (!customer) {
    return (
      <div className="rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
        Select a customer to review purchase and product history.
      </div>
    );
  }

  return (
    <article className="space-y-4 rounded-lg border border-slate-200 bg-white p-4">
      <header className="border-b border-slate-100 pb-3">
        <h2 className="text-lg font-semibold text-slate-900">{customer.name}</h2>
        <p className="mt-1 text-xs text-slate-500">
          {customer.segment} · {customer.branchName ?? customer.city} · CRM tier: {customer.crmRetentionTier}
        </p>
      </header>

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
        <span className={`mt-2 inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${retentionTone(customer.retentionClassification)}`}>
          {retentionLabel(customer.retentionClassification)}
        </span>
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
          <div className="mt-2 max-h-64 overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-2 py-2 font-medium">Date</th>
                  <th className="px-2 py-2 font-medium">Products</th>
                  <th className="px-2 py-2 text-right font-medium">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {customer.purchaseHistory.map((purchase) => (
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
        )}
      </div>

      <div className="border-t border-slate-100 pt-3 text-xs text-slate-500">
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
    <div className="rounded-md bg-slate-50 p-2.5">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="mt-0.5 text-sm font-medium text-slate-800">{value}</div>
    </div>
  );
}

function ReplenishmentCard({
  recommendation,
  onOpenCustomer,
}: {
  recommendation: ReplenishmentRecommendation;
  onOpenCustomer: (customerId: string) => void;
}) {
  return (
    <article className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={() => onOpenCustomer(recommendation.customerId)}
            className="font-semibold text-blue-800 hover:underline"
          >
            {recommendation.customerName}
          </button>
          <h3 className="mt-1 text-sm font-semibold text-slate-900">{recommendation.productName}</h3>
          <p className="font-mono text-xs text-slate-500">{recommendation.productSku} · {recommendation.category}</p>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${priorityTone(recommendation.priority)}`}>
          {recommendation.priority} priority
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <div><dt className="text-slate-500">Last purchase</dt><dd className="mt-0.5 font-medium">{recommendation.lastPurchaseDate}</dd></div>
        <div><dt className="text-slate-500">Historical interval</dt><dd className="mt-0.5 font-medium">{recommendation.historicalIntervalDays} days</dd></div>
        <div><dt className="text-slate-500">Expected repeat date</dt><dd className="mt-0.5 font-medium">{recommendation.expectedNextPurchaseDate}</dd></div>
        <div><dt className="text-slate-500">Evidence strength</dt><dd className="mt-0.5 font-medium capitalize">{recommendation.evidenceStrength}</dd></div>
      </dl>
      <p className="mt-3 text-xs leading-relaxed text-slate-700">{recommendation.evidence}</p>
      <p className="mt-1 text-xs text-slate-500">{recommendation.compatibilityEvidence}</p>
    </article>
  );
}

function OpportunityCard({
  opportunity,
  onOpenCustomer,
}: {
  opportunity: CustomerOpportunity;
  onOpenCustomer: (customerId: string) => void;
}) {
  return (
    <article className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={() => onOpenCustomer(opportunity.customerId)}
            className="font-semibold text-blue-800 hover:underline"
          >
            {opportunity.customerName}
          </button>
          <h3 className="mt-1 text-sm font-semibold text-slate-900">{opportunity.suggestedProductName}</h3>
          <p className="font-mono text-xs text-slate-500">
            {opportunity.suggestedProductSku} · {opportunity.suggestedCategory}
          </p>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${priorityTone(opportunity.priority)}`}>
          {opportunity.priority} priority
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-full bg-slate-100 px-2 py-1 capitalize text-slate-700">
          {opportunity.type.replace('-', ' ')}
        </span>
        <span className="text-slate-500">Evidence: {opportunity.evidenceStrength}</span>
      </div>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-slate-700">
        {opportunity.evidence.map((item) => <li key={item}>{item}</li>)}
      </ul>
      <p className="mt-3 text-xs leading-relaxed text-slate-600">{opportunity.rationale}</p>
      <div className="mt-3 flex items-center gap-1 text-[11px] text-slate-500">
        <ArrowRight className="h-3 w-3" />
        Based on {opportunity.sourceProductSku}; no sales value is forecast.
      </div>
    </article>
  );
}
