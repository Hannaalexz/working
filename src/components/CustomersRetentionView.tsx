import React, { useMemo, useState } from 'react';
import { Copy, Info, RefreshCw, Search, Sparkles, Trash2 } from 'lucide-react';
import { computeEnterpriseMetricsSummary } from '../engines/businessMetrics.ts';
import { predictCustomerConsumablesWindow } from '../engines/pricingAndAssets.ts';
import { apiRequestJson } from '../lib/firebase.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type FilteredCustomer,
  type FilteredReplenishmentOpportunity,
  type RolePermissions,
} from '../types/enterprise.ts';
import { KpiCard, StatusBadge } from './ui/WorkspacePrimitives.tsx';

interface Props {
  mode: 'customers' | 'replenishment' | 'retention';
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions?: RolePermissions;
  onRefreshData: () => Promise<void>;
  onOpenAiWithPrompt: (prompt: string) => void;
}

interface SessionOutreachDraft {
  id: string;
  customerId: string;
  customerName: string;
  consumableSku: string;
  channel: FilteredReplenishmentOpportunity['channel'];
  recommendedQty: number;
  expectedDate: string;
  message: string;
}

export const CustomersRetentionView: React.FC<Props> = ({
  mode,
  data,
  role,
  permissions,
  onOpenAiWithPrompt,
}) => {
  const [tierFilter, setTierFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [oppSearch, setOppSearch] = useState('');
  const [oppStatusFilter, setOppStatusFilter] = useState<string>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [sessionDrafts, setSessionDrafts] = useState<SessionOutreachDraft[]>([]);

  const perms = permissions ?? ROLE_PERMISSIONS[role];
  const canDraftOutreach =
    perms.viewCustomerPii && (perms.createQuotations || perms.approveOutreach);

  const metricsSummary = useMemo(
    () =>
      data.metricsSummary ??
      computeEnterpriseMetricsSummary(
        {
          provenance: data.provenance,
          products: data.products,
          inventory: data.inventory,
          customers: data.customers,
          quotations: data.quotations,
          salesOrders: data.salesOrders,
          assets: data.assets,
          serviceRecords: data.serviceRecords,
        },
        perms,
      ),
    [data, perms],
  );

  const filteredReplenishments = useMemo(() => {
    const q = oppSearch.toLowerCase();
    return data.replenishmentOpportunities.filter((opp) => {
      const matchStatus = oppStatusFilter === 'all' || opp.status === oppStatusFilter;
      const matchQuery =
        !q ||
        `${opp.customerName} ${opp.consumableSku} ${opp.consumableName} ${opp.channel}`
          .toLowerCase()
          .includes(q);
      return matchStatus && matchQuery;
    });
  }, [data.replenishmentOpportunities, oppSearch, oppStatusFilter]);

  const filteredCustomers = useMemo(() => {
    const q = search.toLowerCase();
    return data.customers.filter((c) => {
      const matchTier = tierFilter === 'all' || c.retentionTier === tierFilter;
      const matchQ =
        !q ||
        `${c.name} ${c.segment} ${c.city} ${c.contactName ?? ''}`.toLowerCase().includes(q);
      return matchTier && matchQ;
    });
  }, [data.customers, tierFilter, search]);

  const predictions = useMemo(() => {
    return data.customers.map((cust) => {
      const custAssets = data.assets.filter((a) => a.customerId === cust.id);
      const pred = predictCustomerConsumablesWindow(cust, custAssets, data.products);
      return { customer: cust, custAssets, pred };
    });
  }, [data.customers, data.assets, data.products]);

  async function handleGenerateOutreachDraft(
    customer: FilteredCustomer,
    pred: ReturnType<typeof predictCustomerConsumablesWindow>,
  ) {
    if (!canDraftOutreach) {
      setError(
        `Role ${role} requires customer PII visibility and quotation or outreach approval permissions to draft outreach.`,
      );
      return;
    }
    if (!pred.recommendedConsumable) {
      setError('No compatible consumable found in catalog.');
      return;
    }
    const channel: FilteredReplenishmentOpportunity['channel'] = customer.consentEmail
      ? 'Email'
      : customer.consentWhatsapp
        ? 'WhatsApp'
        : customer.consentSms
          ? 'SMS'
          : 'CRM Notification';

    setBusyId(customer.id);
    setError('');
    setFeedback('');
    try {
      const json = await apiRequestJson<{ message: string }>('/api/ai/outreach', {
        method: 'POST',
        body: JSON.stringify({
          customerId: customer.id,
          consumableSku: pred.recommendedConsumable.sku,
          recommendedQty: pred.recommendedQty,
          expectedDate: pred.expectedDate,
          channel,
        }),
      });

      const draft: SessionOutreachDraft = {
        id: `draft_${customer.id}_${Date.now()}`,
        customerId: customer.id,
        customerName: customer.name,
        consumableSku: pred.recommendedConsumable.sku,
        channel,
        recommendedQty: pred.recommendedQty,
        expectedDate: pred.expectedDate,
        message: json.message,
      };
      setSessionDrafts((prev) => [draft, ...prev]);
      setFeedback(
        `Generated ${channel} outreach draft for ${customer.name} in your local session (Draft Only — not queued or sent).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate outreach draft.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {mode === 'customers'
              ? 'Customer 360° & Consent Intelligence'
              : mode === 'replenishment'
                ? 'Consumables Replenishment Recommendations'
                : 'Customer Retention & Lifecycle Intelligence'}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {mode === 'customers'
              ? 'Read-only customer intelligence, installed fleet counts, LTV, and communication consent flags.'
              : mode === 'replenishment'
                ? 'Replenishment window predictions and consent-checked AI outreach drafts (Draft Only).'
                : 'Segment analytics identifying High-Value, Loyal, At-Risk, and Inactive accounts.'}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {mode === 'customers' && (
            <StatusBadge tone="neutral">Master in Odoo 18</StatusBadge>
          )}
          <button
            type="button"
            onClick={() =>
              onOpenAiWithPrompt(
                'Identify customers due for toner replenishment within 14 days and propose personalized retention strategies for At-Risk and Inactive accounts.',
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Retention Copilot
          </button>
        </div>
      </div>

      <div className="px-4 py-2.5 bg-slate-100 border border-slate-200 rounded-md text-xs text-slate-700 flex items-center gap-2">
        <Info className="w-4 h-4 text-slate-500 shrink-0" />
        <span>
          <strong>Intelligence &amp; Drafts Only:</strong> Customer master updates, replenishment conversions, and external message dispatch are executed in <strong>Odoo 18</strong> / external messaging integrations.
        </span>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-3 bg-blue-50 border border-blue-200 rounded-md text-xs text-blue-900">
          <span>{feedback}</span>
        </div>
      )}

      {mode === 'customers' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search customers by name, segment, city, or contact..."
              className="flex-1 px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
            />
            <select
              value={tierFilter}
              onChange={(e) => setTierFilter(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
            >
              <option value="all">All Retention Tiers</option>
              <option value="High-Value">High-Value</option>
              <option value="Loyal">Loyal</option>
              <option value="At-Risk">At-Risk</option>
              <option value="Inactive">Inactive</option>
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="py-3 px-4 font-medium">Account Name</th>
                    <th className="py-3 px-3 font-medium">Segment / City</th>
                    <th className="py-3 px-3 font-medium">Primary Contact</th>
                    <th className="py-3 px-3 font-medium text-right">Devices</th>
                    <th className="py-3 px-3 font-medium text-right">Lifetime Value</th>
                    <th className="py-3 px-3 font-medium">Consent Channels</th>
                    <th className="py-3 px-4 font-medium">Tier</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCustomers.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 px-4 text-center text-slate-500">
                        No customers match the selected branch or search filter.
                      </td>
                    </tr>
                  ) : (
                    filteredCustomers.map((c) => {
                      const deviceCount = data.assets.filter((a) => a.customerId === c.id).length;
                      const channels = [
                        c.consentEmail ? 'Email' : null,
                        c.consentSms ? 'SMS' : null,
                        c.consentWhatsapp ? 'WhatsApp' : null,
                      ]
                        .filter(Boolean)
                        .join(' · ');
                      return (
                        <tr key={c.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-semibold text-slate-900">{c.name}</td>
                          <td className="py-3 px-3 text-slate-600">
                            {c.segment} · {c.city}
                          </td>
                          <td className="py-3 px-3 text-slate-600">
                            {perms.viewCustomerPii && (c.contactName || c.contactEmail) ? (
                              <>
                                <div>{c.contactName}</div>
                                <div className="font-mono text-[11px] text-slate-400">{c.contactEmail}</div>
                              </>
                            ) : (
                              <span className="text-slate-400 italic">Restricted (PII)</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums">{deviceCount}</td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold">
                            ${c.lifetimeValue.toLocaleString()}
                          </td>
                          <td className="py-3 px-3 text-slate-600">{channels || 'Opted Out'}</td>
                          <td className="py-3 px-4">
                            <span
                              className={`font-medium ${
                                c.retentionTier === 'At-Risk'
                                  ? 'text-amber-700'
                                  : c.retentionTier === 'Inactive'
                                    ? 'text-red-700'
                                    : 'text-emerald-700'
                              }`}
                            >
                              {c.retentionTier}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {mode === 'replenishment' && (
        <div className="space-y-6">
          {/* Predictive Consumption Table */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">
                Predicted Consumables Replenishment Windows
              </h2>
              {!canDraftOutreach && (
                <span className="text-xs text-slate-500">
                  Outreach drafting restricted (requires Customer PII &amp; Quotation/Outreach permission)
                </span>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-4 font-medium">Customer</th>
                    <th className="py-2 px-3 font-medium">Predicted Consumable</th>
                    <th className="py-2 px-3 font-medium">Prediction Basis</th>
                    <th className="py-2 px-3 font-medium">Expected Window</th>
                    <th className="py-2 px-3 font-medium text-right">Est. Qty</th>
                    <th className="py-2 px-3 font-medium text-right">Confidence</th>
                    <th className="py-2 pl-4 font-medium text-right">Outreach Draft</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {predictions.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        No replenishment predictions available in the current branch scope.
                      </td>
                    </tr>
                  ) : (
                    predictions.map(({ customer, pred }) => (
                      <tr key={customer.id} className="hover:bg-slate-50">
                        <td className="py-3 pr-4 font-semibold text-slate-900">{customer.name}</td>
                        <td className="py-3 px-3">
                          <div className="font-mono text-slate-800">{pred.recommendedConsumable?.sku}</div>
                          <div className="text-slate-500">{pred.recommendedConsumable?.name}</div>
                        </td>
                        <td className="py-3 px-3 text-slate-600">{pred.basis}</td>
                        <td className="py-3 px-3 font-mono tabular-nums">
                          {pred.expectedDate}{' '}
                          <span className={pred.daysRemaining <= 7 ? 'text-red-700 font-semibold' : 'text-slate-500'}>
                            ({pred.daysRemaining >= 0 ? `in ${pred.daysRemaining}d` : `${Math.abs(pred.daysRemaining)}d overdue`})
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">{pred.recommendedQty}</td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">{pred.confidencePct}%</td>
                        <td className="py-3 pl-4 text-right">
                          <button
                            type="button"
                            disabled={busyId === customer.id || !canDraftOutreach}
                            onClick={() => handleGenerateOutreachDraft(customer, pred)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 whitespace-nowrap"
                          >
                            <RefreshCw className={`w-3 h-3 ${busyId === customer.id ? 'animate-spin' : ''}`} />
                            Draft AI Outreach
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {sessionDrafts.length > 0 && (
            <div className="bg-white border border-blue-200 rounded-lg p-5 space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Generated Outreach Drafts (Session Draft Only — Not Sent)
                </h2>
                <p className="text-xs text-slate-500">
                  Copy and review manually. No message was dispatched and no record was written to Firestore or Odoo 18.
                </p>
              </div>
              <div className="divide-y divide-slate-100">
                {sessionDrafts.map((draft) => (
                  <div key={draft.id} className="py-3 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="font-semibold text-slate-900">
                        {draft.customerName} · <span className="font-mono">{draft.consumableSku}</span> ·{' '}
                        <span className="text-blue-700">{draft.channel} Draft</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(draft.message);
                            setFeedback(`Copied ${draft.channel} draft for ${draft.customerName} to clipboard.`);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-700 bg-slate-100 hover:bg-slate-200 rounded"
                        >
                          <Copy className="w-3 h-3" />
                          Copy Draft
                        </button>
                        <button
                          type="button"
                          onClick={() => setSessionDrafts((prev) => prev.filter((d) => d.id !== draft.id))}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-500 hover:text-red-700"
                        >
                          <Trash2 className="w-3 h-3" />
                          Dismiss
                        </button>
                      </div>
                    </div>
                    <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-md p-3">
                      {draft.message}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Read-Only Replenishment Snapshot */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">
                Replenishment Recommendations Snapshot (Read-Only)
              </h2>
              <span className="text-xs text-slate-500">
                Campaign dispatch &amp; order conversion happen in Odoo 18
              </span>
            </div>
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={oppSearch}
                  onChange={(e) => setOppSearch(e.target.value)}
                  placeholder="Search opportunities by customer, consumable SKU, or channel..."
                  className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                />
              </div>
              <select
                value={oppStatusFilter}
                onChange={(e) => setOppStatusFilter(e.target.value)}
                className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
              >
                <option value="all">All Statuses</option>
                <option value="Identified">Identified</option>
                <option value="Queued for Approval">Queued for Approval</option>
                <option value="Approved & Sent">Approved &amp; Sent</option>
                <option value="Converted">Converted</option>
                <option value="Dismissed">Dismissed</option>
              </select>
            </div>
            <div className="divide-y divide-slate-100">
              {filteredReplenishments.length === 0 ? (
                <p className="py-4 text-xs text-slate-500">
                  No replenishment opportunities match the current search or status filter.
                </p>
              ) : (
                filteredReplenishments.map((opp) => (
                  <div key={opp.id} className="py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                    <div className="space-y-1 max-w-3xl">
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <span className="font-semibold text-slate-900 text-sm">{opp.customerName}</span>
                        <span>·</span>
                        <span className="font-mono">{opp.consumableSku}</span>
                        <span>·</span>
                        <span>Channel: {opp.channel}</span>
                        <span>·</span>
                        <span
                          className={`font-medium ${
                            opp.status === 'Approved & Sent' || opp.status === 'Converted'
                              ? 'text-emerald-700'
                              : opp.status === 'Queued for Approval'
                                ? 'text-amber-700'
                                : 'text-blue-700'
                          }`}
                        >
                          {opp.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-md p-3">
                        {opp.draftMessage
                          ? opp.draftMessage
                          : !perms.viewCustomerPii
                            ? `Recommended ${opp.recommendedQty} units by ${opp.expectedDate} (contact outreach message restricted).`
                            : `Recommended ${opp.recommendedQty} units by ${opp.expectedDate}.`}
                      </p>
                    </div>

                    <div className="text-xs text-slate-500 shrink-0">
                      Recommendation only · Execute in Odoo 18
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {mode === 'retention' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="Active Accounts"
              value={metricsSummary.customers.activeCustomers}
              subtext={`Of ${metricsSummary.customers.totalCustomers} in scope`}
              tone="info"
            />
            <KpiCard
              label="Repeat Customers"
              value={metricsSummary.customers.repeatCustomers}
              subtext="2+ recorded sales orders"
              tone="success"
            />
            <KpiCard
              label="Declining Activity"
              value={metricsSummary.customers.decliningCustomers}
              subtext="At-Risk, Inactive, or overdue cadence"
              tone="warning"
            />
            <KpiCard
              label="Avg Purchase Frequency"
              value={
                metricsSummary.customers.averagePurchaseFrequencyDays !== null
                  ? `${metricsSummary.customers.averagePurchaseFrequencyDays} days`
                  : 'N/A'
              }
              subtext={`${metricsSummary.customers.newCustomers} new account(s)`}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            {(['High-Value', 'Loyal', 'At-Risk', 'Inactive'] as const).map((tier) => {
              const matching = data.customers.filter((c) => c.retentionTier === tier);
              const ltvSum = matching.reduce((s, c) => s + c.lifetimeValue, 0);
              return (
                <div key={tier} className="bg-white border border-slate-200 rounded-lg p-5">
                  <div className="text-xs font-medium text-slate-500">{tier} Segment</div>
                  <div className="text-2xl font-semibold font-mono tabular-nums mt-1 text-slate-900">
                    {matching.length} Accounts
                  </div>
                  <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                    LTV: ${ltvSum.toLocaleString()}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">
              At-Risk &amp; Inactive Customer Intervention Playbooks
            </h2>
            <div className="divide-y divide-slate-100">
              {data.customers.filter((c) => c.retentionTier === 'At-Risk' || c.retentionTier === 'Inactive')
                .length === 0 ? (
                <p className="py-4 text-xs text-slate-500">
                  No At-Risk or Inactive accounts in the current branch scope.
                </p>
              ) : (
                data.customers
                  .filter((c) => c.retentionTier === 'At-Risk' || c.retentionTier === 'Inactive')
                  .map((c) => (
                    <div key={c.id} className="py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                      <div>
                        <div className="text-sm font-semibold text-slate-900">
                          {c.name} <span className="text-xs font-medium text-red-700 ml-2">· {c.retentionTier}</span>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                          Last purchase: {c.lastPurchaseDate || 'Unknown'} · Expected cadence: every {c.purchaseFrequencyDays} days · LTV ${c.lifetimeValue.toLocaleString()}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenAiWithPrompt(
                            `Recommend a tailored retention and cross-sell strategy for ${c.name} (${c.retentionTier}, last purchase ${c.lastPurchaseDate}, LTV $${c.lifetimeValue}).`,
                          )
                        }
                        className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md whitespace-nowrap self-start sm:self-center"
                      >
                        Generate Retention Plan
                      </button>
                    </div>
                  ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
