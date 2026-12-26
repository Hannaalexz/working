import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileText,
  Plus,
  Search,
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
  updateCustomerIntakeApi,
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
    case 'qualified':
      return { label: 'Qualified', tone: 'info' };
    case 'handoff-queued':
      return { label: 'Pending Sync', tone: 'warning' };
    case 'odoo-linked':
      return { label: 'Active Customer', tone: 'success' };
    case 'archived':
      return { label: 'Archived', tone: 'neutral' };
    default:
      return { label: 'Draft', tone: 'neutral' };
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
      setError(err instanceof Error ? err.message : 'Unable to load leads.');
    } finally {
      setLoading(false);
    }
  }, [branchFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const branchName = (id: string) =>
    availableBranches.find((b) => b.id === id)?.name || id;

  const selectedIntake = intakes.find((i) => i.id === selectedId) ?? null;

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
      setError(err instanceof Error ? err.message : 'Failed to save lead.');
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
      setError(err instanceof Error ? err.message : 'Could not send lead.');
    } finally {
      setSubmittingHandoff(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e5e7eb] bg-white px-5 py-3.5">
        <div className="text-xs text-[#6b7280]">
          <strong className="font-semibold text-[#111827]">{intakes.length}</strong> saved lead
          {intakes.length === 1 ? '' : 's'}
        </div>
        <button
          type="button"
          onClick={() => {
            setShowCreateForm((v) => !v);
            setDuplicates(null);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#0d625b]"
        >
          {showCreateForm ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {showCreateForm ? 'Close Form' : 'New Lead'}
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
          {error}
        </div>
      )}

      {handoffMessage && (
        <div className="flex items-start justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>{handoffMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setHandoffMessage(null)}
            className="text-amber-700 hover:text-amber-900"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {showCreateForm && (
        <form onSubmit={handleCreate} className="space-y-4 rounded-xl border border-[#e5e7eb] bg-white p-5">
          <div className="flex items-center gap-2 border-b border-[#f3f4f6] pb-3">
            <UserPlus className="h-4 w-4 text-[#0f766e]" />
            <h4 className="text-sm font-semibold text-[#111827]">New Lead</h4>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <label className="space-y-1 text-xs font-medium text-[#374151]">
              Company Name *
              <input
                type="text"
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                maxLength={200}
                placeholder="e.g. Abyssinia Logistics"
                className="w-full rounded-lg border border-[#d1d5db] px-3 py-1.5 text-xs font-normal text-[#111827] focus:border-[#0f766e] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-[#374151]">
              Segment
              <select
                value={segment}
                onChange={(e) => setSegment(e.target.value as CustomerSegment)}
                className="w-full rounded-lg border border-[#d1d5db] bg-white px-3 py-1.5 text-xs font-normal text-[#111827]"
              >
                {SEGMENTS.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium text-[#374151]">
              Branch
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="w-full rounded-lg border border-[#d1d5db] bg-white px-3 py-1.5 text-xs font-normal text-[#111827]"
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
            <label className="space-y-1 text-xs font-medium text-[#374151]">
              Contact Name
              <input
                type="text"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                maxLength={140}
                className="w-full rounded-lg border border-[#d1d5db] px-3 py-1.5 text-xs font-normal text-[#111827]"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-[#374151]">
              Email
              <input
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                maxLength={160}
                className="w-full rounded-lg border border-[#d1d5db] px-3 py-1.5 text-xs font-normal text-[#111827]"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-[#374151]">
              Phone
              <input
                type="text"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                maxLength={60}
                className="w-full rounded-lg border border-[#d1d5db] px-3 py-1.5 text-xs font-normal text-[#111827]"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-[#374151]">
              City
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                maxLength={100}
                placeholder="Addis Ababa"
                className="w-full rounded-lg border border-[#d1d5db] px-3 py-1.5 text-xs font-normal text-[#111827]"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-[#374151] md:col-span-2">
              Initial Notes / Needs
              <textarea
                value={requirementsSummary}
                onChange={(e) => setRequirementsSummary(e.target.value)}
                rows={2}
                maxLength={2000}
                placeholder="What is the customer looking for?"
                className="w-full rounded-lg border border-[#d1d5db] px-3 py-1.5 text-xs font-normal text-[#111827]"
              />
            </label>
          </div>

          {duplicates !== null && (
            <div
              className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                duplicates.length > 0
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-[#0f766e]/30 bg-[#f0fdfa] text-[#0f766e]'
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

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#f3f4f6] pt-3">
            <button
              type="button"
              onClick={() => void handleCheckDuplicates()}
              disabled={checkingDupes}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#d1d5db] bg-white px-3 py-1.5 text-xs font-medium text-[#374151] hover:bg-[#f3f4f6] disabled:opacity-50"
            >
              <Search className="h-3.5 w-3.5" />
              {checkingDupes ? 'Checking…' : 'Check Duplicates'}
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="rounded-lg border border-[#d1d5db] bg-white px-3 py-1.5 text-xs font-medium text-[#374151] hover:bg-[#f3f4f6]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-[#0f766e] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0d625b] disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save Lead'}
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white lg:col-span-4">
          <div className="border-b border-[#f3f4f6] bg-[#f9fafb] px-4 py-2.5 text-xs font-semibold text-[#374151]">
            Leads ({intakes.length})
          </div>
          {loading ? (
            <p className="p-4 text-xs text-[#6b7280]">Loading…</p>
          ) : intakes.length === 0 ? (
            <p className="p-5 text-xs text-[#6b7280]">
              No leads yet. Click <strong>New Lead</strong> to add one.
            </p>
          ) : (
            <div className="divide-y divide-[#f3f4f6]">
              {intakes.map((intake) => {
                const meta = intakeStatusMeta(intake.status);
                const active = intake.id === selectedId;
                return (
                  <button
                    key={intake.id}
                    type="button"
                    onClick={() => setSelectedId(intake.id)}
                    className={`w-full px-4 py-3 text-left transition-colors ${
                      active ? 'bg-[#f0fdfa]' : 'hover:bg-[#f9fafb]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-[#111827]">{intake.companyName}</span>
                      <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#6b7280]">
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
              <div className="space-y-3 rounded-xl border border-[#e5e7eb] bg-white p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-base font-semibold text-[#111827]">
                        {selectedIntake.companyName}
                      </h4>
                      <StatusBadge tone={intakeStatusMeta(selectedIntake.status).tone}>
                        {intakeStatusMeta(selectedIntake.status).label}
                      </StatusBadge>
                    </div>
                    <p className="mt-1 text-xs text-[#6b7280]">
                      {selectedIntake.segment} · {branchName(selectedIntake.branchId)}
                      {selectedIntake.city ? ` · ${selectedIntake.city}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedIntake.status === 'draft-intake' && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const res = await updateCustomerIntakeApi(selectedIntake.id, { status: 'qualified' });
                            setIntakes((prev) => prev.map((i) => (i.id === res.intake.id ? res.intake : i)));
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Failed to update status.');
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-[#d1d5db] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#374151] hover:bg-[#f3f4f6]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#0f766e]" />
                        Qualify
                      </button>
                    )}
                    {onPrepareQuotationForIntake && (
                      <button
                        type="button"
                        onClick={() => onPrepareQuotationForIntake(selectedIntake.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#d1d5db] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#374151] hover:bg-[#f3f4f6]"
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
                          className="inline-flex items-center gap-1 rounded-md bg-[#141923] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1f2937]"
                        >
                          Send to Odoo
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      )}
                  </div>
                </div>

                {selectedIntake.requirementsSummary && (
                  <div className="rounded-lg border border-[#f3f4f6] bg-[#f9fafb] px-3.5 py-2.5 text-xs text-[#374151]">
                    {selectedIntake.requirementsSummary}
                  </div>
                )}

                {selectedIntake.handoffStatusMessage && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    {selectedIntake.handoffStatusMessage}
                  </div>
                )}
              </div>

              <CustomerInteractionsPanel
                intakeId={selectedIntake.id}
                entityName={selectedIntake.companyName}
                entityLabel="Lead"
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
            <div className="rounded-xl border border-dashed border-[#d1d5db] bg-white p-10 text-center text-xs text-[#6b7280]">
              Select a lead to view details, notes, and quotes.
            </div>
          )}
        </div>
      </div>

      {handoffTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#141923]/55 p-4 backdrop-blur-[2px]"
          onClick={() => {
            setHandoffTarget(null);
            setHandoffAck(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-2xl border border-[#e5e7eb] bg-white p-6 shadow-2xl"
          >
            <h4 className="text-sm font-semibold text-[#111827]">Send Lead to Odoo</h4>
            <p className="text-xs text-[#4b5563]">
              Send <strong>{handoffTarget.companyName}</strong> to be added as a customer record.
            </p>
            <label className="flex items-start gap-2 text-xs text-[#374151]">
              <input
                type="checkbox"
                checked={handoffAck}
                onChange={(e) => setHandoffAck(e.target.checked)}
                className="mt-0.5 rounded border-[#d1d5db] text-[#0f766e] focus:ring-[#0f766e]"
              />
              <span>I confirmed this customer is not already in the directory.</span>
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setHandoffTarget(null);
                  setHandoffAck(false);
                }}
                className="rounded-lg border border-[#d1d5db] bg-white px-3 py-1.5 text-xs font-medium text-[#374151] hover:bg-[#f3f4f6]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!handoffAck || submittingHandoff}
                onClick={() => void handleConfirmHandoff()}
                className="rounded-lg bg-[#0f766e] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0d625b] disabled:opacity-50"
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
