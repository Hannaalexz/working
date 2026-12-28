import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import { PaginationControls } from './ui/WorkspacePrimitives.tsx';
import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  FileText,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import { ACTION_HINTS, ACTIONS, TERMS } from '../lib/terminology.ts';
import type {
  ComplianceStatus,
  ExtractedRequirementItem,
  KnowledgeDoc,
  SolutionComplianceAssessment,
} from '../types/enterprise.ts';
import type { SolutionRequirementEntry } from '../engines/productIntelligence.ts';
import {
  ProvenanceLabel,
  toPlainComplianceLabel,
} from './ui/ProvenanceLabel.tsx';
import { StatusBadge } from './ui/WorkspacePrimitives.tsx';

interface Props {
  solutionId: string;
  solutionTitle: string;
  customerName: string;
  linkedCustomerId?: string;
  linkedIntakeId?: string;
  branchId?: string;
  items: Array<{ productId: string; quantity: number }>;
  knowledgeDocs: KnowledgeDoc[];
  requireBackupPower: boolean;
  requireRackEnclosure: boolean;
  requirementsNotes: string;
  initialRequirements?: SolutionRequirementEntry[];
  canReviewSignOff: boolean;
  isOutdated?: boolean;
  onAssessmentUpdated?: (assessment: SolutionComplianceAssessment | null) => void;
  onRequirementsChange?: (next: SolutionRequirementEntry[]) => void;
  onOpenDocument?: (doc: KnowledgeDoc, page?: number) => void;
}

function complianceTone(status: ComplianceStatus): 'success' | 'warning' | 'danger' | 'info' {
  if (status === 'Compliant') return 'success';
  if (status === 'Non-compliant') return 'danger';
  if (status === 'Partially compliant' || status === 'Requires clarification') {
    return 'warning';
  }
  return 'info';
}

function compatibilityStatusLabel(status: ComplianceStatus): string {
  if (status === 'Compliant') return 'Compatible';
  if (status === 'Non-compliant') return 'Incompatible';
  return 'Needs check';
}

function mapEntryToReq(entry: SolutionRequirementEntry) {
  return {
    id: entry.id,
    requirementCode: entry.requirementCode,
    title: entry.title,
    specification: entry.specification,
    category: entry.category,
    mandatory: entry.mandatory,
    source: entry.source,
    reviewStatus: entry.reviewStatus,
    sourceDocumentId: entry.sourceDocumentId,
    sourceDocumentTitle: entry.sourceDocumentTitle,
    sourcePage: entry.sourcePage,
  };
}

export const MultiProductCompliancePanel: React.FC<Props> = ({
  solutionId,
  solutionTitle,
  customerName,
  linkedCustomerId,
  linkedIntakeId,
  branchId,
  items,
  knowledgeDocs,
  requireBackupPower,
  requireRackEnclosure,
  requirementsNotes,
  initialRequirements,
  canReviewSignOff,
  isOutdated = false,
  onAssessmentUpdated,
  onRequirementsChange,
  onOpenDocument,
}) => {
  const [requirements, setRequirements] = useState<
    Array<{
      id: string;
      requirementCode: string;
      title: string;
      specification: string;
      category: ExtractedRequirementItem['category'];
      mandatory: boolean;
      source?: 'user-input' | 'extracted-document' | 'ai-suggestion';
      reviewStatus?: 'needs-review' | 'confirmed' | 'rejected';
      sourceDocumentId?: string;
      sourceDocumentTitle?: string;
      sourcePage?: number;
    }>
  >(() =>
    (initialRequirements ?? [])
      .filter((r) => r.reviewStatus !== 'rejected')
      .map(mapEntryToReq),
  );
  const [selectedRfpDocId, setSelectedRfpDocId] = useState('');
  const [customReqInput, setCustomReqInput] = useState('');
  const [customReqMandatory, setCustomReqMandatory] = useState(true);
  const [assessment, setAssessment] = useState<SolutionComplianceAssessment | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [reviewerNotes, setReviewerNotes] = useState('');
  const [confirmedFindingIds, setConfirmedFindingIds] = useState<Record<string, boolean>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Sync non-rejected requirements defined in Step 2 of the Solution Workspace
  useEffect(() => {
    if (!initialRequirements || initialRequirements.length === 0) return;
    setRequirements((prev) => {
      if (prev.length === 0) {
        return initialRequirements.filter((r) => r.reviewStatus !== 'rejected').map(mapEntryToReq);
      }
      const byId = new Map(prev.map((r) => [r.id, r]));
      for (const entry of initialRequirements) {
        if (entry.reviewStatus === 'rejected') {
          byId.delete(entry.id);
        } else {
          byId.set(entry.id, mapEntryToReq(entry));
        }
      }
      return Array.from(byId.values());
    });
  }, [initialRequirements]);

  const rfpDocs = useMemo(
    () =>
      knowledgeDocs.filter(
        (d) =>
          d.resourceGroup === 'customer-requirements' ||
          ['Customer RFP', 'Customer RFQ', 'Customer Requirements', 'Clarification Document'].includes(d.category),
      ),
    [knowledgeDocs],
  );

  const itemsSignature = useMemo(
    () => items.map((i) => `${i.productId}:${i.quantity}`).sort().join('|'),
    [items],
  );

  useEffect(() => {
    setNotice('');
  }, [itemsSignature]);

  function loadRequirementsFromRfpDoc(docId: string) {
    setSelectedRfpDocId(docId);
    const doc = rfpDocs.find((d) => d.id === docId);
    if (!doc) return;
    const approvedOrPending = (doc.extractedRequirements ?? []).filter(
      (r) => r.reviewStatus !== 'rejected',
    );
    if (approvedOrPending.length === 0) {
      setNotice(
        `"${doc.title}" has no extracted requirements yet. Add requirements manually below or in Step 2 (Customer requirements).`,
      );
      return;
    }
    setRequirements(
      approvedOrPending.map((r) => ({
        id: r.id,
        requirementCode: r.requirementCode,
        title: r.title,
        specification: r.specification,
        category: r.category,
        mandatory: r.mandatory,
        source: 'extracted-document' as const,
        reviewStatus: r.reviewStatus === 'approved' ? 'confirmed' as const : 'needs-review' as const,
        sourceDocumentId: r.sourceDocumentId,
        sourceDocumentTitle: r.sourceDocumentTitle,
        sourcePage: r.sourcePage,
      })),
    );
    setNotice(
      `Loaded ${approvedOrPending.length} requirement(s) from "${doc.title}". Unconfirmed items stay marked Needs review.`,
    );
  }

  function addCustomRequirement() {
    const clean = customReqInput.trim();
    if (!clean) return;
    const seq = requirements.length + 1;
    setRequirements((prev) => [
      ...prev,
      {
        id: `custom_${Date.now().toString(36)}_${seq}`,
        requirementCode: `REQ-${String(seq).padStart(2, '0')}`,
        title: clean.slice(0, 56),
        specification: clean,
        category: /warranty/i.test(clean)
          ? 'warranty'
          : /dual|monitor|display/i.test(clean)
            ? 'display'
            : /ups|power|watt/i.test(clean)
              ? 'power'
              : /windows|linux|macos|driver|os\b/i.test(clean)
                ? 'software'
                : 'general',
        mandatory: customReqMandatory,
        source: 'user-input',
        reviewStatus: 'confirmed',
      },
    ]);
    setCustomReqInput('');
  }

  async function handleEvaluateCompliance() {
    setEvaluating(true);
    setError('');
    setNotice('');
    try {
      const payload = await apiRequestJson<{ assessment: SolutionComplianceAssessment }>(
        '/api/solutions/evaluate-compliance',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            solutionId,
            solutionTitle,
            customerName,
            linkedCustomerId,
            linkedIntakeId,
            branchId: branchId && branchId !== 'ALL' && branchId !== 'all' ? branchId : undefined,
            items,
            requirements: requirements.map(({ source: _source, reviewStatus: _rev, ...rest }) => rest),
            solutionRequirements: {
              requireBackupPower,
              requireRackEnclosure,
              notes: requirementsNotes,
            },
          }),
        },
      );
      setAssessment(payload.assessment);
      setConfirmedFindingIds({});
      onAssessmentUpdated?.(payload.assessment);
      setNotice(
        'Comparison complete. Findings without supporting source evidence remain marked Needs verification.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run compliance check. Please try again.');
    } finally {
      setEvaluating(false);
    }
  }

  async function handleSaveAssessment() {
    if (!assessment) return;
    setSaving(true);
    setError('');
    try {
      const payload = await apiRequestJson<{ assessment: SolutionComplianceAssessment }>(
        '/api/solutions/compliance-assessments',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ assessment }),
        },
      );
      setAssessment(payload.assessment);
      onAssessmentUpdated?.(payload.assessment);
      setNotice('Compliance review saved. Waiting for human confirmation.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save compliance review.');
    } finally {
      setSaving(false);
    }
  }

  async function handleReviewerSignOff(status: 'approved' | 'changes-requested' | 'rejected') {
    if (!assessment) return;
    setReviewing(true);
    setError('');
    try {
      const payload = await apiRequestJson<{ assessment: SolutionComplianceAssessment }>(
        `/api/solutions/compliance-assessments/${encodeURIComponent(assessment.id)}/review`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reviewStatus: status, reviewerNotes }),
        },
      );
      setAssessment(payload.assessment);
      onAssessmentUpdated?.(payload.assessment);
      setNotice(
        status === 'approved'
          ? 'Review confirmed and signed off.'
          : status === 'changes-requested'
            ? 'Changes requested — update the solution and re-check.'
            : 'Solution rejected during technical review.',
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Save the compliance results first before confirming your review.',
      );
    } finally {
      setReviewing(false);
    }
  }

  const pendingConfirmCount = assessment
    ? assessment.matrixRows.filter((row) => !confirmedFindingIds[row.id]).length
    : 0;
  const unconfirmedReqCount = requirements.filter((r) => r.reviewStatus === 'needs-review').length;

  const commitRequirements = (
    updater: (prev: typeof requirements) => typeof requirements,
  ) => {
    setRequirements((prev) => {
      const next = updater(prev);
      if (onRequirementsChange) {
        onRequirementsChange(
          next.map((r) => ({
            id: r.id,
            requirementCode: r.requirementCode,
            title: r.title,
            specification: r.specification,
            category: r.category,
            mandatory: r.mandatory,
            source: r.source ?? 'user-input',
            reviewStatus: r.reviewStatus ?? 'confirmed',
            sourceDocumentId: r.sourceDocumentId,
            sourceDocumentTitle: r.sourceDocumentTitle,
            sourcePage: r.sourcePage,
          })),
        );
      }
      return next;
    });
  };

  const compatRows = (assessment?.matrixRows ?? []).filter(
    (row) => row.requirementCode === 'COMPAT',
  );
  const requirementRows = (assessment?.matrixRows ?? []).filter(
    (row) => row.requirementCode !== 'COMPAT',
  );
  const resultsPage = usePaginatedItems(requirementRows, 6);

  return (
    <section className="space-y-3" aria-label={TERMS.solutionComplianceCheck}>
      <div className="flex flex-col gap-3 border-b border-line pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <h3 className="flex items-center gap-2 text-base font-bold text-ink">
            <ClipboardCheck className="h-4 w-4 text-brand" />
            Check requirements &amp; product compatibility
          </h3>
          <p className="max-w-2xl text-xs leading-relaxed text-slate-600">
            Checks customer requirements and confirms whether selected product models work together.
          </p>
        </div>
        <button
          type="button"
          disabled={evaluating || items.length === 0}
          onClick={() => void handleEvaluateCompliance()}
          title={ACTION_HINTS.checkSolutionCompliance}
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-dark disabled:opacity-50 whitespace-nowrap"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${evaluating ? 'animate-spin' : ''}`} />
          {evaluating ? 'Checking…' : ACTIONS.checkSolutionCompliance}
        </button>
      </div>

      {isOutdated && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-xs text-warning"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <div>
            <strong>Solution changed since the last check.</strong> Re-run{' '}
            <strong>{ACTIONS.checkSolutionCompliance}</strong> before approving this review.
          </div>
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-lg border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-lg border border-success/25 bg-success-soft px-3.5 py-2.5 text-xs text-success-dark">
          {notice}
        </div>
      )}

      {/* Requirement controls */}
      <details
        open={unconfirmedReqCount > 0}
        className="rounded-lg border border-line p-3 space-y-3"
      >
        <summary className="cursor-pointer flex flex-wrap items-center gap-2 text-xs font-semibold text-brand">
          <span>
            {requirements.length ? `Requirements (${requirements.length})` : 'Add requirements'}
          </span>
          {unconfirmedReqCount > 0 && (
            <span className="text-[11px] font-medium text-warning">
              · {unconfirmedReqCount} pending
            </span>
          )}
        </summary>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="compliance-rfp-select" className="block text-xs font-semibold text-ink">
              Import from uploaded document
            </label>
            <select
              id="compliance-rfp-select"
              value={selectedRfpDocId}
              onChange={(e) => loadRequirementsFromRfpDoc(e.target.value)}
              className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
            >
              <option value="">Choose an uploaded RFP or requirements document…</option>
              {rfpDocs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title} ({d.extractedRequirements?.length ?? 0} requirements)
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="compliance-custom-req" className="block text-xs font-semibold text-ink">
              Add a requirement manually
            </label>
            <div className="flex gap-2">
              <input
                id="compliance-custom-req"
                type="text"
                value={customReqInput}
                onChange={(e) => setCustomReqInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustomRequirement();
                  }
                }}
                placeholder="e.g. Dual monitors with USB-C dock, 2-year warranty"
                className="flex-1 rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
              />
              <label className="inline-flex shrink-0 items-center gap-1.5 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={customReqMandatory}
                  onChange={(e) => setCustomReqMandatory(e.target.checked)}
                  className="rounded border-edge"
                />
                Required
              </label>
              <button
                type="button"
                onClick={addCustomRequirement}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-semibold text-brand hover:bg-mist"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>
          </div>
        </div>

        {requirements.length > 0 ? (
          <div className="space-y-2">
            {unconfirmedReqCount > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/25 bg-warning-soft/60 px-3 py-2 text-xs">
                <span className="text-warning font-medium">
                  Extracted from your document — confirm the items that apply or remove any that don&rsquo;t.
                </span>
                <button
                  type="button"
                  onClick={() =>
                    commitRequirements((prev) =>
                      prev.map((r) => ({ ...r, reviewStatus: 'confirmed' })),
                    )
                  }
                  className="inline-flex shrink-0 items-center gap-1 rounded-md bg-success px-3 py-1 text-[11px] font-semibold text-white hover:bg-success-dark"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Confirm all ({unconfirmedReqCount})
                </button>
              </div>
            )}
            <div className="divide-y divide-line border-y border-line">
              {requirements.map((req) => (
                <div key={req.id} className="flex items-start justify-between gap-3 py-2.5 text-xs">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="font-mono text-[11px] font-semibold text-brand shrink-0">
                        {req.requirementCode}
                      </span>
                      <span className="font-medium text-ink">{req.specification}</span>
                      {req.mandatory && (
                        <span className="text-[11px] font-medium text-danger">Required</span>
                      )}
                      {req.source !== 'extracted-document' && (
                        <span className="text-[11px] text-muted">
                          ({req.source === 'ai-suggestion' ? 'Suggested' : 'Manual'})
                        </span>
                      )}
                      {req.sourcePage ? (
                        <span className="text-[11px] text-muted">p.{req.sourcePage}</span>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {req.reviewStatus === 'needs-review' ? (
                      <button
                        type="button"
                        onClick={() =>
                          commitRequirements((prev) =>
                            prev.map((r) =>
                              r.id === req.id ? { ...r, reviewStatus: 'confirmed' } : r,
                            ),
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-success/30 bg-success-soft px-2.5 py-1 text-[11px] font-semibold text-success-dark hover:opacity-90"
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        Confirm
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium text-success-dark">
                        <CheckCircle2 className="h-3 w-3" />
                        Confirmed
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        commitRequirements((prev) => prev.filter((r) => r.id !== req.id))
                      }
                      aria-label={`Remove ${req.requirementCode}`}
                      title={`Remove ${req.requirementCode}`}
                      className="shrink-0 rounded p-1.5 text-slate-400 hover:bg-danger-soft hover:text-danger"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </details>
      {!requirements.length && items.length > 0 && <p className="text-xs text-muted">Without requirements, only product compatibility is checked.</p>}

      {items.length === 0 && (
        <p className="text-xs text-warning">
          Add a product before running the check.
        </p>
      )}

      {/* Results Table */}
      {assessment && (
        <div className="space-y-4 pt-2">
          <div className="flex flex-col gap-3 rounded-lg bg-canvas px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge tone={complianceTone(assessment.overallStatus)}>
                  {toPlainComplianceLabel(assessment.overallStatus)}
                </StatusBadge>
                <ProvenanceLabel
                  kind={assessment.reviewStatus === 'approved' && !isOutdated ? 'verified' : 'needs-review'}
                  detail={
                    assessment.reviewStatus === 'approved' && !isOutdated
                      ? 'Human review approved'
                      : `Review status: ${assessment.reviewStatus.replace(/-/g, ' ')}`
                  }
                />
                {pendingConfirmCount > 0 && (
                  <span className="text-[11px] text-slate-500">
                    · {pendingConfirmCount} finding(s) not yet checked by you
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-700">{assessment.summary}</p>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveAssessment()}
              className="shrink-0 rounded-lg border border-brand bg-surface px-3.5 py-2 text-xs font-semibold text-brand hover:bg-mist disabled:opacity-50 whitespace-nowrap"
            >
              {saving ? 'Saving…' : ACTIONS.saveComplianceResults}
            </button>
          </div>

          {/* Cross-product compatibility section */}
          {compatRows.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h4 className="text-xs font-bold text-ink">
                    Cross-product compatibility ({compatRows.length})
                  </h4>
                  {assessment.compatibilitySummary && (
                    <p className="text-[11px] text-muted">{assessment.compatibilitySummary}</p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
                  <StatusBadge tone="success">
                    {compatRows.filter((r) => r.overallStatus === 'Compliant').length} compatible
                  </StatusBadge>
                  {compatRows.some((r) => r.overallStatus === 'Non-compliant') && (
                    <StatusBadge tone="danger">
                      {compatRows.filter((r) => r.overallStatus === 'Non-compliant').length} incompatible
                    </StatusBadge>
                  )}
                  {compatRows.some(
                    (r) => r.overallStatus !== 'Compliant' && r.overallStatus !== 'Non-compliant',
                  ) && (
                    <StatusBadge tone="warning">
                      {
                        compatRows.filter(
                          (r) =>
                            r.overallStatus !== 'Compliant' && r.overallStatus !== 'Non-compliant',
                        ).length
                      }{' '}
                      needs check
                    </StatusBadge>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-line">
                <table className="w-full solution-table min-w-[680px] text-left text-xs">
                  <thead>
                    <tr className="bg-mist text-ink">
                      <th className="px-3 py-2 font-semibold">Compatibility check</th>
                      <th className="px-3 py-2 font-semibold">Products checked</th>
                      <th className="px-3 py-2 font-semibold">Result</th>
                      <th className="px-3 py-2 font-semibold">Details</th>
                      <th className="px-3 py-2 font-semibold text-right">Confirmed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line bg-surface">
                    {compatRows.map((row) => {
                      const isConfirmed = Boolean(confirmedFindingIds[row.id]);
                      return (
                        <tr key={row.id} className="align-top hover:bg-wash">
                          <td className="max-w-[260px] px-3 py-2.5">
                            <div className="font-semibold text-ink">{row.requirementTitle}</div>
                            <span className="text-[10px] font-medium text-muted">
                              Model &amp; spec rule check
                            </span>
                          </td>
                          <td data-label="Products" className="px-3 py-2.5">
                            {row.matchedSkus.length > 0 ? (
                              <div className="flex flex-wrap gap-1 font-mono text-[11px] text-ink">
                                {row.matchedSkus.map((sku) => (
                                  <span
                                    key={sku}
                                    className="rounded bg-mist px-1.5 py-0.5 text-[10px] font-medium"
                                  >
                                    {sku}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="text-[11px] text-muted">—</span>
                            )}
                          </td>
                          <td data-label="Result" className="whitespace-nowrap px-3 py-2.5">
                            <StatusBadge tone={complianceTone(row.overallStatus)}>
                              {compatibilityStatusLabel(row.overallStatus)}
                            </StatusBadge>
                          </td>
                          <td data-label="Details" className="max-w-[300px] space-y-1 px-3 py-2.5 text-[11px] text-slate-700">
                            <p>{row.explanation}</p>
                            {row.overallStatus !== 'Compliant' && row.recommendedAction && (
                              <p
                                className={
                                  row.overallStatus === 'Non-compliant'
                                    ? 'font-medium text-danger'
                                    : 'text-warning'
                                }
                              >
                                {row.recommendedAction}
                              </p>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right">
                            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-ink">
                              <input
                                type="checkbox"
                                checked={isConfirmed}
                                onChange={(e) =>
                                  setConfirmedFindingIds((prev) => ({
                                    ...prev,
                                    [row.id]: e.target.checked,
                                  }))
                                }
                                className="rounded border-edge text-brand"
                              />
                              <span>{isConfirmed ? 'Confirmed' : 'Review'}</span>
                            </label>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {assessment.missingComponents && assessment.missingComponents.length > 0 && (
                <div className="rounded-lg border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-[11px] text-warning">
                  <div className="font-semibold">Missing or related items to confirm:</div>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    {assessment.missingComponents.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Customer requirement compliance section */}
          {requirementRows.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-ink">
                Requirement compliance ({requirementRows.length})
              </h4>
              <div className="overflow-x-auto border-y border-line">
                <table className="w-full solution-table min-w-[740px] text-left text-xs">
                  <thead>
                    <tr className="bg-mist text-ink">
                      <th className="px-3 py-2.5 font-semibold">Requirement</th>
                      <th className="px-3 py-2.5 font-semibold">Matched products</th>
                  <th className="px-3 py-2.5 font-semibold">Result</th>
                  <th className="px-3 py-2.5 font-semibold">Evidence &amp; notes</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Confirmed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line bg-surface">
                {resultsPage.pageItems.map((row) => {
                  const evDoc = row.evidenceDocTitle
                    ? knowledgeDocs.find(
                        (d) =>
                          (row.evidenceDocId && d.id === row.evidenceDocId) ||
                          d.title === row.evidenceDocTitle,
                      )
                    : undefined;
                  const srcDoc = row.sourceDocumentTitle
                    ? knowledgeDocs.find(
                        (d) =>
                          (row.sourceDocumentId && d.id === row.sourceDocumentId) ||
                          d.title === row.sourceDocumentTitle,
                      )
                    : undefined;
                  const isConfirmed = Boolean(confirmedFindingIds[row.id]);
                  const hasEvidence = Boolean(row.evidenceDocTitle);
                  return (
                    <tr key={row.id} className="align-top hover:bg-wash">
                      <td className="max-w-[260px] px-3 py-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11px] font-semibold text-brand">
                            {row.requirementCode}
                          </span>
                          <span className="font-semibold text-ink">{row.requirementTitle}</span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-600">{row.requirementText}</p>
                        {row.sourceDocumentTitle && (
                          <div className="mt-1 text-[11px]">
                            {srcDoc && onOpenDocument ? (
                              <button
                                type="button"
                                onClick={() => onOpenDocument(srcDoc, row.sourcePage)}
                                className="inline-flex items-center gap-1 font-medium text-brand-dark hover:underline"
                              >
                                <FileText className="h-3 w-3 shrink-0" />
                                {row.sourceDocumentTitle}
                                {row.sourcePage ? ` (p.${row.sourcePage})` : ''}
                              </button>
                            ) : (
                              <span className="text-slate-500">
                                From: {row.sourceDocumentTitle}
                                {row.sourcePage ? ` (p.${row.sourcePage})` : ''}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td data-label="Products" className="px-3 py-3">
                        {row.matchedSkus.length > 0 ? (
                          <div className="flex flex-col gap-0.5 font-mono text-[11px] text-ink">
                            {row.matchedSkus.map((sku) => (
                              <span key={sku}>{sku}</span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[11px] italic text-slate-400">None matched</span>
                        )}
                      </td>
                      <td data-label="Result" className="whitespace-nowrap px-3 py-3">
                        <div className="space-y-1">
                          <StatusBadge tone={complianceTone(row.overallStatus)}>
                            {toPlainComplianceLabel(row.overallStatus)}
                          </StatusBadge>
                          <div>
                            <ProvenanceLabel
                              kind={hasEvidence ? 'document' : 'needs-review'}
                              detail={hasEvidence ? 'Source cited' : 'No source cited'}
                            />
                          </div>
                        </div>
                      </td>
                      <td data-label="Evidence" className="max-w-[280px] px-3 py-3 text-[11px] text-slate-700 space-y-1">
                        <p>{row.explanation}</p>
                        {row.evidenceDocTitle && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {evDoc && onOpenDocument ? (
                              <button
                                type="button"
                                onClick={() => onOpenDocument(evDoc, row.evidencePage)}
                                className="font-semibold text-brand-dark hover:underline"
                              >
                                Open evidence: {row.evidenceDocTitle}
                                {row.evidencePage ? ` (p.${row.evidencePage})` : ''}
                              </button>
                            ) : (
                              <span className="font-medium text-brand-dark">
                                Evidence: {row.evidenceDocTitle}
                                {row.evidencePage ? ` (p.${row.evidencePage})` : ''}
                              </span>
                            )}
                            {evDoc && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                                {evDoc.documentScope === 'specific-product' || evDoc.documentScope === 'multiple-products'
                                  ? 'Product-specific'
                                  : evDoc.documentScope === 'product-category'
                                    ? 'Category ref'
                                    : evDoc.documentScope === 'supplier-portfolio'
                                      ? 'Supplier ref'
                                      : 'General ref'}
                              </span>
                            )}
                          </div>
                        )}
                        {row.gapOrLimitation && (
                          <p className="text-warning">
                            <strong>Missing / gap:</strong> {row.gapOrLimitation}
                          </p>
                        )}
                        {row.recommendedAction && (
                          <p className="text-slate-600">
                            <strong>Suggested step:</strong> {row.recommendedAction}
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right">
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-ink">
                          <input
                            type="checkbox"
                            checked={isConfirmed}
                            onChange={(e) =>
                              setConfirmedFindingIds((prev) => ({
                                ...prev,
                                [row.id]: e.target.checked,
                              }))
                            }
                            className="rounded border-edge text-brand"
                          />
                          <span>{isConfirmed ? 'Confirmed' : 'Review'}</span>
                        </label>
                      </td>
                    </tr>
                  );
                })}
                  </tbody>
                </table>
              </div>
              {resultsPage.pageCount > 1 && <PaginationControls {...resultsPage} onPageChange={resultsPage.setPage} label="results" />}
            </div>
          )}

          {/* Human Reviewer Sign-Off */}
          {canReviewSignOff && (
            <div className="space-y-3 border-t border-line pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h4 className="flex items-center gap-1.5 text-xs font-bold text-ink">
                    <CheckCircle2 className="h-4 w-4 text-success-dark" />
                    Reviewer confirmation
                  </h4>
                  <p className="text-[11px] text-slate-600">
                    Confirm only after reviewing the evidence.
                    {assessment.reviewedByName ? ` Last reviewed by ${assessment.reviewedByName}.` : ''}
                  </p>
                </div>
                <ProvenanceLabel kind="user-input" detail="Human sign-off required" />
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  type="text"
                  value={reviewerNotes}
                  onChange={(e) => setReviewerNotes(e.target.value)}
                  placeholder="Optional review note (e.g. confirmed rack depth with customer)"
                  className="flex-1 rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                />
                <div className="flex flex-wrap gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={reviewing || isOutdated}
                    title={
                      isOutdated
                        ? 'Re-run compliance check before approving changes.'
                        : ACTION_HINTS.approveTechnicalReview
                    }
                    onClick={() => void handleReviewerSignOff('approved')}
                    className="rounded-lg bg-success px-3.5 py-2 text-xs font-semibold text-white hover:bg-success-dark disabled:opacity-50 whitespace-nowrap"
                  >
                    {ACTIONS.approveTechnicalReview}
                  </button>
                  <button
                    type="button"
                    disabled={reviewing}
                    onClick={() => void handleReviewerSignOff('changes-requested')}
                    className="rounded-lg border border-warning/25 bg-surface px-3 py-2 text-xs font-semibold text-warning hover:bg-warning-soft disabled:opacity-50 whitespace-nowrap"
                  >
                    {ACTIONS.requestChanges}
                  </button>
                  <button
                    type="button"
                    disabled={reviewing}
                    onClick={() => void handleReviewerSignOff('rejected')}
                    className="rounded-lg border border-danger/25 bg-surface px-3 py-2 text-xs font-semibold text-danger hover:bg-danger-soft disabled:opacity-50 whitespace-nowrap"
                  >
                    {ACTIONS.rejectSolution}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
