import React, { useEffect, useMemo, useState } from 'react';
import { toast } from './ui/ToastProvider.tsx';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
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
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import {
  exportCombinedSubmissionMarkdown,
  exportCombinedSubmissionPdf,
  exportSubmissionDocMarkdown,
  exportSubmissionDocPdf,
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

const TARGET_WORDS_PER_PREVIEW_PAGE = 320;

function splitMarkdownIntoBlocks(markdown: string): string[] {
  const lines = markdown.split(/\r?\n/);
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      i += 1;
      continue;
    }
    if (trimmed.startsWith('```')) {
      const buf: string[] = [lines[i]];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        buf.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) {
        buf.push(lines[i]);
        i += 1;
      }
      blocks.push(buf.join('\n'));
      continue;
    }
    if (trimmed.startsWith('|')) {
      const buf: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        buf.push(lines[i]);
        i += 1;
      }
      blocks.push(buf.join('\n'));
      continue;
    }
    if (/^[-*]\s+/.test(trimmed)) {
      const buf: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        buf.push(lines[i]);
        i += 1;
      }
      blocks.push(buf.join('\n'));
      continue;
    }
    if (/^\d+\.\s+/.test(trimmed)) {
      const buf: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        buf.push(lines[i]);
        i += 1;
      }
      blocks.push(buf.join('\n'));
      continue;
    }
    if (/^#{1,3}\s+/.test(trimmed) || /^---+$/.test(trimmed)) {
      blocks.push(lines[i]);
      i += 1;
      continue;
    }
    const para: string[] = [lines[i]];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(```|\||[-*]\s+|\d+\.\s+|#{1,3}\s+|---+$)/.test(lines[i].trim())
    ) {
      para.push(lines[i]);
      i += 1;
    }
    blocks.push(para.join('\n'));
  }

  return blocks;
}

function paginateMarkdownDocument(content: string): string[] {
  const normalized = content.trim();
  if (!normalized) return [''];

  const explicitSections = normalized
    .split(/\r?\n?(?:<!--\s*pagebreak\s*-->|\f|\\pagebreak)\r?\n?/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const pages: string[] = [];

  for (const section of explicitSections) {
    const blocks = splitMarkdownIntoBlocks(section);
    let currentBlocks: string[] = [];
    let currentWords = 0;

    for (let idx = 0; idx < blocks.length; idx += 1) {
      const block = blocks[idx];
      const blockWords = countDocumentWords(block);
      const isHeading = /^#{1,3}\s+/.test(block.trim());
      const nextWords = idx + 1 < blocks.length ? countDocumentWords(blocks[idx + 1]) : 0;

      // Avoid stranding a heading alone at the bottom of a page
      const projected = isHeading ? currentWords + blockWords + Math.min(nextWords, 60) : currentWords + blockWords;
      if (currentBlocks.length > 0 && projected > TARGET_WORDS_PER_PREVIEW_PAGE) {
        pages.push(currentBlocks.join('\n\n'));
        currentBlocks = [];
        currentWords = 0;
      }

      currentBlocks.push(block);
      currentWords += blockWords;
    }

    if (currentBlocks.length > 0) {
      pages.push(currentBlocks.join('\n\n'));
    }
  }

  return pages.length > 0 ? pages : [normalized];
}

function PaginatedMarkdownPreview({
  content,
  docKey,
  scrollClassName,
}: {
  content: string;
  docKey: string;
  scrollClassName?: string;
}) {
  const pages = useMemo(() => paginateMarkdownDocument(content), [content]);
  const [pageIndex, setPageIndex] = useState(0);
  const [showAllPages, setShowAllPages] = useState(false);

  useEffect(() => {
    setPageIndex(0);
    setShowAllPages(false);
  }, [docKey]);

  const safePageIndex = Math.min(pageIndex, Math.max(0, pages.length - 1));
  const totalPages = pages.length;

  if (totalPages <= 1) {
    return (
      <div className={scrollClassName}>
        <SafeMarkdownView content={content} />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Top pagination bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-wash px-3 py-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-ink">
            {showAllPages
              ? `All ${totalPages} pages`
              : `Page ${safePageIndex + 1} of ${totalPages}`}
          </span>
          <button
            type="button"
            onClick={() => setShowAllPages((v) => !v)}
            className="rounded-md border border-edge bg-surface px-2 py-0.5 text-[11px] font-medium text-brand hover:bg-mist"
          >
            {showAllPages ? 'Single page view' : 'Show all pages'}
          </button>
        </div>

        {!showAllPages && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePageIndex === 0}
              onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
              className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink hover:bg-mist disabled:cursor-not-allowed disabled:opacity-45"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Previous
            </button>
            {totalPages <= 8 && (
              <div className="hidden items-center gap-1 sm:flex">
                {pages.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    aria-label={`Go to page ${idx + 1}`}
                    aria-current={idx === safePageIndex ? 'page' : undefined}
                    onClick={() => setPageIndex(idx)}
                    className={`h-6 min-w-6 rounded-md px-1.5 text-[11px] font-semibold ${
                      idx === safePageIndex
                        ? 'bg-brand text-white'
                        : 'border border-edge bg-surface text-copy hover:bg-mist'
                    }`}
                  >
                    {idx + 1}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              disabled={safePageIndex >= totalPages - 1}
              onClick={() => setPageIndex((p) => Math.min(totalPages - 1, p + 1))}
              className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink hover:bg-mist disabled:cursor-not-allowed disabled:opacity-45"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Page body */}
      <div className={scrollClassName}>
        {showAllPages ? (
          <div className="space-y-4">
            {pages.map((pageContent, idx) => (
              <div
                key={idx}
                className="rounded-lg border border-line bg-surface p-4 shadow-xs space-y-3"
              >
                <div className="flex items-center justify-between border-b border-line pb-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted">
                  <span>Page {idx + 1}</span>
                  <span>{idx + 1} / {totalPages}</span>
                </div>
                <SafeMarkdownView content={pageContent} />
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-lg border border-line bg-surface p-4 shadow-xs">
            <SafeMarkdownView content={pages[safePageIndex]} />
          </div>
        )}
      </div>

      {/* Bottom Next / Previous bar for easy reading */}
      {!showAllPages && (
        <div className="flex items-center justify-between pt-1 text-xs">
          <button
            type="button"
            disabled={safePageIndex === 0}
            onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
            className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-mist disabled:cursor-not-allowed disabled:opacity-45"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            Previous page
          </button>
          <span className="text-[11px] text-muted">
            Page {safePageIndex + 1} of {totalPages}
          </span>
          <button
            type="button"
            disabled={safePageIndex >= totalPages - 1}
            onClick={() => setPageIndex((p) => Math.min(totalPages - 1, p + 1))}
            className="inline-flex items-center gap-1 rounded-md bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-45"
          >
            Next page
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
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
  const [requestingStage, setRequestingStage] = useState<SubmissionReviewStage | null>(null);
  const [commentInput, setCommentInput] = useState('');

  // Download state
  const [approvedOnlyExport, setApprovedOnlyExport] = useState(true);
  const [exportingKey, setExportingKey] = useState<string | null>(null);

  // AI document editing chat state
  const [aiEditOpen, setAiEditOpen] = useState(true);
  const [aiEditInput, setAiEditInput] = useState('');
  const [aiEditBusy, setAiEditBusy] = useState(false);
  const [aiEditBackup, setAiEditBackup] = useState<string | null>(null);
  const [aiEditHistory, setAiEditHistory] = useState<
    Record<string, Array<{ role: 'user' | 'assistant'; content: string }>>
  >({});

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
      const noticeMsg = `${countText} — ${modeLabel}. Review and edit before approval.`;
      setActionNotice(noticeMsg);
      toast.success(`${countText}.`);
    } catch (err) {
      const errMsg =
        err instanceof Error
          ? `Could not generate documents: ${err.message}`
          : 'Could not generate submission documents right now.';
      setActionError(errMsg);
      toast.error(errMsg);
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
      const msg = 'Document content cannot be empty.';
      setActionError(msg);
      toast.error(msg);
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
    const savedMsg = hadAnyApproval
      ? `Saved edits to "${selectedDoc.title}" as v${selectedDoc.version + 1}. Previous sign-offs were reset so reviewers can re-approve the updated text.`
      : `Saved edits to "${selectedDoc.title}" as v${selectedDoc.version + 1}.`;
    setActionNotice(savedMsg);
    toast.success(`Saved edits to "${selectedDoc.title}".`);
    setViewMode('preview');
  }

  function handleRevertEdits() {
    if (!selectedDoc) return;
    setEditorText(selectedDoc.content);
    setActionNotice('Reverted unsaved editor changes.');
    toast.info('Reverted unsaved editor changes.');
  }

  function handleStageDecision(
    stage: SubmissionReviewStage,
    status: 'approved' | 'changes-requested',
  ) {
    if (!selectedDoc) return;
    const note = stageComments[stage].trim();
    if (status === 'changes-requested' && !note) {
      const msg = 'Add a short comment explaining what should change before requesting edits.';
      setActionError(msg);
      toast.warning(msg);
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
    setRequestingStage(null);
    setActionError('');
    const stageLabel = SUBMISSION_REVIEW_STAGES.find((s) => s.id === stage)?.label ?? stage;
    const stageMsg =
      status === 'approved'
        ? `${stageLabel} approved for "${selectedDoc.title}".`
        : `${stageLabel} requested changes on "${selectedDoc.title}".`;
    setActionNotice(stageMsg);
    if (status === 'approved') toast.success(stageMsg);
    else toast.warning(stageMsg);
  }

  function handleAddComment() {
    if (!selectedDoc) return;
    const text = commentInput.trim();
    if (!text) return;
    const entry: SubmissionDocumentComment = {
      id: `cmt_${Date.now().toString(36)}`,
      authorName: currentUserLabel || 'Team member',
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
      const msg = `Downloaded "${doc.title}" as PDF.`;
      setActionNotice(msg);
      toast.success(msg);
    } catch (err) {
      const msg = err instanceof Error ? `PDF export failed: ${err.message}` : 'PDF export failed.';
      setActionError(msg);
      toast.error(msg);
    } finally {
      setExportingKey(null);
    }
  }

  function handleDownloadMd(doc: SubmissionDocument) {
    setActionError('');
    exportSubmissionDocMarkdown(doc, packageMeta);
    const msg = `Downloaded "${doc.title}" as Markdown.`;
    setActionNotice(msg);
    toast.success(msg);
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
        const msg = approvedOnlyExport
          ? 'No fully approved documents are ready yet. Approve documents in the Approve tab or switch to include drafts.'
          : 'No documents are selected for export.';
        setActionError(msg);
        toast.warning(msg);
      } else {
        const msg = `Downloaded ${result.exportedCount} document(s) + index in ${result.filename}.`;
        setActionNotice(msg);
        toast.success(msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? `ZIP export failed: ${err.message}` : 'ZIP export failed.';
      setActionError(msg);
      toast.error(msg);
    } finally {
      setExportingKey(null);
    }
  }

  async function handleDownloadCombinedPdf() {
    setActionError('');
    setExportingKey('combined-pdf');
    try {
      const result = await exportCombinedSubmissionPdf(docs, packageMeta, {
        approvedOnly: approvedOnlyExport,
      });
      if (result.exportedCount === 0) {
        const msg = approvedOnlyExport
          ? 'No fully approved documents yet. Approve them first or switch to "Include drafts".'
          : 'No documents are selected for download.';
        setActionError(msg);
        toast.warning(msg);
      } else {
        const msg = `Downloaded ${result.exportedCount} document(s) combined in ${result.filename}.`;
        setActionNotice(msg);
        toast.success(msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? `Combined PDF failed: ${err.message}` : 'Combined PDF export failed.';
      setActionError(msg);
      toast.error(msg);
    } finally {
      setExportingKey(null);
    }
  }

  function handleDownloadCombinedMd() {
    setActionError('');
    const result = exportCombinedSubmissionMarkdown(docs, packageMeta, {
      approvedOnly: approvedOnlyExport,
    });
    if (result.exportedCount === 0) {
      const msg = approvedOnlyExport
        ? 'No fully approved documents yet. Approve them first or switch to "Include drafts".'
        : 'No documents are selected for download.';
      setActionError(msg);
      toast.warning(msg);
    } else {
      const msg = `Downloaded ${result.exportedCount} document(s) combined in ${result.filename}.`;
      setActionNotice(msg);
      toast.success(msg);
    }
  }

  async function handleAiEditSubmit(customInstruction?: string) {
    if (!selectedDoc || aiEditBusy) return;
    const instruction = (customInstruction ?? aiEditInput).trim();
    if (!instruction) return;

    const currentHistory = aiEditHistory[selectedDoc.type] ?? [];
    setAiEditBusy(true);
    setActionError('');
    setAiEditInput('');
    setAiEditBackup(editorText);
    setAiEditHistory((prev) => ({
      ...prev,
      [selectedDoc.type]: [...currentHistory, { role: 'user', content: instruction }],
    }));

    try {
      const res = await apiRequestJson<{
        revisedContent: string;
        summary: string;
        analysisMode: 'gemini-live' | 'deterministic-fallback';
      }>('/api/solutions/submission-documents/revise', {
        method: 'POST',
        body: JSON.stringify({
          docType: selectedDoc.type,
          docTitle: selectedDoc.title,
          currentContent: editorText || selectedDoc.content,
          instruction,
          history: currentHistory.slice(-4),
          sourceType: draft.workflowSourceType || 'rfp',
          title: draft.title,
          organization: draft.customerName || '',
          reference: draft.linkedOpportunityRef || undefined,
          branchId: draft.targetBranchId || undefined,
          items: draft.items.map((it) => ({
            productId: it.productId,
            quantity: it.quantity,
            groupName: it.groupName,
            isOptional: it.isOptional,
          })),
          requirements: (draft.requirements ?? [])
            .filter((r) => r.reviewStatus !== 'rejected')
            .map((r) => ({
              code: r.requirementCode,
              title: r.title,
              specification: r.specification,
              mandatory: r.mandatory,
            })),
        }),
      });
      setEditorText(res.revisedContent);
      setViewMode('edit');
      setAiEditHistory((prev) => ({
        ...prev,
        [selectedDoc.type]: [
          ...(prev[selectedDoc.type] ?? []),
          { role: 'assistant', content: res.summary },
        ],
      }));
      toast.success('Updated draft — review and click Save Changes to keep it.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not edit document with AI.';
      setActionError(msg);
      toast.error(msg);
      setAiEditBackup(null);
    } finally {
      setAiEditBusy(false);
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
      {actionNotice && !actionError && (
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
                Bid documents
              </div>
              <p className="text-xs text-copy">
                Generate drafts from your selected products and confirmed checklist items.
              </p>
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
                      <span>~{estimateDocumentPages(doc.content)} page{estimateDocumentPages(doc.content) === 1 ? '' : 's'}</span>
                      <span>Updated {doc.updatedAt.slice(0, 10)}</span>
                      {doc.editedSinceApproval && (
                        <span className="font-semibold text-warning">Edited — needs approval</span>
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
                            setAiEditOpen(true);
                            onGoToStep('submission-review');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-brand hover:underline"
                        >
                          <Sparkles className="h-3 w-3" />
                          Edit with AI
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
            <PaginatedMarkdownPreview
              content={previewDoc.content}
              docKey={`gen-modal-${previewDoc.type}-${previewDoc.version}`}
            />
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
        <div className="rounded-xl border border-line bg-wash p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm font-bold text-ink">
              {summary.approved} of {summary.included} documents approved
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
                  {savingSolution ? 'Saving…' : 'Save'}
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
                  {savingToTender ? 'Saving…' : 'Save Back'}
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
        </div>

        {renderFeedback()}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Document Selector Rail */}
          <div className="lg:col-span-4 space-y-2">
            {docs.map((doc) => {
              const selected = selectedDoc?.type === doc.type;
              const badge = overallStatusMeta(getSubmissionDocOverallStatus(doc));
              const approvedCount = SUBMISSION_REVIEW_STAGES.filter(
                (st) => doc.reviews[st.id].status === 'approved',
              ).length;
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => {
                    setSelectedDocType(doc.type);
                    setEditorText(doc.content);
                    setRequestingStage(null);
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
                        {approvedCount}/3 signed off
                        {!doc.includedInPackage ? ' · Excluded' : ''}
                      </div>
                    </div>
                    <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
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
                    This document was edited after approval. Please re-approve below before downloading the final copy.
                  </span>
                </div>
              )}

              <div className="rounded-xl border border-line bg-surface overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-wash px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <h4 className="text-sm font-bold text-ink">{selectedDoc.title}</h4>
                    <StatusBadge tone={overallStatusMeta(activeOverall).tone}>
                      {overallStatusMeta(activeOverall).label}
                    </StatusBadge>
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
                          Save Changes
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="p-4 space-y-3">
                  {viewMode === 'preview' && (() => {
                    const docSections = extractDocumentSections(selectedDoc.content);
                    if (docSections.length < 4) return null;
                    return (
                      <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-wash px-3 py-2 text-xs">
                        <span className="mr-1 text-[11px] font-semibold text-muted">Sections:</span>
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
                    );
                  })()}
                  {viewMode === 'edit' ? (
                    <textarea
                      aria-label={`Edit ${selectedDoc.title}`}
                      value={editorText}
                      onChange={(e) => setEditorText(e.target.value)}
                      rows={16}
                      className="w-full rounded-lg border border-edge bg-wash px-3.5 py-3 text-xs leading-relaxed text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                    />
                  ) : (
                    <PaginatedMarkdownPreview
                      content={selectedDoc.content}
                      docKey={`review-${selectedDoc.type}-${selectedDoc.version}`}
                      scrollClassName="max-h-[480px] overflow-y-auto pr-1"
                    />
                  )}

                  {/* Inline AI Edit Assistant Chat */}
                  {canGenerateOrEdit && (
                    <div className="rounded-xl border border-brand/25 bg-brand-soft/40 p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setAiEditOpen((v) => !v)}
                          className="inline-flex items-center gap-1.5 text-xs font-bold text-brand-dark"
                        >
                          <Sparkles className="h-3.5 w-3.5 text-brand" />
                          Ask AI to Edit This Document
                        </button>
                        {aiEditBackup !== null && isDirty && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditorText(aiEditBackup);
                              setAiEditBackup(null);
                              toast.info('Undid the last AI edit.');
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-copy hover:text-ink hover:underline"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Undo AI edit
                          </button>
                        )}
                      </div>

                      {aiEditOpen && (
                        <>
                          <div className="flex flex-wrap gap-1.5">
                            {[
                              'Make this document precise and concise',
                              'Use a more formal tone',
                              'Improve clarity with bullet points',
                              'Add warranty & support section',
                            ].map((chip) => (
                              <button
                                key={chip}
                                type="button"
                                disabled={aiEditBusy}
                                onClick={() => void handleAiEditSubmit(chip)}
                                className="rounded-full border border-edge bg-surface px-2.5 py-1 text-[11px] font-medium text-copy transition-colors hover:border-brand hover:text-brand disabled:opacity-50"
                              >
                                {chip}
                              </button>
                            ))}
                          </div>

                          {(aiEditHistory[selectedDoc.type] ?? []).length > 0 && (
                            <div className="max-h-36 space-y-1.5 overflow-y-auto rounded-lg border border-line bg-surface/80 p-2.5">
                              {(aiEditHistory[selectedDoc.type] ?? []).map((entry, idx) => (
                                <div
                                  key={idx}
                                  className={`text-[11px] leading-relaxed ${
                                    entry.role === 'user'
                                      ? 'font-semibold text-brand-dark'
                                      : 'text-copy'
                                  }`}
                                >
                                  <span className="mr-1 uppercase tracking-wide text-[10px] text-muted">
                                    {entry.role === 'user' ? 'You:' : 'Assistant:'}
                                  </span>
                                  {entry.content}
                                </div>
                              ))}
                            </div>
                          )}

                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleAiEditSubmit();
                            }}
                            className="flex items-center gap-2"
                          >
                            <input
                              type="text"
                              value={aiEditInput}
                              onChange={(e) => setAiEditInput(e.target.value)}
                              disabled={aiEditBusy}
                              placeholder='e.g. "Make this document precise" or "Shorten the intro"'
                              className="min-w-0 flex-1 rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink placeholder:text-muted focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                            />
                            <button
                              type="submit"
                              disabled={aiEditBusy || !aiEditInput.trim()}
                              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
                            >
                              {aiEditBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Send className="h-3.5 w-3.5" />
                              )}
                              {aiEditBusy ? 'Editing…' : 'Apply'}
                            </button>
                          </form>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Clean 3-Stage Sign-offs */}
              <div className="rounded-xl border border-line bg-surface p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
                    <ShieldCheck className="h-4 w-4 text-brand" />
                    Approvals
                  </div>
                  <span className="text-[11px] text-muted tabular-nums">
                    {SUBMISSION_REVIEW_STAGES.filter((st) => selectedDoc.reviews[st.id].status === 'approved').length}/3 approved
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {SUBMISSION_REVIEW_STAGES.map((stage) => {
                    const rev = selectedDoc.reviews[stage.id];
                    const isApproved = rev.status === 'approved';
                    const needsEdits = rev.status === 'changes-requested';
                    const isRequesting = requestingStage === stage.id;

                    return (
                      <div
                        key={stage.id}
                        className={`flex flex-col justify-between gap-2.5 rounded-lg border p-3 ${
                          isApproved
                            ? 'border-success/35 bg-success-soft/40'
                            : needsEdits
                              ? 'border-danger/30 bg-danger-soft/40'
                              : 'border-line bg-wash'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-xs font-bold text-ink">
                              {stage.label.replace(/\s+Review$/, '')}
                            </span>
                            {isApproved ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-success-dark">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Done
                              </span>
                            ) : needsEdits ? (
                              <span className="text-[11px] font-semibold text-danger">Needs edits</span>
                            ) : (
                              <span className="text-[11px] text-muted">Pending</span>
                            )}
                          </div>
                          {rev.reviewerName && rev.reviewedAt && (
                            <p className="text-[10px] text-muted truncate">
                              {rev.reviewerName} · {rev.reviewedAt.slice(0, 10)}
                            </p>
                          )}
                          {rev.comment && (
                            <p className="rounded bg-surface px-2 py-1 text-[11px] text-copy border border-line">
                              {rev.comment}
                            </p>
                          )}
                        </div>

                        {canGenerateOrEdit && (
                          <div>
                            {isRequesting ? (
                              <div className="space-y-1.5">
                                <input
                                  type="text"
                                  autoFocus
                                  value={stageComments[stage.id]}
                                  onChange={(e) =>
                                    setStageComments((prev) => ({
                                      ...prev,
                                      [stage.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="Reason for edits…"
                                  className="w-full rounded-md border border-edge bg-surface px-2 py-1.5 text-[11px] text-ink focus:border-brand focus:outline-none"
                                />
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleStageDecision(stage.id, 'changes-requested')}
                                    className="flex-1 rounded-md bg-danger px-2 py-1 text-[11px] font-semibold text-white hover:opacity-90"
                                  >
                                    Send
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRequestingStage(null);
                                      setActionError('');
                                    }}
                                    className="rounded-md border border-edge bg-surface px-2 py-1 text-[11px] text-copy"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleStageDecision(stage.id, 'approved')}
                                  className={`inline-flex flex-1 items-center justify-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                                    isApproved
                                      ? 'border border-success/40 bg-surface text-success-dark hover:bg-success-soft'
                                      : 'bg-success text-white hover:bg-success-dark'
                                  }`}
                                >
                                  <Check className="h-3 w-3" />
                                  {isApproved ? 'Approved' : 'Approve'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRequestingStage(stage.id);
                                    setActionError('');
                                  }}
                                  className="text-[11px] font-medium text-muted hover:text-danger hover:underline whitespace-nowrap"
                                >
                                  Request edits
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Single Clean Notes Thread */}
              <div className="rounded-xl border border-line bg-surface p-4 space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
                  <MessageSquare className="h-4 w-4 text-brand" />
                  Notes ({selectedDoc.comments.length})
                </div>

                {selectedDoc.comments.length > 0 && (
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
                )}

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={commentInput}
                    onChange={(e) => setCommentInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddComment();
                    }}
                    placeholder="Add a note…"
                    className="flex-1 rounded-lg border border-edge bg-wash px-3 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddComment}
                    disabled={!commentInput.trim()}
                    className="rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
                  >
                    Post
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
              <h4 className="text-sm font-bold text-ink">Download All Documents</h4>
              <StatusBadge tone={summary.readyForFinalExport ? 'success' : 'warning'}>
                {summary.readyForFinalExport
                  ? 'All approved'
                  : `${summary.approved}/${summary.included} approved`}
              </StatusBadge>
            </div>
            <p className="text-xs text-muted">
              Downloads straight to your computer as one file — no print pop-ups.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={exportableDocs.length === 0}
              onClick={handleDownloadCombinedMd}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-semibold text-ink hover:bg-mist disabled:opacity-50"
            >
              <FileCode2 className="h-3.5 w-3.5" />
              Combined .md
            </button>
            <button
              type="button"
              disabled={exportingKey === 'combined-pdf' || exportableDocs.length === 0}
              onClick={() => void handleDownloadCombinedPdf()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-brand bg-surface px-3.5 py-2 text-xs font-semibold text-brand hover:bg-brand-soft disabled:opacity-50"
            >
              {exportingKey === 'combined-pdf' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              {exportingKey === 'combined-pdf'
                ? 'Combining…'
                : `All in 1 PDF (${exportableDocs.length})`}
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
                ? 'Preparing ZIP…'
                : `Download ZIP (${exportableDocs.length})`}
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1 border-t border-line pt-3">
          <div className="inline-flex rounded-lg border border-edge bg-surface p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setApprovedOnlyExport(true)}
              className={`rounded-md px-3 py-1 font-semibold transition-colors ${
                approvedOnlyExport ? 'bg-brand text-white' : 'text-copy hover:text-ink'
              }`}
            >
              Approved only
            </button>
            <button
              type="button"
              onClick={() => setApprovedOnlyExport(false)}
              className={`rounded-md px-3 py-1 font-semibold transition-colors ${
                !approvedOnlyExport ? 'bg-brand text-white' : 'text-copy hover:text-ink'
              }`}
            >
              Include drafts
            </button>
          </div>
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
                      ~{estimateDocumentPages(doc.content)} page{estimateDocumentPages(doc.content) === 1 ? '' : 's'} · Updated {doc.updatedAt.slice(0, 10)}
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
          <PaginatedMarkdownPreview
            content={previewDoc.content}
            docKey={`dl-modal-${previewDoc.type}-${previewDoc.version}`}
          />
        </DetailModal>
      )}
    </div>
  );
};
