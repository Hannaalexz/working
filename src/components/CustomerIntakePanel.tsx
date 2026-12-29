import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileText,
  Mail,
  Phone,
  Plus,
  Search,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  AiWorkflowLaunchContext,
  CustomerDuplicateMatch,
  CustomerIntakeRecord,
  CustomerSegment,
} from '../types/enterprise.ts';
import {
  checkCustomerDuplicatesApi,
  confirmCustomerIntakeHandoffApi,
  createCustomerIntakeApi,
  listCustomerIntakesApi,
} from '../services/salesWorkflowApi.ts';
import { CustomerInteractionsPanel } from './CustomerInteractionsPanel.tsx';
import { StatusBadge, type BadgeTone } from './ui/WorkspacePrimitives.tsx';

interface Props {
  branchFilter: string;
  defaultBranchId: string;
  availableBranches: Array<{ id: string; name: string }>;
  onPrepareQuotationForIntake?: (intakeId: string) => void;
  onOpenAiWithPrompt?: (prompt: string, context?: AiWorkflowLaunchContext) => void;
}

const SEGMENTS: CustomerSegment[] = [
  'Corporate Enterprise',
  'Banking & Finance',
  'Government & NGO',
  'SME',
  'Education & Healthcare',
];

function intakeStatusMeta(status: CustomerIntakeRecord['status']): {
  label: string;
  tone: BadgeTone;
} {
  switch (status) {
    case 'handoff-queued':
      return { label: 'Waiting to sync', tone: 'warning' };
    case 'odoo-linked':
      return { label: 'In Directory', tone: 'success' };
    case 'archived':
      return { label: 'Archived', tone: 'neutral' };
    default:
      return { label: 'Draft', tone: 'info' };
  }
}

export const CustomerIntakePanel: React.FC<Props> = ({
  branchFilter,
  defaultBranchId,
  availableBranches,
  onPrepareQuotationForIntake,
  onOpenAiWithPrompt,
}) => {
  const [intakes, setIntakes] = useState<CustomerIntakeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);

  // Create form state
  const [companyName, setCompanyName] = useState('');
  const [segment, setSegment] = useState<CustomerSegment>('Corporate Enterprise');
  const [branchId, setBranchId] = useState(defaultBranchId || 'branch_addis_hq');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [city, setCity] = useState('');
  const [requirementsSummary, setRequirementsSummary] = useState('');
  const [notes, setNotes] = useState('');
  const [checkingDupes, setCheckingDupes] = useState(false);
  const [duplicates, setDuplicates] = useState<CustomerDuplicateMatch[] | null>(null);
  const [saving, setSaving] = useState(false);

  // Send to Odoo confirmation modal
  const [handoffTarget, setHandoffTarget] = useState<CustomerIntakeRecord | null>(null);
  const [handoffAck, setHandoffAck] = useState(false);
  const [submittingHandoff, setSubmittingHandoff] = useState(false);
  const [handoffMessage, setHandoffMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listCustomerIntakesApi(branchFilter);
      const list = res.intakes ?? [];
      setIntakes(list);
      setSelectedId((prev) => (prev && list.some((i) => i.id === prev) ? prev : list[0]?.id ?? null));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load saved customers.');
    } finally {
      setLoading(false);
    }
  }, [branchFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const branchName = (id: string) => {
    const raw = availableBranches.find((b) => b.id === id)?.name || id;
    return raw.replace(/^AMU Demo\s*[—–-]\s*/i, '');
  };

  const cleanSummary = (text: string) =>
    text.replace(/^Synthetic demo lead:\s*/i, '').trim();

  const cleanContactName = (name: string) =>
    name.replace(/\s*\(Demo(?:\s+Contact)?\)\s*/gi, '').trim();

  const friendlyHandoffMessage = (message: string) => {
    if (/Local Odoo 18 connector is not reachable/i.test(message)) {
      return 'Saved and waiting to sync with your main customer list (not connected right now).';
    }
    if (/Write endpoint is pending connector enablement/i.test(message)) {
      return 'Saved and queued for your main customer list (Odoo). Automatic sync will be turned on shortly.';
    }
    return message;
  };

  const filteredIntakes = intakes.filter((item) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      item.companyName.toLowerCase().includes(q) ||
      (item.contactName ?? '').toLowerCase().includes(q) ||
      (item.contactEmail ?? '').toLowerCase().includes(q) ||
      (item.city ?? '').toLowerCase().includes(q) ||
      item.segment.toLowerCase().includes(q)
    );
  });

  const selectedIntake =
    filteredIntakes.find((i) => i.id === selectedId) ??
    intakes.find((i) => i.id === selectedId) ??
    null;

  const handleCheckDuplicates = async () => {
    if (!companyName.trim()) {
      setError('Enter a company name first.');
      return;
    }
    setCheckingDupes(true);
    setError(null);
    try {
      const res = await checkCustomerDuplicatesApi({
        companyName: companyName.trim(),
        contactEmail: contactEmail.trim() || undefined,
        contactPhone: contactPhone.trim() || undefined,
      });
      setDuplicates(res.matches ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not check duplicates.');
    } finally {
      setCheckingDupes(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyName.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const res = await createCustomerIntakeApi({
        companyName: companyName.trim(),
        segment,
        branchId: branchId || defaultBranchId || 'branch_addis_hq',
        contactName: contactName.trim() || undefined,
        contactEmail: contactEmail.trim() || undefined,
        contactPhone: contactPhone.trim() || undefined,
        city: city.trim() || undefined,
        requirementsSummary: requirementsSummary.trim(),
        notes: notes.trim() || undefined,
      });
      setIntakes((prev) => [res.intake, ...prev]);
      setSelectedId(res.intake.id);
      setCompanyName('');
      setContactName('');
      setContactEmail('');
      setContactPhone('');
      setCity('');
      setRequirementsSummary('');
      setNotes('');
      setDuplicates(null);
      setShowCreateForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save customer.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmHandoff = async () => {
    if (!handoffTarget || !handoffAck) return;
    setSubmittingHandoff(true);
    setError(null);
    try {
      const res = await confirmCustomerIntakeHandoffApi(handoffTarget.id);
      setIntakes((prev) => prev.map((i) => (i.id === res.intake.id ? res.intake : i)));
      setHandoffMessage(res.message);
      setHandoffTarget(null);
      setHandoffAck(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add customer to directory.');
    } finally {
      setSubmittingHandoff(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search draft customers…"
            className="w-full rounded-lg border border-edge bg-surface py-1.5 pl-8 pr-3 text-xs text-ink placeholder:text-muted focus:border-brand focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={() => {
            setShowCreateForm((v) => !v);
            setDuplicates(null);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-brand-dark"
        >
          {showCreateForm ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {showCreateForm ? 'Close Form' : 'Add Customer'}
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
          {error}
        </div>
      )}

      {handoffMessage && selectedIntake?.handoffStatusMessage !== handoffMessage && (
        <div className="flex items-start justify-between gap-2 rounded-lg border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-xs text-warning">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            <span>{friendlyHandoffMessage(handoffMessage)}</span>
          </div>
          <button
            type="button"
            onClick={() => setHandoffMessage(null)}
            aria-label="Dismiss notice"
            className="text-warning hover:opacity-75"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {showCreateForm && (
        <form onSubmit={handleCreate} className="space-y-4 rounded-xl border border-line bg-surface p-5">
          <div className="flex items-center gap-2 border-b border-mist pb-3">
            <UserPlus className="h-4 w-4 text-brand" />
            <h4 className="text-sm font-semibold text-ink">New Customer</h4>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <label className="space-y-1 text-xs font-medium text-copy">
              Company Name *
              <input
                type="text"
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                maxLength={200}
                placeholder="e.g. Abyssinia Logistics"
                className="w-full rounded-lg border border-edge px-3 py-1.5 text-xs font-normal text-ink focus:border-brand focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-copy">
              Segment
              <select
                value={segment}
                onChange={(e) => setSegment(e.target.value as CustomerSegment)}
                className="w-full rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-normal text-ink"
              >
                {SEGMENTS.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium text-copy">
              Branch
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="w-full rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-normal text-ink"
              >
                {availableBranches.length > 0 ? (
                  availableBranches.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))
                ) : (
                  <option value={defaultBranchId || 'branch_addis_hq'}>
                    {defaultBranchId || 'Addis HQ'}
                  </option>
                )}
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium text-copy">
              Contact Name
              <input
                type="text"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                maxLength={140}
                className="w-full rounded-lg border border-edge px-3 py-1.5 text-xs font-normal text-ink"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-copy">
              Email
              <input
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                maxLength={160}
                className="w-full rounded-lg border border-edge px-3 py-1.5 text-xs font-normal text-ink"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-copy">
              Phone
              <input
                type="text"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                maxLength={60}
                className="w-full rounded-lg border border-edge px-3 py-1.5 text-xs font-normal text-ink"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-copy">
              City
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                maxLength={100}
                placeholder="Addis Ababa"
                className="w-full rounded-lg border border-edge px-3 py-1.5 text-xs font-normal text-ink"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-copy md:col-span-2">
              Initial Notes / Needs
              <textarea
                value={requirementsSummary}
                onChange={(e) => setRequirementsSummary(e.target.value)}
                rows={2}
                maxLength={2000}
                placeholder="What is the customer looking for?"
                className="w-full rounded-lg border border-edge px-3 py-1.5 text-xs font-normal text-ink"
              />
            </label>
          </div>

          {duplicates !== null && (
            <div
              className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                duplicates.length > 0
                  ? 'border-warning/25 bg-warning-soft text-warning'
                  : 'border-brand/30 bg-brand-soft text-brand'
              }`}
            >
              {duplicates.length === 0 ? (
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4" />
                  No matching existing customers found.
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="font-semibold">
                    {duplicates.length} similar customer{duplicates.length === 1 ? '' : 's'} found:
                  </div>
                  <ul className="list-disc pl-5">
                    {duplicates.map((m) => (
                      <li key={`${m.source}-${m.id}`}>
                        {m.name} — {m.matchReason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-mist pt-3">
            <button
              type="button"
              onClick={() => void handleCheckDuplicates()}
              disabled={checkingDupes}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-copy hover:bg-mist disabled:opacity-50"
            >
              <Search className="h-3.5 w-3.5" />
              {checkingDupes ? 'Checking…' : 'Check Duplicates'}
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-copy hover:bg-mist"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save Customer'}
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="overflow-hidden rounded-xl border border-line bg-surface lg:col-span-4">
          <div className="border-b border-mist bg-wash px-4 py-2.5 text-xs font-semibold text-copy">
            Drafts ({filteredIntakes.length})
          </div>
          {loading ? (
            <p className="p-4 text-xs text-muted">Loading…</p>
          ) : filteredIntakes.length === 0 ? (
            <p className="p-5 text-xs text-muted">
              {searchTerm.trim()
                ? 'No draft customers match your search.'
                : <>No draft customers yet. Click <strong>Add Customer</strong> to start.</>}
            </p>
          ) : (
            <div className="divide-y divide-mist">
              {filteredIntakes.map((intake) => {
                const meta = intakeStatusMeta(intake.status);
                const active = intake.id === selectedId;
                return (
                  <button
                    key={intake.id}
                    type="button"
                    onClick={() => setSelectedId(intake.id)}
                    className={`w-full px-4 py-3 text-left transition-colors ${
                      active ? 'bg-brand-soft' : 'hover:bg-wash'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-ink">{intake.companyName}</span>
                      <span className="shrink-0 text-[11px] text-muted">{meta.label}</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-muted">
                      {intake.segment} · {branchName(intake.branchId)}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="space-y-4 lg:col-span-8">
          {selectedIntake ? (
            <>
              <div className="space-y-3 rounded-xl border border-line bg-surface p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-base font-semibold text-ink">
                        {selectedIntake.companyName}
                      </h4>
                      <StatusBadge tone={intakeStatusMeta(selectedIntake.status).tone}>
                        {intakeStatusMeta(selectedIntake.status).label}
                      </StatusBadge>
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      {selectedIntake.segment} · {branchName(selectedIntake.branchId)}
                      {selectedIntake.city ? ` · ${selectedIntake.city}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {onPrepareQuotationForIntake && (
                      <button
                        type="button"
                        onClick={() => onPrepareQuotationForIntake(selectedIntake.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1.5 text-[11px] font-medium text-copy hover:bg-mist"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Create Quote
                      </button>
                    )}
                    {selectedIntake.status !== 'odoo-linked' &&
                      selectedIntake.status !== 'handoff-queued' && (
                        <button
                          type="button"
                          onClick={() => {
                            setHandoffTarget(selectedIntake);
                            setHandoffAck(false);
                          }}
                          className="inline-flex items-center gap-1 rounded-md bg-brand px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-dark"
                        >
                          Send to Customer List
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      )}
                  </div>
                </div>

                {(selectedIntake.contactName || selectedIntake.contactEmail || selectedIntake.contactPhone) && (
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-copy">
                    {selectedIntake.contactName && (
                      <span className="inline-flex items-center gap-1.5">
                        <User className="h-3.5 w-3.5 text-muted" />
                        <strong className="font-medium text-ink">{cleanContactName(selectedIntake.contactName)}</strong>
                      </span>
                    )}
                    {selectedIntake.contactEmail && (
                      <span className="inline-flex items-center gap-1.5">
                        <Mail className="h-3.5 w-3.5 text-muted" />
                        {selectedIntake.contactEmail}
                      </span>
                    )}
                    {selectedIntake.contactPhone && (
                      <span className="inline-flex items-center gap-1.5">
                        <Phone className="h-3.5 w-3.5 text-muted" />
                        {selectedIntake.contactPhone}
                      </span>
                    )}
                  </div>
                )}

                {selectedIntake.requirementsSummary && (
                  <div className="rounded-lg border border-mist bg-wash px-3.5 py-2.5 text-xs leading-relaxed text-copy">
                    {cleanSummary(selectedIntake.requirementsSummary)}
                  </div>
                )}

                {selectedIntake.handoffStatusMessage && (
                  <div className="flex items-start gap-2 rounded-lg border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-xs text-warning">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                    <span>{friendlyHandoffMessage(selectedIntake.handoffStatusMessage)}</span>
                  </div>
                )}
              </div>

              <CustomerInteractionsPanel
                intakeId={selectedIntake.id}
                entityName={selectedIntake.companyName}
                entityLabel="Customer"
                branchId={selectedIntake.branchId}
                onAnalyzeWithAi={onOpenAiWithPrompt}
                onOpenQuotation={
                  onPrepareQuotationForIntake
                    ? () => onPrepareQuotationForIntake(selectedIntake.id)
                    : undefined
                }
              />
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-edge bg-surface p-10 text-center text-xs text-muted">
              Select a customer on the left to view details, notes, and quotes.
            </div>
          )}
        </div>
      </div>

      {handoffTarget && (
        <div
          className="amu-overlay fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={() => {
            setHandoffTarget(null);
            setHandoffAck(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-2xl"
          >
            <h4 className="text-sm font-semibold text-ink">Send to Customer List</h4>
            <p className="text-xs leading-relaxed text-copy">
              This marks <strong>{handoffTarget.companyName}</strong> to be added to your main customer list (Odoo). If Odoo isn&apos;t connected right now, they stay saved here in a waiting queue.
            </p>
            <label className="flex items-start gap-2 text-xs text-copy">
              <input
                type="checkbox"
                checked={handoffAck}
                onChange={(e) => setHandoffAck(e.target.checked)}
                className="mt-0.5 rounded border-edge text-brand focus:ring-brand"
              />
              <span>I confirmed this customer isn&apos;t already on the list.</span>
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setHandoffTarget(null);
                  setHandoffAck(false);
                }}
                className="rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-copy hover:bg-mist"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!handoffAck || submittingHandoff}
                onClick={() => void handleConfirmHandoff()}
                className="rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
              >
                {submittingHandoff ? 'Sending…' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
