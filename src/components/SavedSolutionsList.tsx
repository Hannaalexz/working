import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Copy,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Globe,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import {
  computeSolutionConfigFingerprint,
  type SolutionDraft,
} from '../engines/productIntelligence.ts';
import type { AdvisoryDraftRecord } from '../types/enterprise.ts';
import { toPlainComplianceLabel } from './ui/ProvenanceLabel.tsx';
import { PaginationControls, StatusBadge } from './ui/WorkspacePrimitives.tsx';

export type SavedSolutionTargetStage =
  | 'start'
  | 'requirements'
  | 'products'
  | 'groups'
  | 'compliance'
  | 'documents'
  | 'submission-review'
  | 'download'
  | 'review'
  | 'quotation'
  | 'context'
  | 'compatibility';

export type SolutionSourceTab = 'all' | 'rfp' | 'tender' | 'rfq';

export interface SavedSolutionsListProps {
  records: AdvisoryDraftRecord[];
  activeSolutionId?: string;
  currentUserLabel?: string;
  branchNameById?: Map<string, string>;
  inactivityThresholdDays?: number;
  initialSourceTab?: SolutionSourceTab;
  lockedSourceTab?: 'rfp' | 'tender' | 'rfq';
  onNewSolution?: () => void;
  newSolutionLabel?: string;
  onOpenOpportunities?: () => void;
  onOpen: (record: AdvisoryDraftRecord, targetStage?: SavedSolutionTargetStage) => void;
  onDuplicate: (record: AdvisoryDraftRecord) => void | Promise<void>;
  onArchive: (record: AdvisoryDraftRecord) => void | Promise<void>;
  onRestore: (record: AdvisoryDraftRecord) => void | Promise<void>;
  onDelete: (record: AdvisoryDraftRecord) => void | Promise<void>;
}

interface ParsedSolutionRow {
  record: AdvisoryDraftRecord;
  title: string;
  customerName: string;
  ownerName: string;
  branchId: string;
  productCount: number;
  docCount: number;
  sourceKind: 'rfp' | 'tender' | 'rfq';
  compatibilityStatus: string;
  complianceStatus: string;
  lifecycleState: 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
  isOutdated: boolean;
  canDelete: boolean;
}

function classifySourceKind(parsed: Partial<SolutionDraft>): 'rfp' | 'tender' | 'rfq' {
  if (parsed.workflowSourceType === 'tender' || parsed.linkedOpportunityId) {
    return 'tender';
  }
  if (parsed.workflowSourceType === 'rfp' || parsed.allowQuotation === false) {
    return 'rfp';
  }
  return 'rfq';
}

function sourceBadgeMeta(kind: 'rfp' | 'tender' | 'rfq'): {
  label: string;
  tone: 'info' | 'warning' | 'success' | 'neutral';
  icon: React.ReactNode;
} {
  switch (kind) {
    case 'tender':
      return {
        label: 'Website Tender',
        tone: 'info',
        icon: <Globe className="h-3 w-3 shrink-0" />,
      };
    case 'rfp':
      return {
        label: 'RFP Document',
        tone: 'neutral',
        icon: <FileText className="h-3 w-3 shrink-0" />,
      };
    default:
      return {
        label: 'Customer RFQ',
        tone: 'success',
        icon: <FileSpreadsheet className="h-3 w-3 shrink-0" />,
      };
  }
}

function formatShortDate(iso: string | undefined): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function statusTone(status: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  const lower = status.toLowerCase();
  if (lower === 'compatible' || lower === 'compliant' || lower === 'approved') return 'success';
  if (lower === 'incompatible' || lower === 'non-compliant' || lower === 'rejected') return 'danger';
  if (lower.includes('incomplete') || lower.includes('partial') || lower.includes('changes')) return 'warning';
  if (lower.includes('manual') || lower.includes('clarification') || lower.includes('pending')) return 'info';
  return 'neutral';
}

export const SavedSolutionsList: React.FC<SavedSolutionsListProps> = ({
  records,
  activeSolutionId,
  currentUserLabel = 'Current user',
  branchNameById,
  initialSourceTab = 'all',
  lockedSourceTab,
  onNewSolution,
  newSolutionLabel,
  onOpenOpportunities,
  onOpen,
  onDuplicate,
  onArchive,
  onRestore,
  onDelete,
}) => {
  const [sourceTab, setSourceTab] = useState<SolutionSourceTab>(lockedSourceTab ?? initialSourceTab);
  const effectiveSourceTab: SolutionSourceTab = lockedSourceTab ?? sourceTab;
  const [searchQuery, setSearchQuery] = useState('');
  const [lifecycleFilter, setLifecycleFilter] = useState<'active' | 'archived'>('active');
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const parsedRows = useMemo<ParsedSolutionRow[]>(() => {
    return records.map((record) => {
      let parsed: Partial<SolutionDraft> = {};
      try {
        parsed = JSON.parse(record.payloadJson) as Partial<SolutionDraft>;
      } catch {
        parsed = {};
      }
      const items = Array.isArray(parsed.items) ? parsed.items : [];
      const docs = Array.isArray(parsed.submissionDocuments) ? parsed.submissionDocuments : [];
      const currentFingerprint = computeSolutionConfigFingerprint({
        items,
        customerName: parsed.customerName,
        requirementsNotes: parsed.requirementsNotes,
        requireBackupPower: parsed.requireBackupPower,
        requireRackEnclosure: parsed.requireRackEnclosure,
      });
      const validationOutdated =
        Boolean(parsed.lastValidationFingerprint) &&
        parsed.lastValidationFingerprint !== currentFingerprint;
      const complianceOutdated =
        Boolean(parsed.lastComplianceSummary?.fingerprint) &&
        parsed.lastComplianceSummary!.fingerprint !== currentFingerprint;

      const toIso = (value: unknown): string => {
        if (typeof value === 'string') return value;
        if (value instanceof Date) return value.toISOString();
        if (value && typeof value === 'object') {
          const maybeTs = value as { toDate?: () => Date; seconds?: number };
          if (typeof maybeTs.toDate === 'function') return maybeTs.toDate().toISOString();
          if (typeof maybeTs.seconds === 'number') return new Date(maybeTs.seconds * 1000).toISOString();
        }
        return '';
      };
      const updatedAt = parsed.updatedAt || toIso(record.updatedAt) || toIso(record.createdAt);
      const createdAt = parsed.createdAt || toIso(record.createdAt) || updatedAt;
      const reviewStatus = parsed.lastComplianceSummary?.reviewStatus || 'Not reviewed';
      const lifecycleState: 'active' | 'archived' =
        parsed.lifecycleState === 'archived' ? 'archived' : 'active';
      const hasApprovedAssessment = reviewStatus.toLowerCase() === 'approved';

      return {
        record,
        title: parsed.title || record.title || 'Untitled Solution',
        customerName: parsed.customerName || '—',
        ownerName: parsed.ownerName || currentUserLabel,
        branchId: parsed.targetBranchId || record.branchId || '—',
        productCount: items.length,
        docCount: docs.length,
        sourceKind: classifySourceKind(parsed),
        compatibilityStatus: parsed.lastValidation?.overallStatus || 'Not checked',
        complianceStatus: parsed.lastComplianceSummary?.overallStatus || 'Not checked',
        lifecycleState,
        createdAt,
        updatedAt,
        isOutdated: validationOutdated || complianceOutdated,
        canDelete: !hasApprovedAssessment,
      };
    });
  }, [records, currentUserLabel]);

  const lifecycleRows = useMemo(
    () => parsedRows.filter((r) => r.lifecycleState === lifecycleFilter),
    [parsedRows, lifecycleFilter],
  );

  const tabCounts = useMemo(() => {
    const rfp = lifecycleRows.filter((r) => r.sourceKind === 'rfp').length;
    const tender = lifecycleRows.filter((r) => r.sourceKind === 'tender').length;
    const rfq = lifecycleRows.filter((r) => r.sourceKind === 'rfq').length;
    return { all: lifecycleRows.length, rfp, tender, rfq };
  }, [lifecycleRows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return lifecycleRows
      .filter((row) => {
        if (effectiveSourceTab !== 'all' && row.sourceKind !== effectiveSourceTab) return false;
        if (!q) return true;
        return `${row.title} ${row.customerName} ${row.ownerName} ${row.branchId}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }, [lifecycleRows, effectiveSourceTab, searchQuery]);

  const savedPage = usePaginatedItems(filteredRows, 8);

  const sourceTabs: Array<{ id: SolutionSourceTab; label: string; count: number; hint: string }> = [
    { id: 'rfp', label: 'RFP Solutions', count: tabCounts.rfp, hint: 'From uploaded RFP documents' },
    { id: 'tender', label: 'Website Tenders', count: tabCounts.tender, hint: 'From tender websites' },
    { id: 'rfq', label: 'RFQ Solutions', count: tabCounts.rfq, hint: 'Customer requests & ETB quotations' },
    { id: 'all', label: 'All Saved', count: tabCounts.all, hint: 'All solution types' },
  ];

  function resolveOpenStage(row: ParsedSolutionRow): SavedSolutionTargetStage {
    if (row.sourceKind === 'tender') return 'start';
    if (row.productCount === 0) return 'products';
    if (row.sourceKind === 'rfq') return 'review';
    if (row.docCount > 0) return 'submission-review';
    return 'compliance';
  }

  return (
    <div className="rounded-xl border border-line bg-surface p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-ink">
            {lockedSourceTab
              ? sourceTabs.find((t) => t.id === lockedSourceTab)?.label
              : 'Saved Solutions'}
            <span className="ml-1.5 text-xs font-normal text-muted tabular-nums">
              ({filteredRows.length})
            </span>
          </h3>
          <p className="text-xs text-muted">
            {sourceTabs.find((t) => t.id === effectiveSourceTab)?.hint}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-edge bg-mist p-0.5 text-xs">
            {(['active', 'archived'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setLifecycleFilter(tab)}
                className={`rounded-md px-3 py-1 font-medium capitalize transition-colors ${
                  lifecycleFilter === tab
                    ? 'bg-surface text-ink shadow-xs'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
          {lockedSourceTab === 'tender' && onOpenOpportunities && (
            <button
              type="button"
              onClick={onOpenOpportunities}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-semibold text-copy hover:bg-mist"
            >
              <Globe className="h-3.5 w-3.5" />
              Pick from Opportunities
            </button>
          )}
          {onNewSolution && (
            <button
              type="button"
              onClick={onNewSolution}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
            >
              <Plus className="h-3.5 w-3.5" />
              {newSolutionLabel || 'New Solution'}
            </button>
          )}
        </div>
      </div>

      {/* Dedicated source tabs only when viewing all solution types together */}
      {!lockedSourceTab && (
        <div className="flex flex-wrap gap-1.5 border-b border-line pb-3" role="tablist" aria-label="Solution source tabs">
          {sourceTabs.map((tab) => {
            const active = effectiveSourceTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSourceTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-brand text-white'
                    : 'bg-wash text-copy hover:bg-mist hover:text-ink'
                }`}
              >
                <span>{tab.label}</span>
                <span className={`tabular-nums ${active ? 'text-white/85' : 'text-muted'}`}>
                  ({tab.count})
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Search only */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-muted" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={
            lockedSourceTab
              ? `Search ${sourceTabs.find((t) => t.id === lockedSourceTab)?.label.toLowerCase()} by name or customer…`
              : 'Search saved solutions by name or customer…'
          }
          className="w-full rounded-lg border border-edge bg-wash pl-9 pr-3 py-2 text-xs text-ink"
        />
      </div>

      {filteredRows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-edge bg-wash p-6 text-center text-xs text-muted">
          No {effectiveSourceTab === 'all' ? 'saved solutions' : sourceTabs.find((t) => t.id === effectiveSourceTab)?.label.toLowerCase()} found.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="solution-table w-full text-left text-xs">
            <thead className="bg-wash text-muted">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Solution</th>
                <th className="px-3 py-2.5 font-semibold">Source</th>
                <th className="px-3 py-2.5 font-semibold">Status</th>
                <th className="px-3 py-2.5 font-semibold">Updated</th>
                <th className="px-3 py-2.5 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {savedPage.pageItems.map((row) => {
                const isActive = activeSolutionId === row.record.id;
                const badge = sourceBadgeMeta(row.sourceKind);
                const branchLabel = branchNameById?.get(row.branchId) || row.branchId;
                return (
                  <tr
                    key={row.record.id}
                    className={`align-middle ${isActive ? 'bg-brand-soft/45' : 'hover:bg-wash/70'}`}
                  >
                    <td className="px-3 py-3 min-w-[200px]">
                      <div className="font-semibold text-ink flex flex-wrap items-center gap-1.5">
                        <span>{row.title}</span>
                        {row.isOutdated && <StatusBadge tone="warning">Changed</StatusBadge>}
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted">
                        {row.customerName !== '—' ? `${row.customerName} · ` : ''}
                        {row.productCount} item(s) · {branchLabel}
                      </div>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <StatusBadge tone={badge.tone}>
                        <span className="inline-flex items-center gap-1">
                          {badge.icon}
                          {badge.label}
                        </span>
                      </StatusBadge>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <StatusBadge
                        tone={statusTone(
                          row.sourceKind === 'rfq' ? row.compatibilityStatus : row.complianceStatus,
                        )}
                      >
                        {toPlainComplianceLabel(
                          row.sourceKind === 'rfq' ? row.compatibilityStatus : row.complianceStatus,
                        )}
                      </StatusBadge>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-muted tabular-nums">
                      {formatShortDate(row.updatedAt)}
                    </td>
                    <td className="px-3 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpen(row.record, resolveOpenStage(row))}
                          className="inline-flex items-center gap-1 rounded-md bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          Open
                        </button>
                        <details className="relative">
                          <summary className="cursor-pointer list-none rounded-md border border-edge bg-surface px-2 py-1.5 text-[11px] font-medium text-copy hover:bg-mist">
                            More
                          </summary>
                          <div className="mt-1.5 flex flex-wrap justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => void onDuplicate(row.record)}
                              className="inline-flex items-center gap-1 rounded border border-edge bg-surface px-2 py-1 text-[10px] font-semibold text-copy hover:bg-mist"
                            >
                              <Copy className="h-3 w-3" />
                              Duplicate
                            </button>
                            {row.lifecycleState === 'active' ? (
                              <button
                                type="button"
                                onClick={() => void onArchive(row.record)}
                                className="inline-flex items-center gap-1 rounded border border-warning/25 bg-warning-soft px-2 py-1 text-[10px] font-semibold text-warning"
                              >
                                <Archive className="h-3 w-3" />
                                Archive
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void onRestore(row.record)}
                                className="inline-flex items-center gap-1 rounded border border-success/25 bg-success-soft px-2 py-1 text-[10px] font-semibold text-success-dark"
                              >
                                <ArchiveRestore className="h-3 w-3" />
                                Restore
                              </button>
                            )}
                            {row.canDelete && (
                              pendingDeleteId === row.record.id ? (
                                <span className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPendingDeleteId(null);
                                      void onDelete(row.record);
                                    }}
                                    className="rounded bg-danger px-2 py-1 text-[10px] font-semibold text-white"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setPendingDeleteId(null)}
                                    className="rounded border border-edge bg-surface px-1.5 py-1 text-[10px] text-copy"
                                  >
                                    Cancel
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setPendingDeleteId(row.record.id)}
                                  aria-label="Delete solution"
                                  className="inline-flex items-center gap-1 rounded border border-danger/25 bg-surface px-1.5 py-1 text-[10px] font-semibold text-danger hover:bg-danger-soft"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )
                            )}
                          </div>
                        </details>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {savedPage.pageCount > 1 && (
            <PaginationControls {...savedPage} onPageChange={savedPage.setPage} label="solutions" />
          )}
        </div>
      )}
    </div>
  );
};
