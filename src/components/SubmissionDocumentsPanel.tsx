import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Check,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileCode2,
  FileText,
  Loader2,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import {
  exportSubmissionDocMarkdown,
  exportSubmissionDocPdf,
  exportSubmissionManifestMarkdown,
  exportSubmissionPackageZip,
} from '../lib/submissionExport.ts';
import {
  SUBMISSION_DOCUMENT_META,
  SUBMISSION_REVIEW_STAGES,
  countDocumentWords,
  createEmptySubmissionReviews,
  estimateDocumentPages,
  extractDocumentSections,
  getSubmissionDocOverallStatus,
  getSubmissionPackageSummary,
  isSubmissionDocFullyApproved,
  safeFilenameSlug,
  type SubmissionDocument,
  type SubmissionDocumentComment,
  type SubmissionDocumentType,
  type SubmissionPackageMeta,
  type SubmissionReviewStage,
} from '../lib/submissionPackage.ts';
import type { SolutionDraft, SolutionValidationResult } from '../engines/productIntelligence.ts';
import type { FilteredProduct, KnowledgeDoc, RolePermissions } from '../types/enterprise.ts';
import { DetailModal, StatusBadge, type BadgeTone } from './ui/WorkspacePrimitives.tsx';

export interface SubmissionDocumentsPanelProps {
  mode: 'generate' | 'review' | 'download';
  draft: SolutionDraft;
  setDraft: React.Dispatch<React.SetStateAction<SolutionDraft>>;
  products: FilteredProduct[];
  supportingDocs: Array<{ doc: KnowledgeDoc; matchReason: string }>;
  solutionValidation: SolutionValidationResult;
  complianceStatus: string;
  compatibilityStatus: string;
  branchId: string;
  currentUserLabel: string;
  isSynthetic: boolean;
  perms: RolePermissions;
  onGoToStep: (step: 'compliance' | 'documents' | 'submission-review' | 'download') => void;
  onSaveDraft?: () => void;
  savingSolution?: boolean;
  onApproveSolution?: () => void;
  onSaveBackToTender?: () => void;
  savingToTender?: boolean;
}

function overallStatusMeta(
  status: 'approved' | 'changes-requested' | 'in-review' | 'draft',
): { label: string; tone: BadgeTone } {
  switch (status) {
    case 'approved':
      return { label: 'Approved', tone: 'success' };
    case 'changes-requested':
      return { label: 'Changes requested', tone: 'danger' };
    case 'in-review':
      return { label: 'In review', tone: 'info' };
    default:
      return { label: 'Draft', tone: 'warning' };
  }
}

function stageBadgeTone(status: 'pending' | 'approved' | 'changes-requested'): BadgeTone {
  if (status === 'approved') return 'success';
  if (status === 'changes-requested') return 'danger';
  return 'neutral';
}

function renderInlineMarkdown(text: string, keyPrefix: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return (
        <strong key={`${keyPrefix}-b-${i}`} className="font-semibold text-ink">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return (
        <code
          key={`${keyPrefix}-c-${i}`}
          className="rounded bg-mist px-1.5 py-0.5 font-mono text-[11px] text-brand-dark"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={`${keyPrefix}-t-${i}`}>{tok}</React.Fragment>;
  });
}

function SafeMarkdownView({ content }: { content: string }) {
  const lines = content.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  const seenSectionIds = new Set<string>();
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(
        <pre
          key={`code-${i}`}
          className="overflow-x-auto rounded-lg border border-line bg-wash p-3 font-mono text-[11px] leading-relaxed text-copy"
        >
          {codeLines.join('\n')}
        </pre>,
      );
      continue;
    }

    // Table block
    if (trimmed.startsWith('|')) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tableLines.push(lines[i].trim());
        i += 1;
      }
      const rows = tableLines
        .filter((row) => !( /^\|[\s:-]+\|/.test(row) && !/[a-zA-Z0-9]/.test(row) ))
        .map((row) =>
          row
            .split('|')
            .slice(1, -1)
            .map((cell) => cell.trim()),
        );
      if (rows.length > 0) {
        const [header, ...body] = rows;
        blocks.push(
          <div key={`tbl-${i}`} className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full min-w-[480px] border-collapse text-left text-xs">
              <thead className="bg-wash text-ink">
                <tr>
                  {header.map((cell, cIdx) => (
                    <th key={cIdx} className="border-b border-line px-3 py-2 font-semibold">
                      {renderInlineMarkdown(cell, `th-${i}-${cIdx}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line bg-surface text-copy">
                {body.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="px-3 py-2 align-top">
                        {renderInlineMarkdown(cell, `td-${i}-${rIdx}-${cIdx}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
      }
      continue;
    }

    // Headings
    if (trimmed.startsWith('# ')) {
      blocks.push(
        <h2 key={`h1-${i}`} className="border-b border-line pb-1.5 text-base font-bold text-ink">
          {renderInlineMarkdown(trimmed.slice(2), `h1-${i}`)}
        </h2>,
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      const headingText = trimmed.slice(3).replace(/\*\*/g, '').trim();
      const base = safeFilenameSlug(headingText, 'section').toLowerCase();
      let secId = `doc-sec-${base}`;
      let n = 2;
      while (seenSectionIds.has(secId)) {
        secId = `doc-sec-${base}-${n}`;
        n += 1;
      }
      seenSectionIds.add(secId);
      blocks.push(
        <h3 id={secId} key={`h2-${i}`} className="scroll-mt-4 pt-2 text-sm font-bold text-brand-dark">
          {renderInlineMarkdown(trimmed.slice(3), `h2-${i}`)}
        </h3>,
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('### ')) {
      blocks.push(
        <h4 key={`h3-${i}`} className="pt-1 text-xs font-bold text-ink">
          {renderInlineMarkdown(trimmed.slice(4), `h3-${i}`)}
        </h4>,
      );
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^---+$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="border-line" />);
      i += 1;
      continue;
    }

    // Unordered list
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="list-disc space-y-1 pl-5 text-xs leading-relaxed text-copy">
          {items.map((item, idx) => (
            <li key={idx}>{renderInlineMarkdown(item, `ul-${i}-${idx}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="list-decimal space-y-1 pl-5 text-xs leading-relaxed text-copy">
          {items.map((item, idx) => (
            <li key={idx}>{renderInlineMarkdown(item, `ol-${i}-${idx}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph
    blocks.push(
      <p key={`p-${i}`} className="text-xs leading-relaxed text-copy">
        {renderInlineMarkdown(trimmed, `p-${i}`)}
      </p>,
    );
    i += 1;
  }

  return <div className="space-y-3">{blocks}</div>;
}

export const SubmissionDocumentsPanel: React.FC<SubmissionDocumentsPanelProps> = ({
  mode,
  draft,
  setDraft,
  products,
  supportingDocs,
  solutionValidation,
  complianceStatus,
  compatibilityStatus,
  branchId,
  currentUserLabel,
  isSynthetic,
  perms,
  onGoToStep,
  onSaveDraft,
  savingSolution = false,
  onApproveSolution,
  onSaveBackToTender,
  savingToTender = false,
}) => {
  const docs = draft.submissionDocuments ?? [];
  const docByType = useMemo(() => new Map(docs.map((d) => [d.type, d])), [docs]);
  const summary = useMemo(() => getSubmissionPackageSummary(docs), [docs]);

  const [generatingAll, setGeneratingAll] = useState(false);
  const [generatingType, setGeneratingType] = useState<SubmissionDocumentType | null>(null);
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [previewDocType, setPreviewDocType] = useState<SubmissionDocumentType | null>(null);

  // Review / edit state
  const [selectedDocType, setSelectedDocType] = useState<SubmissionDocumentType>(
    docs[0]?.type ?? SUBMISSION_DOCUMENT_META[0].type,
  );
  const [viewMode, setViewMode] = useState<'edit' | 'preview'>('preview');
  const [editorText, setEditorText] = useState('');
  const [stageComments, setStageComments] = useState<Record<SubmissionReviewStage, string>>({
    technical: '',
    commercial: '',
    management: '',
  });
  const [commentInput, setCommentInput] = useState('');
  const [commentStage, setCommentStage] = useState<SubmissionReviewStage>('technical');

  // Download state
  const [approvedOnlyExport, setApprovedOnlyExport] = useState(true);
  const [exportingKey, setExportingKey] = useState<string | null>(null);

  const selectedDoc = docByType.get(selectedDocType) ?? docs[0] ?? null;

  useEffect(() => {
    if (selectedDoc) {
      setEditorText(selectedDoc.content);
      if (selectedDoc.type !== selectedDocType) {
        setSelectedDocType(selectedDoc.type);
      }
    } else {
      setEditorText('');
    }
  }, [selectedDoc?.id, selectedDoc?.version, selectedDoc?.content]);

  // If no documents are approved yet when landing on Download, keep approvedOnly default true so users see the clear safety gate, or let them toggle easily.
  const canGenerateOrEdit = Boolean(
    perms.createQuotations || perms.approveQuotations || perms.manageUsersAndIntegrations,
  );

  const packageMeta: SubmissionPackageMeta = useMemo(
    () => ({
      solutionTitle: draft.title || 'Tender Submission Solution',
      organization: draft.customerName || undefined,
      reference: draft.linkedOpportunityRef || undefined,
      deadline: undefined,
      sourceType: draft.workflowSourceType || 'tender',
      complianceStatus,
      compatibilityStatus,
      preparedByName: currentUserLabel,
      isSynthetic,
    }),
    [
      draft.title,
      draft.customerName,
      draft.linkedOpportunityRef,
      draft.workflowSourceType,
      complianceStatus,
      compatibilityStatus,
      currentUserLabel,
      isSynthetic,
    ],
  );

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  async function generateDocs(requestedTypes?: SubmissionDocumentType[]) {
    setActionError('');
    setActionNotice('');
    if (requestedTypes && requestedTypes.length === 1) {
      setGeneratingType(requestedTypes[0]);
    } else {
      setGeneratingAll(true);
    }

    try {
      const powerText =
        solutionValidation.powerSummary.totalLoadWatts === null
          ? solutionValidation.powerSummary.backupPowerAssessment
          : `${solutionValidation.powerSummary.totalLoadWatts}W total load · ${solutionValidation.powerSummary.upsCapacityWatts}W UPS capacity · ${solutionValidation.powerSummary.backupPowerAssessment}`;
      const rackText = solutionValidation.rackSummary.applicable
        ? `${solutionValidation.rackSummary.requiredRackUnits}U required / ${solutionValidation.rackSummary.availableCabinetUnits}U available — ${solutionValidation.rackSummary.statusNote}`
        : 'Not applicable — no rack-mounted equipment selected.';

      const res = await apiRequestJson<{
        documents: SubmissionDocument[];
        analysisMode: 'gemini-live' | 'deterministic-fallback';
        warnings?: string[];
      }>('/api/solutions/generate-submission-documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          solutionId: draft.id,
          branchId: draft.targetBranchId || branchId,
          sourceType: draft.workflowSourceType || 'tender',
          title: draft.title || 'Tender Submission Solution',
          organization: draft.customerName || '',
          reference: draft.linkedOpportunityRef || undefined,
          complianceStatus,
          compatibilityStatus,
          powerSummary: powerText,
          rackSummary: rackText,
          items: draft.items.map((it) => {
            const p = productById.get(it.productId);
            return {
              productId: it.productId,
              quantity: it.quantity,
              groupName: it.groupName || 'Main Equipment',
              isOptional: Boolean(it.isOptional),
              notes: it.notes,
              sku: p?.sku,
            };
          }),
          requirements: (draft.requirements ?? []).map((r) => ({
            code: r.requirementCode,
            title: r.title,
            specification: r.specification,
            mandatory: r.mandatory,
            reviewStatus: r.reviewStatus,
            sourceDocumentTitle: r.sourceDocumentTitle,
          })),
          supportingDocTitles: supportingDocs.map((s) => s.doc.title),
          notes: draft.requirementsNotes || undefined,
          requestedTypes,
          existingDocs: docs,
        }),
      });

      setDraft((prev) => ({
        ...prev,
        submissionDocuments: res.documents,
        updatedAt: new Date().toISOString(),
      }));

      if (!selectedDocType && res.documents[0]) {
        setSelectedDocType(res.documents[0].type);
      }

      const modeLabel =
        res.analysisMode === 'gemini-live'
          ? 'prepared by AI using your catalog and requirements'
          : 'prepared from your structured catalog and requirements (live AI was unavailable)';
      const countText = requestedTypes?.length === 1
        ? `Updated ${SUBMISSION_DOCUMENT_META.find((m) => m.type === requestedTypes[0])?.title ?? 'document'}`
        : `Generated ${res.documents.length} submission documents`;
      setActionNotice(`${countText} — ${modeLabel}. Review and edit before approval.`);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? `Could not generate documents: ${err.message}`
          : 'Could not generate submission documents right now.',
      );
    } finally {
      setGeneratingAll(false);
      setGeneratingType(null);
    }
  }

  function updateDocument(
    docType: SubmissionDocumentType,
    updater: (doc: SubmissionDocument) => SubmissionDocument,
  ) {
    setDraft((prev) => {
      const current = prev.submissionDocuments ?? [];
      return {
        ...prev,
        submissionDocuments: current.map((d) => (d.type === docType ? updater(d) : d)),
        updatedAt: new Date().toISOString(),
      };
    });
  }

  function toggleIncludeInPackage(docType: SubmissionDocumentType) {
    updateDocument(docType, (d) => ({
      ...d,
      includedInPackage: !d.includedInPackage,
      updatedAt: new Date().toISOString(),
    }));
  }

  function handleSaveEdits() {
    if (!selectedDoc) return;
    const trimmed = editorText.trim();
    if (!trimmed) {
      setActionError('Document content cannot be empty.');
      return;
    }
    const hadAnyApproval =
      selectedDoc.reviews.technical.status === 'approved' ||
      selectedDoc.reviews.commercial.status === 'approved' ||
      selectedDoc.reviews.management.status === 'approved';
    const now = new Date().toISOString();

    updateDocument(selectedDoc.type, (d) => ({
      ...d,
      content: editorText,
      version: d.version + 1,
      updatedAt: now,
      editedSinceApproval: hadAnyApproval ? true : d.editedSinceApproval,
      reviews: hadAnyApproval ? createEmptySubmissionReviews() : d.reviews,
    }));

    setActionError('');
    setActionNotice(
      hadAnyApproval
        ? `Saved edits to "${selectedDoc.title}" as v${selectedDoc.version + 1}. Previous sign-offs were reset so reviewers can re-approve the updated text.`
        : `Saved edits to "${selectedDoc.title}" as v${selectedDoc.version + 1}.`,
    );
    setViewMode('preview');
  }

  function handleRevertEdits() {
    if (!selectedDoc) return;
    setEditorText(selectedDoc.content);
    setActionNotice('Reverted unsaved editor changes.');
  }

  function handleStageDecision(
    stage: SubmissionReviewStage,
    status: 'approved' | 'changes-requested',
  ) {
    if (!selectedDoc) return;
    const note = stageComments[stage].trim();
    if (status === 'changes-requested' && !note) {
      setActionError('Add a short comment explaining what should change before requesting edits.');
      return;
    }
    const now = new Date().toISOString();
    updateDocument(selectedDoc.type, (d) => {
      const nextReviews = {
        ...d.reviews,
        [stage]: {
          status,
          reviewerName: currentUserLabel || 'Reviewer',
          reviewedAt: now,
          comment: note || undefined,
        },
      };
      const nextDoc: SubmissionDocument = {
        ...d,
        reviews: nextReviews,
        updatedAt: now,
        editedSinceApproval:
          status === 'approved' &&
          nextReviews.technical.status === 'approved' &&
          nextReviews.commercial.status === 'approved' &&
          nextReviews.management.status === 'approved'
            ? false
            : d.editedSinceApproval,
        comments: note
          ? [
              ...d.comments,
              {
                id: `cmt_${Date.now().toString(36)}`,
                authorName: currentUserLabel || 'Reviewer',
                stage,
                text: `${status === 'approved' ? '[Approved]' : '[Changes requested]'} ${note}`,
                createdAt: now,
              },
            ]
          : d.comments,
      };
      return nextDoc;
    });

    setStageComments((prev) => ({ ...prev, [stage]: '' }));
    setActionError('');
    const stageLabel = SUBMISSION_REVIEW_STAGES.find((s) => s.id === stage)?.label ?? stage;
    setActionNotice(
      status === 'approved'
        ? `${stageLabel} approved for "${selectedDoc.title}".`
        : `${stageLabel} requested changes on "${selectedDoc.title}".`,
    );
  }

  function handleAddComment() {
    if (!selectedDoc) return;
    const text = commentInput.trim();
    if (!text) return;
    const entry: SubmissionDocumentComment = {
      id: `cmt_${Date.now().toString(36)}`,
      authorName: currentUserLabel || 'Team member',
      stage: commentStage,
      text,
      createdAt: new Date().toISOString(),
    };
    updateDocument(selectedDoc.type, (d) => ({
      ...d,
      comments: [...d.comments, entry],
      updatedAt: entry.createdAt,
    }));
    setCommentInput('');
  }

  async function handleDownloadPdf(doc: SubmissionDocument) {
    setActionError('');
    setExportingKey(`pdf-${doc.type}`);
    try {
      await exportSubmissionDocPdf(doc, packageMeta);
      setActionNotice(`Downloaded "${doc.title}" as PDF.`);
    } catch (err) {
      setActionError(err instanceof Error ? `PDF export failed: ${err.message}` : 'PDF export failed.');
    } finally {
      setExportingKey(null);
    }
  }

  function handleDownloadMd(doc: SubmissionDocument) {
    setActionError('');
    exportSubmissionDocMarkdown(doc, packageMeta);
    setActionNotice(`Downloaded "${doc.title}" as Markdown.`);
  }

  async function handleDownloadZip() {
    setActionError('');
    setExportingKey('zip');
    try {
      const result = await exportSubmissionPackageZip(docs, packageMeta, {
        approvedOnly: approvedOnlyExport,
        includeManifest: true,
      });
      if (result.exportedCount === 0) {
        setActionError(
          approvedOnlyExport
            ? 'No fully approved documents are ready yet. Approve documents in the Approve tab or switch to include drafts.'
            : 'No documents are selected for export.',
        );
      } else {
        setActionNotice(
          `Downloaded ${result.exportedCount} document(s) + index in ${result.filename}.`,
        );
      }
    } catch (err) {
      setActionError(err instanceof Error ? `ZIP export failed: ${err.message}` : 'ZIP export failed.');
    } finally {
      setExportingKey(null);
    }
  }

  const previewDoc = previewDocType ? docByType.get(previewDocType) ?? null : null;
  const exportableDocs = docs.filter(
    (d) => d.includedInPackage && (!approvedOnlyExport || isSubmissionDocFullyApproved(d)),
  );
  const isDirty = selectedDoc ? editorText !== selectedDoc.content : false;

  const renderFeedback = () => (
    <>
      {actionError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs text-danger"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}
      {actionNotice && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-success/25 bg-success-soft px-3.5 py-2.5 text-xs text-success-dark"
        >
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{actionNotice}</span>
        </div>
      )}
    </>
  );

  // =========================================================================
  // STEP 6 — GENERATE SUBMISSION DOCUMENTS
  // =========================================================================
  if (mode === 'generate') {
    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-brand/25 bg-brand-soft/45 p-4 space-y-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold text-brand-dark">
                <Sparkles className="h-4 w-4 text-brand" />
                Prepare Your Bid Package Documents
              </div>
              <p className="text-xs text-copy">
                Create ready-to-review drafts for each required bid document using only your selected products and confirmed requirements. Each document automatically scales from 1 page to 30+ pages based on the size of the RFP, with page numbers added in PDF export.
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-muted">
                <span>
                  <strong className="text-ink">{draft.items.length}</strong> product(s)
                </span>
                <span>·</span>
                <span>
                  <strong className="text-ink">{(draft.requirements ?? []).filter((r) => r.reviewStatus !== 'rejected').length}</strong> requirement(s)
                </span>
                <span>·</span>
                <span>Compliance: <strong className="text-ink">{complianceStatus}</strong></span>
                {draft.linkedOpportunityRef && (
                  <>
                    <span>·</span>
                    <span>Ref: <strong className="font-mono text-ink">{draft.linkedOpportunityRef}</strong></span>
                  </>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {canGenerateOrEdit && (
                <button
                  type="button"
                  disabled={generatingAll || generatingType !== null}
                  onClick={() => void generateDocs()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
                >
                  {generatingAll ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {generatingAll
                    ? 'Preparing drafts…'
                    : docs.length > 0
                      ? 'Regenerate All'
                      : 'Prepare All Documents'}
                </button>
              )}
              {docs.length > 0 && (
                <button
                  type="button"
                  onClick={() => onGoToStep('submission-review')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3.5 py-2 text-xs font-semibold text-brand hover:bg-mist"
                >
                  Review &amp; Approve
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {draft.items.length === 0 && (
          <div className="rounded-lg border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-xs text-warning">
            No products are selected yet. Add products in the <strong>Products</strong> tab first for a complete compliance matrix and BOQ schedule.
          </div>
        )}

        {renderFeedback()}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {SUBMISSION_DOCUMENT_META.map((meta) => {
            const doc = docByType.get(meta.type);
            const isBusy = generatingAll || generatingType === meta.type;
            const overall = doc ? getSubmissionDocOverallStatus(doc) : null;
            const overallBadge = overall ? overallStatusMeta(overall) : null;

            return (
              <div
                key={meta.type}
                className="flex flex-col justify-between gap-3 rounded-xl border border-line bg-surface p-4"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <label className="flex items-start gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={doc ? doc.includedInPackage : true}
                        disabled={!doc}
                        onChange={() => toggleIncludeInPackage(meta.type)}
                        className="mt-0.5 rounded border-edge text-brand"
                      />
                      <div>
                        <div className="text-sm font-bold text-ink">{meta.title}</div>
                        <p className="mt-0.5 text-xs text-muted">{meta.description}</p>
                      </div>
                    </label>
                    {overallBadge ? (
                      <StatusBadge tone={overallBadge.tone}>{overallBadge.label}</StatusBadge>
                    ) : (
                      <StatusBadge tone="neutral">Not generated</StatusBadge>
                    )}
                  </div>

                  {doc && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-2 text-[11px] text-muted tabular-nums">
                      <span>v{doc.version}</span>
                      <span>~{estimateDocumentPages(doc.content)} page{estimateDocumentPages(doc.content) === 1 ? '' : 's'}</span>
                      <span>{countDocumentWords(doc.content)} words</span>
                      {doc.editedSinceApproval && (
                        <span className="font-semibold text-warning">Edited — needs re-approval</span>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {canGenerateOrEdit && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void generateDocs([meta.type])}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-semibold text-brand hover:bg-mist disabled:opacity-50"
                    >
                      {isBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : doc ? (
                        <RefreshCw className="h-3.5 w-3.5" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      {isBusy ? 'Preparing…' : doc ? 'Regenerate' : 'Generate'}
                    </button>
                  )}
                  {doc && (
                    <>
                      <button
                        type="button"
                        onClick={() => setPreviewDocType(doc.type)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-wash px-3 py-1.5 text-xs font-medium text-ink hover:bg-mist"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Preview
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDocType(doc.type);
                          onGoToStep('submission-review');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-brand hover:underline"
                      >
                        Review &amp; Edit
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {previewDoc && (
          <DetailModal
            title={previewDoc.title}
            subtitle={`Version v${previewDoc.version} · ${countDocumentWords(previewDoc.content)} words · ${previewDoc.analysisMode === 'gemini-live' ? 'AI-prepared draft' : 'Structured catalog draft'}`}
            icon={<FileText className="h-5 w-5" />}
            badges={
              <StatusBadge tone={overallStatusMeta(getSubmissionDocOverallStatus(previewDoc)).tone}>
                {overallStatusMeta(getSubmissionDocOverallStatus(previewDoc)).label}
              </StatusBadge>
            }
            onClose={() => setPreviewDocType(null)}
            footer={
              <>
                <button
                  type="button"
                  onClick={() => handleDownloadMd(previewDoc)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-mist"
                >
                  <FileCode2 className="h-3.5 w-3.5" />
                  Download .md
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDocType(previewDoc.type);
                    setPreviewDocType(null);
                    onGoToStep('submission-review');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  Open in Review &amp; Edit
                </button>
              </>
            }
          >
            <SafeMarkdownView content={previewDoc.content} />
          </DetailModal>
        )}
      </div>
    );
  }

  // =========================================================================
  // STEP 7 — REVIEW, EDIT & APPROVE
  // =========================================================================
  if (mode === 'review') {
    if (docs.length === 0) {
      return (
        <div className="rounded-xl border border-dashed border-edge bg-wash p-8 text-center space-y-3">
          <FileText className="mx-auto h-7 w-7 text-muted" />
          <div className="text-sm font-bold text-ink">No submission drafts yet</div>
          <p className="mx-auto max-w-md text-xs text-muted">
            Prepare your bid documents first in the <strong>Bid Docs</strong> tab so reviewers can edit and approve them here.
          </p>
          <button
            type="button"
            onClick={() => onGoToStep('documents')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Go to Bid Docs
          </button>
        </div>
      );
    }

    const activeOverall = selectedDoc ? getSubmissionDocOverallStatus(selectedDoc) : 'draft';
    const progressPct = summary.included > 0 ? Math.round((summary.approved / summary.included) * 100) : 0;

    return (
      <div className="space-y-4">
        {/* Summary & Approval Progress Bar */}
        <div className="rounded-xl border border-line bg-wash p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-xs font-bold text-ink">
                Review Progress: {summary.approved} of {summary.included} included document(s) fully approved
              </div>
              <p className="text-[11px] text-muted">
                Each included document requires Technical, Commercial, and Management sign-off. Editing a document resets its approvals automatically.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onSaveDraft && (
                <button
                  type="button"
                  disabled={savingSolution}
                  onClick={onSaveDraft}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-mist disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingSolution ? 'Saving…' : 'Save Progress'}
                </button>
              )}
              {onApproveSolution && draft.approvalStatus !== 'approved' && (
                <button
                  type="button"
                  disabled={draft.items.length === 0 || savingToTender}
                  onClick={onApproveSolution}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-success px-3 py-1.5 text-xs font-semibold text-white hover:bg-success-dark disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  Approve Solution
                </button>
              )}
              {onSaveBackToTender && (
                <button
                  type="button"
                  disabled={savingToTender}
                  onClick={onSaveBackToTender}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingToTender ? 'Saving…' : 'Save Back to Tender'}
                </button>
              )}
            </div>
          </div>

          <div className="h-2 w-full overflow-hidden rounded-full bg-mist">
            <div
              className="h-full rounded-full bg-success transition-all"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div className="flex flex-wrap gap-3 text-[11px] text-muted tabular-nums">
            <span><strong className="text-success-dark">{summary.approved}</strong> approved</span>
            <span><strong className="text-brand-dark">{summary.inReview}</strong> in review</span>
            <span><strong className="text-danger">{summary.changesRequested}</strong> changes requested</span>
            <span><strong className="text-ink">{summary.draft}</strong> draft</span>
          </div>
        </div>

        {renderFeedback()}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Document Selector Rail */}
          <div className="lg:col-span-4 space-y-2">
            {docs.map((doc) => {
              const selected = selectedDoc?.type === doc.type;
              const badge = overallStatusMeta(getSubmissionDocOverallStatus(doc));
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => {
                    setSelectedDocType(doc.type);
                    setEditorText(doc.content);
                    setActionError('');
                    setActionNotice('');
                  }}
                  className={`w-full rounded-xl border p-3 text-left transition-colors ${
                    selected
                      ? 'border-brand bg-brand-soft/50'
                      : 'border-line bg-surface hover:bg-wash'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-bold text-ink">{doc.title}</div>
                      <div className="mt-0.5 text-[11px] text-muted tabular-nums">
                        v{doc.version} · ~{estimateDocumentPages(doc.content)}p · {countDocumentWords(doc.content)} words
                        {!doc.includedInPackage ? ' · Excluded' : ''}
                      </div>
                    </div>
                    <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                  </div>
                  <div className="mt-2 flex items-center gap-1.5">
                    {SUBMISSION_REVIEW_STAGES.map((st) => {
                      const rev = doc.reviews[st.id];
                      return (
                        <StatusBadge
                          key={st.id}
                          tone={stageBadgeTone(rev.status)}
                          className="px-2 py-0.5 text-[10px]"
                        >
                          {st.shortLabel}:{' '}
                          {rev.status === 'approved'
                            ? '✓'
                            : rev.status === 'changes-requested'
                              ? '!'
                              : '·'}
                        </StatusBadge>
                      );
                    })}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Active Document Review & Editor */}
          {selectedDoc && (
            <div className="lg:col-span-8 space-y-4">
              {selectedDoc.editedSinceApproval && (
                <div className="flex items-start gap-2 rounded-lg border border-warning/35 bg-warning-soft px-3.5 py-2.5 text-xs text-warning">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    This document was edited after a previous approval. All three review lanes (Technical, Commercial, Management) must re-approve before it counts as final for download.
                  </span>
                </div>
              )}

              <div className="rounded-xl border border-line bg-surface overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-wash px-4 py-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-sm font-bold text-ink">{selectedDoc.title}</h4>
                      <StatusBadge tone={overallStatusMeta(activeOverall).tone}>
                        {overallStatusMeta(activeOverall).label}
                      </StatusBadge>
                      <span className="text-[11px] text-muted tabular-nums">v{selectedDoc.version}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setViewMode('preview')}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold ${
                        viewMode === 'preview'
                          ? 'bg-brand text-white'
                          : 'border border-edge bg-surface text-copy hover:bg-mist'
                      }`}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Preview
                    </button>
                    {canGenerateOrEdit && (
                      <button
                        type="button"
                        onClick={() => setViewMode('edit')}
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold ${
                          viewMode === 'edit'
                            ? 'bg-brand text-white'
                            : 'border border-edge bg-surface text-copy hover:bg-mist'
                        }`}
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Edit
                      </button>
                    )}
                    {isDirty && (
                      <>
                        <button
                          type="button"
                          onClick={handleRevertEdits}
                          className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1 text-xs font-medium text-copy hover:bg-mist"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Revert
                        </button>
                        <button
                          type="button"
                          onClick={handleSaveEdits}
                          className="inline-flex items-center gap-1 rounded-md bg-brand px-3 py-1 text-xs font-semibold text-white hover:bg-brand-dark"
                        >
                          <Save className="h-3.5 w-3.5" />
                          Save Edits
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="p-4 space-y-3">
                  {viewMode === 'preview' && (() => {
                    const docSections = extractDocumentSections(selectedDoc.content);
                    if (docSections.length < 2) return null;
                    return (
                      <details open={docSections.length <= 6} className="rounded-lg border border-line bg-wash px-3 py-2 text-xs">
                        <summary className="cursor-pointer font-semibold text-ink">
                          Jump to section ({docSections.length})
                        </summary>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {docSections.map((sec) => (
                            <a
                              key={sec.id}
                              href={`#${sec.id}`}
                              className="rounded border border-edge bg-surface px-2 py-0.5 text-[11px] font-medium text-brand hover:bg-mist"
                            >
                              {sec.title}
                            </a>
                          ))}
                        </div>
                      </details>
                    );
                  })()}
                  {viewMode === 'edit' ? (
                    <textarea
                      aria-label={`Edit ${selectedDoc.title}`}
                      value={editorText}
                      onChange={(e) => setEditorText(e.target.value)}
                      rows={18}
                      className="w-full rounded-lg border border-edge bg-wash px-3.5 py-3 font-mono text-xs leading-relaxed text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                    />
                  ) : (
                    <div className="max-h-[540px] overflow-y-auto pr-1">
                      <SafeMarkdownView content={selectedDoc.content} />
                    </div>
                  )}
                </div>
              </div>

              {/* 3 Review Sign-off Lanes */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
                    <ShieldCheck className="h-4 w-4 text-brand" />
                    Approvals (all 3 required before final download)
                  </div>
                  <p className="text-[11px] text-muted">
                    Use <strong>Approve</strong> when ready, or <strong>Request Changes</strong> with a note if edits are needed.
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  {SUBMISSION_REVIEW_STAGES.map((stage) => {
                    const rev = selectedDoc.reviews[stage.id];
                    const tone = stageBadgeTone(rev.status);
                    const statusLabel =
                      rev.status === 'approved'
                        ? 'Approved'
                        : rev.status === 'changes-requested'
                          ? 'Changes requested'
                          : 'Pending';

                    return (
                      <div
                        key={stage.id}
                        className="flex flex-col justify-between gap-2.5 rounded-xl border border-line bg-surface p-3.5"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-ink">{stage.label}</span>
                            <StatusBadge tone={tone}>{statusLabel}</StatusBadge>
                          </div>
                          <p className="text-[11px] text-muted">{stage.description}</p>
                          {rev.reviewerName && rev.reviewedAt && (
                            <p className="text-[11px] text-copy">
                              {rev.reviewerName} · {rev.reviewedAt.slice(0, 10)}
                            </p>
                          )}
                          {rev.comment && (
                            <p className="rounded bg-wash px-2 py-1 text-[11px] text-copy">
                              {rev.comment}
                            </p>
                          )}
                        </div>

                        {canGenerateOrEdit && (
                          <div className="space-y-2 pt-1">
                            <input
                              type="text"
                              value={stageComments[stage.id]}
                              onChange={(e) =>
                                setStageComments((prev) => ({ ...prev, [stage.id]: e.target.value }))
                              }
                              placeholder="Note (required to request changes)…"
                              className="w-full rounded-md border border-edge bg-wash px-2.5 py-1.5 text-[11px] text-ink"
                            />
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleStageDecision(stage.id, 'approved')}
                                className="inline-flex flex-1 items-center justify-center gap-1 rounded-md bg-success px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-success-dark"
                              >
                                <Check className="h-3 w-3" />
                                Approve
                              </button>
                              <button
                                type="button"
                                title="Send this document back with a note describing what should be updated"
                                onClick={() => handleStageDecision(stage.id, 'changes-requested')}
                                className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-danger/35 bg-danger-soft px-2 py-1.5 text-[11px] font-semibold text-danger hover:opacity-90 whitespace-nowrap"
                              >
                                <XCircle className="h-3 w-3" />
                                Request Changes
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Comments Thread */}
              <div className="rounded-xl border border-line bg-surface p-4 space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
                  <MessageSquare className="h-4 w-4 text-brand" />
                  Review Notes &amp; Comments ({selectedDoc.comments.length})
                </div>

                {selectedDoc.comments.length > 0 ? (
                  <ul className="space-y-2">
                    {selectedDoc.comments.map((cmt) => (
                      <li key={cmt.id} className="rounded-lg border border-line bg-wash px-3 py-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
                          <span className="font-semibold text-ink">
                            {cmt.authorName}
                            {cmt.stage ? ` · ${cmt.stage.charAt(0).toUpperCase() + cmt.stage.slice(1)}` : ''}
                          </span>
                          <span>{cmt.createdAt.slice(0, 10)}</span>
                        </div>
                        <p className="mt-1 text-copy">{cmt.text}</p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted">No comments yet for this document.</p>
                )}

                <div className="flex flex-col gap-2 sm:flex-row">
                  <select
                    aria-label="Comment lane"
                    value={commentStage}
                    onChange={(e) => setCommentStage(e.target.value as SubmissionReviewStage)}
                    className="rounded-lg border border-edge bg-wash px-2.5 py-1.5 text-xs text-ink"
                  >
                    {SUBMISSION_REVIEW_STAGES.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={commentInput}
                    onChange={(e) => setCommentInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddComment();
                    }}
                    placeholder="Add a note for reviewers…"
                    className="flex-1 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs text-ink"
                  />
                  <button
                    type="button"
                    onClick={handleAddComment}
                    disabled={!commentInput.trim()}
                    className="rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
                  >
                    Post Note
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // STEP 8 — DOWNLOAD SUBMISSION PACKAGE
  // =========================================================================
  if (docs.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-edge bg-wash p-8 text-center space-y-3">
        <Archive className="mx-auto h-7 w-7 text-muted" />
        <div className="text-sm font-bold text-ink">No submission package ready yet</div>
        <p className="mx-auto max-w-md text-xs text-muted">
          Prepare your documents in the <strong>Bid Docs</strong> tab and complete approvals in the <strong>Approve</strong> tab before downloading.
        </p>
        <button
          type="button"
          onClick={() => onGoToStep('documents')}
          className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
        >
          <Sparkles className="h-3.5 w-3.5" />
          Go to Bid Docs
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-line bg-wash p-4 space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-sm font-bold text-ink">Submission Package Readiness</h4>
              <StatusBadge tone={summary.readyForFinalExport ? 'success' : 'warning'}>
                {summary.readyForFinalExport
                  ? 'Ready for final export'
                  : `${summary.approved}/${summary.included} approved`}
              </StatusBadge>
            </div>
            <p className="text-xs text-muted">
              Export approved documents individually as PDF or Markdown, or download the complete package as a single ZIP with an approval index.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => exportSubmissionManifestMarkdown(docs, packageMeta, approvedOnlyExport)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-semibold text-ink hover:bg-mist"
            >
              <FileCode2 className="h-3.5 w-3.5" />
              Download Index (.md)
            </button>
            <button
              type="button"
              disabled={exportingKey === 'zip' || exportableDocs.length === 0}
              onClick={() => void handleDownloadZip()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
            >
              {exportingKey === 'zip' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Archive className="h-3.5 w-3.5" />
              )}
              {exportingKey === 'zip'
                ? 'Bundling ZIP…'
                : `Download Package (.zip · ${exportableDocs.length})`}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 border-t border-line pt-3 text-xs">
          <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-ink">
            <input
              type="radio"
              name="submission-export-mode"
              checked={approvedOnlyExport}
              onChange={() => setApprovedOnlyExport(true)}
              className="text-brand"
            />
            Approved documents only (Recommended)
          </label>
          <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-copy">
            <input
              type="radio"
              name="submission-export-mode"
              checked={!approvedOnlyExport}
              onChange={() => setApprovedOnlyExport(false)}
              className="text-brand"
            />
            Include drafts (watermarked DRAFT)
          </label>
        </div>
      </div>

      {approvedOnlyExport && exportableDocs.length === 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/35 bg-warning-soft px-3.5 py-2.5 text-xs text-warning">
          <span>
            No documents have completed all 3 approvals yet. Approve them in the <strong>Approve</strong> tab, or switch to &ldquo;Include drafts&rdquo; to export watermarked copies.
          </span>
          <button
            type="button"
            onClick={() => onGoToStep('submission-review')}
            className="font-semibold underline"
          >
            Open Approve tab
          </button>
        </div>
      )}

      {renderFeedback()}

      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full min-w-[680px] text-left text-xs">
          <thead className="border-b border-line bg-wash text-ink">
            <tr>
              <th className="px-4 py-3 font-semibold">Include</th>
              <th className="px-4 py-3 font-semibold">Document</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold">Sign-offs</th>
              <th className="px-4 py-3 text-right font-semibold">Download</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {docs.map((doc) => {
              const approved = isSubmissionDocFullyApproved(doc);
              const badge = overallStatusMeta(getSubmissionDocOverallStatus(doc));
              const blockedByFilter = approvedOnlyExport && !approved;

              return (
                <tr key={doc.id} className={!doc.includedInPackage ? 'opacity-60' : ''}>
                  <td className="px-4 py-3">
                    <input
                      type="checkbox"
                      aria-label={`Include ${doc.title}`}
                      checked={doc.includedInPackage}
                      onChange={() => toggleIncludeInPackage(doc.type)}
                      className="rounded border-edge text-brand"
                    />
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-ink">{doc.title}</div>
                    <div className="mt-0.5 text-[11px] text-muted tabular-nums">
                      v{doc.version} · ~{estimateDocumentPages(doc.content)} page{estimateDocumentPages(doc.content) === 1 ? '' : 's'} · {countDocumentWords(doc.content)} words · Updated {doc.updatedAt.slice(0, 10)}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1">
                      {SUBMISSION_REVIEW_STAGES.map((st) => (
                        <StatusBadge
                          key={st.id}
                          tone={stageBadgeTone(doc.reviews[st.id].status)}
                          className="px-1.5 py-0.5 text-[10px]"
                        >
                          {st.shortLabel}
                        </StatusBadge>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPreviewDocType(doc.type)}
                        className="inline-flex items-center gap-1 rounded-md border border-line bg-wash px-2.5 py-1.5 text-[11px] font-medium text-ink hover:bg-mist"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Preview
                      </button>
                      <button
                        type="button"
                        disabled={blockedByFilter || exportingKey === `pdf-${doc.type}`}
                        onClick={() => void handleDownloadPdf(doc)}
                        title={blockedByFilter ? 'Approve document first or include drafts' : 'Download PDF'}
                        className="inline-flex items-center gap-1 rounded-md bg-brand px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-dark disabled:opacity-40"
                      >
                        {exportingKey === `pdf-${doc.type}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Download className="h-3.5 w-3.5" />
                        )}
                        PDF
                      </button>
                      <button
                        type="button"
                        disabled={blockedByFilter}
                        onClick={() => handleDownloadMd(doc)}
                        title={blockedByFilter ? 'Approve document first or include drafts' : 'Download Markdown'}
                        className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-brand hover:bg-mist disabled:opacity-40"
                      >
                        <FileCode2 className="h-3.5 w-3.5" />
                        MD
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {previewDoc && (
        <DetailModal
          title={previewDoc.title}
          subtitle={`Version v${previewDoc.version} · ${isSubmissionDocFullyApproved(previewDoc) ? 'Approved for submission' : 'Draft — pending full approval'}`}
          icon={<FileText className="h-5 w-5" />}
          badges={
            <StatusBadge tone={overallStatusMeta(getSubmissionDocOverallStatus(previewDoc)).tone}>
              {overallStatusMeta(getSubmissionDocOverallStatus(previewDoc)).label}
            </StatusBadge>
          }
          onClose={() => setPreviewDocType(null)}
          footer={
            <>
              <button
                type="button"
                onClick={() => handleDownloadMd(previewDoc)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-semibold text-brand hover:bg-mist"
              >
                <FileCode2 className="h-3.5 w-3.5" />
                Download .md
              </button>
              <button
                type="button"
                onClick={() => void handleDownloadPdf(previewDoc)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
              >
                <Download className="h-3.5 w-3.5" />
                Download PDF
              </button>
            </>
          }
        >
          <SafeMarkdownView content={previewDoc.content} />
        </DetailModal>
      )}
    </div>
  );
};
