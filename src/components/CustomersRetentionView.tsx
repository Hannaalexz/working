import React, { useMemo, useState } from 'react';
import { CheckCircle2, Mail, Plus, RefreshCw, Send, Sparkles } from 'lucide-react';
import { predictCustomerConsumablesWindow } from '../engines/pricingAndAssets.ts';
import { auth, authFetch } from '../lib/firebase.ts';
import {
  makeId,
  saveDocumentWithTimestamps,
  type WorkspaceDataset,
  writeAuditLog,
} from '../services/enterpriseData.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type Customer,
  type CustomerSegment,
  type ReplenishmentOpportunity,
  type ReplenishmentStatus,
} from '../types/enterprise.ts';

interface Props {
  mode: 'customers' | 'replenishment' | 'retention';
  data: WorkspaceDataset;
  role: EnterpriseRole;
  onRefreshData: () => Promise<void>;
  onOpenAiWithPrompt: (prompt: string) => void;
}

export const CustomersRetentionView: React.FC<Props> = ({
  mode,
  data,
  role,
  onRefreshData,
  onOpenAiWithPrompt,
}) => {
  const [tierFilter, setTierFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [showNewCustomer, setShowNewCustomer] = useState(false);

  const [newCust, setNewCust] = useState({
    name: '',
    segment: 'Corporate Enterprise' as CustomerSegment,
    city: 'Addis Ababa',
    branchId: data.branches[0]?.id || 'branch_addis_hq',
    contactName: '',
    contactEmail: '',
    contactPhone: '',
    purchaseFrequencyDays: 45,
    consentEmail: true,
    consentSms: true,
    consentWhatsapp: false,
  });

  const perms = ROLE_PERMISSIONS[role];
  const uid = auth.currentUser?.uid || '';

  const filteredCustomers = useMemo(() => {
    const q = search.toLowerCase();
    return data.customers.filter((c) => {
      const matchTier = tierFilter === 'all' || c.retentionTier === tierFilter;
      const matchQ = !q || `${c.name} ${c.segment} ${c.city} ${c.contactName}`.toLowerCase().includes(q);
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

  async function handleAddCustomer(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const id = makeId('cust');
      await saveDocumentWithTimestamps(
        'customers',
        id,
        {
          id,
          name: newCust.name.trim(),
          segment: newCust.segment,
          city: newCust.city.trim(),
          branchId: newCust.branchId,
          contactName: newCust.contactName.trim(),
          contactEmail: newCust.contactEmail.trim(),
          contactPhone: newCust.contactPhone.trim(),
          assignedRepUid: uid,
          consentEmail: newCust.consentEmail,
          consentSms: newCust.consentSms,
          consentWhatsapp: newCust.consentWhatsapp,
          lifetimeValue: 0,
          avgOrderValue: 0,
          purchaseFrequencyDays: Number(newCust.purchaseFrequencyDays) || 45,
          lastPurchaseDate: new Date().toISOString().slice(0, 10),
          retentionTier: 'Loyal',
        },
        true,
      );
      await writeAuditLog({
        actorRole: role,
        action: 'CREATE_CUSTOMER',
        entityType: 'Customer',
        entityId: id,
        summary: `Registered customer ${newCust.name} (${newCust.segment}).`,
      });
      setShowNewCustomer(false);
      setFeedback(`Registered customer account ${newCust.name}.`);
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register customer.');
    }
  }

  async function handleGenerateAndQueueOutreach(
    customer: Customer,
    pred: ReturnType<typeof predictCustomerConsumablesWindow>,
  ) {
    if (!pred.recommendedConsumable) {
      setError('No compatible consumable found in catalog.');
      return;
    }
    const channel: ReplenishmentOpportunity['channel'] = customer.consentEmail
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
      const res = await authFetch('/api/ai/outreach', {
        method: 'POST',
        body: JSON.stringify({
          customerName: customer.name,
          contactName: customer.contactName,
          installedModel: data.assets.find((a) => a.customerId === customer.id)?.model || 'Enterprise Printer Fleet',
          consumableName: pred.recommendedConsumable.name,
          recommendedQty: pred.recommendedQty,
          expectedDate: pred.expectedDate,
          channel,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Outreach generation failed.');

      const id = makeId('rep');
      await saveDocumentWithTimestamps(
        'replenishmentOpportunities',
        id,
        {
          id,
          customerId: customer.id,
          customerName: customer.name,
          consumableSku: pred.recommendedConsumable.sku,
          consumableName: pred.recommendedConsumable.name,
          installedModel: data.assets.find((a) => a.customerId === customer.id)?.model || 'Installed Fleet',
          predictionBasis: pred.basis,
          expectedDate: pred.expectedDate,
          recommendedQty: pred.recommendedQty,
          confidencePct: pred.confidencePct,
          estimatedValue: Math.round(pred.recommendedQty * pred.recommendedConsumable.sellingPrice * 100) / 100,
          channel,
          draftMessage: json.message,
          status: 'Queued for Approval',
          ownerUid: uid,
        },
        true,
      );
      await writeAuditLog({
        actorRole: role,
        action: 'CREATE_REPLENISHMENT_OUTREACH',
        entityType: 'ReplenishmentOpportunity',
        entityId: id,
        summary: `Queued ${channel} outreach draft for ${customer.name} (${pred.recommendedConsumable.sku}).`,
      });
      setFeedback(`Generated AI ${channel} outreach draft for ${customer.name} and queued for approval.`);
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate outreach.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleUpdateOppStatus(opp: ReplenishmentOpportunity, status: ReplenishmentStatus) {
    if (status === 'Approved & Sent' && !perms.approveOutreach) {
      setError(`Role ${role} cannot approve or dispatch external outreach.`);
      return;
    }
    const cust = data.customers.find((c) => c.id === opp.customerId);
    if (status === 'Approved & Sent' && opp.channel === 'Email' && cust && !cust.consentEmail) {
      setError(`Consent policy block: ${cust.name} has opted out of Email outreach.`);
      return;
    }
    if (status === 'Approved & Sent' && opp.channel === 'SMS' && cust && !cust.consentSms) {
      setError(`Consent policy block: ${cust.name} has opted out of SMS outreach.`);
      return;
    }

    setBusyId(opp.id);
    setError('');
    setFeedback('');
    try {
      await saveDocumentWithTimestamps('replenishmentOpportunities', opp.id, { status }, false);
      await writeAuditLog({
        actorRole: role,
        action: `REPLENISHMENT_${status.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`,
        entityType: 'ReplenishmentOpportunity',
        entityId: opp.id,
        summary: `Updated replenishment opportunity for ${opp.customerName} to ${status}.`,
      });
      setFeedback(`Outreach for ${opp.customerName} marked ${status}.`);
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update opportunity.');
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
              ? 'Customer 360° & Consent Management'
              : mode === 'replenishment'
                ? 'Consumables Auto-Replenishment Engine'
                : 'Customer Retention & Lifecycle Intelligence'}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {mode === 'customers'
              ? 'Unified corporate & SME profiles, installed hardware counts, LTV, and communication consent controls.'
              : mode === 'replenishment'
                ? 'Distinguishes device telemetry, estimated page volume, and historical purchase cadence with approval-gated outreach.'
                : 'Segment analytics identifying High-Value, Loyal, At-Risk, and Inactive accounts for proactive retention.'}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {mode === 'customers' && (
            <button
              type="button"
              onClick={() => setShowNewCustomer(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Customer
            </button>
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

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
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
                  {filteredCustomers.map((c) => {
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
                          <div>{c.contactName}</div>
                          <div className="font-mono text-[11px] text-slate-400">{c.contactEmail}</div>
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
                  })}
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
            <h2 className="text-base font-semibold text-slate-900">
              Predicted Consumables Replenishment Windows
            </h2>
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
                    <th className="py-2 pl-4 font-medium text-right">Outreach Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {predictions.map(({ customer, pred }) => (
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
                          disabled={busyId === customer.id}
                          onClick={() => handleGenerateAndQueueOutreach(customer, pred)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 whitespace-nowrap"
                        >
                          <RefreshCw className={`w-3 h-3 ${busyId === customer.id ? 'animate-spin' : ''}`} />
                          Draft AI Outreach
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Approval-Gated Outreach Queue */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">
              Outreach Approval Queue &amp; Campaign Log
            </h2>
            <div className="divide-y divide-slate-100">
              {data.replenishmentOpportunities.map((opp) => (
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
                      {opp.draftMessage || `Recommended ${opp.recommendedQty} units by ${opp.expectedDate}.`}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {(opp.status === 'Identified' || opp.status === 'Queued for Approval') && perms.approveOutreach && (
                      <button
                        type="button"
                        disabled={busyId === opp.id}
                        onClick={() => handleUpdateOppStatus(opp, 'Approved & Sent')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap"
                      >
                        <Send className="w-3.5 h-3.5" />
                        Approve &amp; Send {opp.channel}
                      </button>
                    )}
                    {opp.status === 'Approved & Sent' && (
                      <button
                        type="button"
                        disabled={busyId === opp.id}
                        onClick={() => handleUpdateOppStatus(opp, 'Converted')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md whitespace-nowrap"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        Mark Converted
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {mode === 'retention' && (
        <div className="space-y-6">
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
              {data.customers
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
                ))}
            </div>
          </div>
        </div>
      )}

      {showNewCustomer && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleAddCustomer}
            className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Register Customer Account</h3>
              <button
                type="button"
                onClick={() => setShowNewCustomer(false)}
                className="text-slate-500 hover:text-slate-900"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Organization Name</label>
                <input
                  required
                  type="text"
                  value={newCust.name}
                  onChange={(e) => setNewCust((p) => ({ ...p, name: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Segment</label>
                <select
                  value={newCust.segment}
                  onChange={(e) => setNewCust((p) => ({ ...p, segment: e.target.value as CustomerSegment }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm"
                >
                  <option value="Corporate Enterprise">Corporate Enterprise</option>
                  <option value="Banking & Finance">Banking &amp; Finance</option>
                  <option value="Government & NGO">Government &amp; NGO</option>
                  <option value="SME">SME</option>
                  <option value="Education & Healthcare">Education &amp; Healthcare</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">City</label>
                <input
                  required
                  type="text"
                  value={newCust.city}
                  onChange={(e) => setNewCust((p) => ({ ...p, city: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Primary Contact Name</label>
                <input
                  required
                  type="text"
                  value={newCust.contactName}
                  onChange={(e) => setNewCust((p) => ({ ...p, contactName: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Contact Email</label>
                <input
                  required
                  type="email"
                  value={newCust.contactEmail}
                  onChange={(e) => setNewCust((p) => ({ ...p, contactEmail: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm"
                />
              </div>
            </div>
            <div className="flex items-center gap-4 pt-1">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={newCust.consentEmail}
                  onChange={(e) => setNewCust((p) => ({ ...p, consentEmail: e.target.checked }))}
                />
                <span>Email Consent</span>
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={newCust.consentSms}
                  onChange={(e) => setNewCust((p) => ({ ...p, consentSms: e.target.checked }))}
                />
                <span>SMS Consent</span>
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={newCust.consentWhatsapp}
                  onChange={(e) => setNewCust((p) => ({ ...p, consentWhatsapp: e.target.checked }))}
                />
                <span>WhatsApp Consent</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewCustomer(false)}
                className="px-3 py-2 border border-slate-200 rounded-md"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-white bg-blue-700 hover:bg-blue-800 rounded-md">
                Save Customer
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
