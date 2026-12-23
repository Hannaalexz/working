import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileText,
  Plus,
  Search,
  ShieldAlert,
  UserPlus,
  X,
} from 'lucide-react';
import { ACTION_HINTS, ACTIONS, WORKFLOW_STEPS } from '../lib/terminology.ts';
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
      return { label: 'Qualified Intake', tone: 'info' };
    case 'handoff-queued':
      return { label: 'Handoff Queued (Odoo Pending)', tone: 'warning' };
    case 'odoo-linked':
      return { label: 'Official Odoo Customer', tone: 'success' };
    case 'archived':
      return { label: 'Archived', tone: 'neutral' };
    default:
      return { label: 'AMU Intake Draft', tone: 'neutral' };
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

  // Handoff confirmation modal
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
      setError(err instanceof Error ? err.message : 'Unable to load AMU customer intakes.');
    } finally {
      setLoading(false);
    }
  }, [branchFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedIntake = intakes.find((i) => i.id === selectedId) ?? null;

  const handleCheckDuplicates = async () => {
    if (!companyName.trim()) {
      setError('Enter a company name before checking for duplicates.');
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
      setError(err instanceof Error ? err.message : 'Duplicate check failed.');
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
      setError(err instanceof Error ? err.message : 'Failed to create AMU customer intake.');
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
      setError(err instanceof Error ? err.message : 'Failed to queue customer handoff.');
    } finally {
      setSubmittingHandoff(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 amu-section-band rounded-xl px-4 py-3">
        <div>
          <h3 className="text-sm font-semibold text-[#0f2544]">
            AMU Customer Intakes & Pre-Odoo Leads
          </h3>
          <p className="text-xs text-slate-500">
            Intakes are stored only in AMU with duplicate checking. They are <strong>not</strong> official Odoo 18 customers until explicitly handed off and created in Odoo.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setShowCreateForm((v) => !v);
            setDuplicates(null);
          }}
          className="inline-flex items-center gap-1.5 rounded-md bg-[#2563eb] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1d4ed8]"
        >
          {showCreateForm ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {showCreateForm ? 'Close Form' : 'New Customer Intake'}
        </button>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      {handoffMessage && (
        <div className="flex items-start justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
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
        <form onSubmit={handleCreate} className="space-y-4 amu-section-band rounded-xl p-4">
          <div className="flex items-center gap-2 border-b border-[#cad9ee] pb-2">
            <UserPlus className="h-4 w-4 text-[#2563eb]" />
            <h4 className="text-sm font-semibold text-[#0f2544]">New AMU Customer Intake</h4>
            <StatusBadge tone="neutral">Not an official Odoo customer</StatusBadge>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Company / Account Name *</label>
              <input
                type="text"
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                maxLength={200}
                placeholder="e.g. Abyssinia Logistics PLC"
                className="w-full rounded-md border border-[#b0c6e3] px-2.5 py-1.5 text-xs text-[#0f2544]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Segment</label>
              <select
                value={segment}
                onChange={(e) => setSegment(e.target.value as CustomerSegment)}
                className="w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs text-[#0f2544]"
              >
                {SEGMENTS.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Branch</label>
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs text-[#0f2544]"
              >
                {availableBranches.length > 0 ? (
                  availableBranches.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))
                ) : (
                  <option value={defaultBranchId || 'branch_addis_hq'}>
                    {defaultBranchId || 'branch_addis_hq'}
                  </option>
                )}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Contact Name</label>
              <input
                type="text"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                maxLength={140}
                className="w-full rounded-md border border-[#b0c6e3] px-2.5 py-1.5 text-xs text-[#0f2544]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Contact Email</label>
              <input
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                maxLength={160}
                className="w-full rounded-md border border-[#b0c6e3] px-2.5 py-1.5 text-xs text-[#0f2544]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Contact Phone</label>
              <input
                type="text"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                maxLength={60}
                className="w-full rounded-md border border-[#b0c6e3] px-2.5 py-1.5 text-xs text-[#0f2544]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">City</label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                maxLength={100}
                placeholder="Addis Ababa"
                className="w-full rounded-md border border-[#b0c6e3] px-2.5 py-1.5 text-xs text-[#0f2544]"
              />
            </div>
            <div className="md:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">Initial Customer Requirements</label>
              <textarea
                value={requirementsSummary}
                onChange={(e) => setRequirementsSummary(e.target.value)}
                rows={2}
                maxLength={2000}
                placeholder="Document hardware volumes, SLA expectations, power backup, compatibility constraints..."
                className="w-full rounded-md border border-[#b0c6e3] px-2.5 py-1.5 text-xs text-[#0f2544]"
              />
            </div>
          </div>

          {duplicates !== null && (
            <div
              className={`rounded-md border px-3 py-2.5 text-xs ${
                duplicates.length > 0
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-900'
              }`}
            >
              {duplicates.length === 0 ? (
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  No potential duplicate customers or AMU intakes detected.
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold">
                    <ShieldAlert className="h-4 w-4 text-amber-600" />
                    {duplicates.length} possible match(es) found — verify before creating a duplicate account:
                  </div>
                  <ul className="space-y-1 pl-6 list-disc">
                    {duplicates.map((m) => (
                      <li key={`${m.source}-${m.id}`}>
                        <span className="font-medium">{m.name}</span> ({m.source === 'amu-intake' ? 'AMU Intake' : 'Workspace Customer'} · {m.branchId}) — {m.matchReason} [{m.confidence}]
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => void handleCheckDuplicates()}
              disabled={checkingDupes}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-blue-50 disabled:opacity-50"
            >
              <Search className="h-3.5 w-3.5" />
              {checkingDupes ? 'Checking...' : ACTIONS.checkForExistingCustomer}
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-blue-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                title={ACTION_HINTS.saveCustomerLead}
                className="rounded-md bg-[#2563eb] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1d4ed8] disabled:opacity-50"
              >
                {saving ? 'Saving...' : ACTIONS.saveCustomerLead}
              </button>
            </div>
          </div>
          <p className="text-[11px] text-slate-500">
            {ACTION_HINTS.saveCustomerLead} Steps: {WORKFLOW_STEPS.newCustomer.join(' → ')}.
          </p>
        </form>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="amu-section-band rounded-xl lg:col-span-4">
          <div className="border-b border-[#bfd1ea] px-3 py-2.5 text-xs font-semibold text-slate-700">
            Saved AMU Intakes ({intakes.length})
          </div>
          {loading ? (
            <p className="p-4 text-xs text-slate-500">Loading intakes...</p>
          ) : intakes.length === 0 ? (
            <p className="p-4 text-xs text-slate-500">
              No AMU intakes yet. Create a New Customer Intake to capture prospects, run duplicate checks, and prepare advisory quotations before Odoo 18 creation.
            </p>
          ) : (
            <div className="divide-y divide-[#cad9ee]">
              {intakes.map((intake) => {
                const meta = intakeStatusMeta(intake.status);
                const active = intake.id === selectedId;
                return (
                  <button
                    key={intake.id}
                    type="button"
                    onClick={() => setSelectedId(intake.id)}
                    className={`w-full px-3 py-3 text-left transition-colors ${
                      active ? 'bg-[#dce8f8]' : 'hover:bg-blue-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-[#0f2544]">{intake.companyName}</span>
                      <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {intake.segment} · {intake.branchId}
                      {intake.duplicateCheckSummary && intake.duplicateCheckSummary.matchCount > 0
                        ? ` · ${intake.duplicateCheckSummary.matchCount} dupe match(es)`
                        : ''}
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
              <div className="amu-section-band rounded-xl p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-base font-semibold text-[#0f2544]">
                        {selectedIntake.companyName}
                      </h4>
                      <StatusBadge tone={intakeStatusMeta(selectedIntake.status).tone}>
                        {intakeStatusMeta(selectedIntake.status).label}
                      </StatusBadge>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {selectedIntake.segment} · Branch: {selectedIntake.branchId}
                      {selectedIntake.city ? ` · ${selectedIntake.city}` : ''} · Official Odoo ID:{' '}
                      <span className="font-medium text-slate-700">
                        {selectedIntake.officialOdooCustomerId || 'Not yet created in Odoo 18'}
                      </span>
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
                            setError(err instanceof Error ? err.message : 'Failed to update intake status.');
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-blue-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        {ACTIONS.markAsQualifiedLead}
                      </button>
                    )}
                    {onPrepareQuotationForIntake && (
                      <button
                        type="button"
                        onClick={() => onPrepareQuotationForIntake(selectedIntake.id)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#2563eb] bg-[#f4f8fd] px-2.5 py-1.5 text-xs font-medium text-[#2563eb] hover:bg-blue-50"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        {ACTIONS.prepareQuotationDraft}
                      </button>
                    )}
                    {selectedIntake.status !== 'odoo-linked' &&
                      selectedIntake.status !== 'handoff-queued' && (
                        <button
                          type="button"
                          title={ACTION_HINTS.createCustomerInOdoo}
                          onClick={() => {
                            setHandoffTarget(selectedIntake);
                            setHandoffAck(false);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-md bg-[#2563eb] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#1d4ed8]"
                        >
                          {ACTIONS.createCustomerInOdoo}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      )}
                  </div>
                </div>

                {selectedIntake.requirementsSummary && (
                  <div className="mt-3 rounded-lg border border-[#bfd1ea] bg-[#e6eef8] px-3 py-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Captured Requirements
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-800">
                      {selectedIntake.requirementsSummary}
                    </p>
                  </div>
                )}

                {selectedIntake.handoffStatusMessage && (
                  <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    {selectedIntake.handoffStatusMessage}
                  </div>
                )}
              </div>

              <CustomerInteractionsPanel
                intakeId={selectedIntake.id}
                entityName={selectedIntake.companyName}
                entityLabel="AMU Customer Intake"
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
            <div className="rounded-lg border border-dashed border-[#b0c6e3] bg-[#f4f8fd] p-8 text-center text-xs text-slate-500">
              Select an AMU customer intake or create a new one to record conversations, requirements, and prepare advisory quotations.
            </div>
          )}
        </div>
      </div>

      {handoffTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md amu-section-band rounded-xl p-5 shadow-lg">
            <h4 className="text-sm font-semibold text-[#0f2544]">
              Confirm Odoo 18 Customer Handoff
            </h4>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              You are requesting official customer creation in <strong>Odoo 18</strong> for{' '}
              <strong>{handoffTarget.companyName}</strong> ({handoffTarget.branchId}).
            </p>
            <p className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              AMU never writes to Odoo 18 silently. If Odoo 18 is currently unreachable from this runtime, this record will be marked <strong>Handoff Queued (Odoo Pending)</strong> with no fabricated Odoo ID.
            </p>
            <label className="mt-3 flex items-start gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={handoffAck}
                onChange={(e) => setHandoffAck(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                I confirm I reviewed duplicate checks and authorize queuing this customer intake for official Odoo 18 creation.
              </span>
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setHandoffTarget(null);
                  setHandoffAck(false);
                }}
                className="rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-blue-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!handoffAck || submittingHandoff}
                onClick={() => void handleConfirmHandoff()}
                className="rounded-md bg-[#2563eb] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1d4ed8] disabled:opacity-50"
              >
                {submittingHandoff ? 'Sending...' : ACTIONS.confirmAndSendToOdoo}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
