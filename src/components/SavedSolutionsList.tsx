import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import { PaginationControls } from './ui/WorkspacePrimitives.tsx';
import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Copy,
  FolderOpen,
  Pencil,
  Search,
  Trash2,
} from 'lucide-react';
import {
  computeSolutionConfigFingerprint,
  type SolutionDraft,
} from '../engines/productIntelligence.ts';
import type { AdvisoryDraftRecord } from '../types/enterprise.ts';
import { toPlainComplianceLabel } from './ui/ProvenanceLabel.tsx';
import { StatusBadge } from './ui/WorkspacePrimitives.tsx';

export type SavedSolutionTargetStage =
  | 'start'
  | 'requirements'
  | 'products'
  | 'groups'
  | 'compliance'
  | 'review'
  | 'quotation'
  | 'context'
  | 'compatibility';

export interface SavedSolutionsListProps {
  records: AdvisoryDraftRecord[];
  activeSolutionId?: string;
  currentUserLabel?: string;
  branchNameById?: Map<string, string>;
  inactivityThresholdDays?: number;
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
  groupCount: number;
  compatibilityStatus: string;
  complianceStatus: string;
  reviewStatus: string;
  lifecycleState: 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
  isOutdated: boolean;
  isInactiveCandidate: boolean;
  canDelete: boolean;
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
  inactivityThresholdDays = 90,
  onOpen,
  onDuplicate,
  onArchive,
  onRestore,
  onDelete,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [lifecycleFilter, setLifecycleFilter] = useState<'active' | 'archived' | 'all'>('active');
  const [compatFilter, setCompatFilter] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<'updated' | 'created' | 'name'>('updated');
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const parsedRows = useMemo<ParsedSolutionRow[]>(() => {
    const nowMs = Date.now();
    const inactivityMs = inactivityThresholdDays * 24 * 60 * 60 * 1000;
    return records.map((record) => {
      let parsed: Partial<SolutionDraft> = {};
      try {
        parsed = JSON.parse(record.payloadJson) as Partial<SolutionDraft>;
      } catch {
        parsed = {};
      }
      const items = Array.isArray(parsed.items) ? parsed.items : [];
      const uniqueGroups = new Set(
        items.map((item) => item.groupName || 'Core Infrastructure'),
      );
      const declaredGroups = Array.isArray(parsed.groups) ? parsed.groups.length : 0;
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
      const updatedMs = new Date(updatedAt).getTime();
      const isInactiveCandidate =
        lifecycleState === 'active' &&
        Number.isFinite(updatedMs) &&
        nowMs - updatedMs >= inactivityMs;

      const hasApprovedAssessment = reviewStatus.toLowerCase() === 'approved';
      const canDelete = !hasApprovedAssessment;

      return {
        record,
        title: parsed.title || record.title || 'Untitled Solution Draft',
        customerName: parsed.customerName || 'Not provided',
        ownerName: parsed.ownerName || currentUserLabel,
        branchId: parsed.targetBranchId || record.branchId || '—',
        productCount: items.length,
        groupCount: Math.max(uniqueGroups.size, items.length > 0 ? 1 : 0, declaredGroups > 0 && items.length === 0 ? declaredGroups : 0),
        compatibilityStatus: parsed.lastValidation?.overallStatus || 'Not checked',
        complianceStatus: parsed.lastComplianceSummary?.overallStatus || 'Not checked',
        reviewStatus,
        lifecycleState,
        createdAt,
        updatedAt,
        isOutdated: validationOutdated || complianceOutdated,
        isInactiveCandidate,
        canDelete,
      };
    });
  }, [records, currentUserLabel, inactivityThresholdDays]);

  const counts = useMemo(() => {
    const active = parsedRows.filter((r) => r.lifecycleState === 'active').length;
    const archived = parsedRows.filter((r) => r.lifecycleState === 'archived').length;
    return { active, archived, all: parsedRows.length };
  }, [parsedRows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return parsedRows
      .filter((row) => {
        if (lifecycleFilter !== 'all' && row.lifecycleState !== lifecycleFilter) return false;
        if (compatFilter !== 'ALL' && row.compatibilityStatus !== compatFilter) return false;
        if (!q) return true;
        return `${row.title} ${row.customerName} ${row.ownerName} ${row.branchId}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        if (sortBy === 'name') return a.title.localeCompare(b.title);
        if (sortBy === 'created') return (b.createdAt || '').localeCompare(a.createdAt || '');
        return (b.updatedAt || '').localeCompare(a.updatedAt || '');
      });
  }, [parsedRows, searchQuery, lifecycleFilter, compatFilter, sortBy]);
  const savedPage = usePaginatedItems(filteredRows, 6);

  return (
    <div className="amu-section-band rounded-xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-ink">
            Saved Solutions ({counts.active} active · {counts.archived} archived)
          </h3>
        </div>
        <div className="inline-flex rounded-lg border border-edge bg-mist p-0.5 text-xs">
          {(['active', 'archived', 'all'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setLifecycleFilter(tab)}
              className={`rounded-md px-2.5 py-1 font-medium capitalize transition-colors ${
                lifecycleFilter === tab
                  ? 'bg-surface text-ink shadow-xs'
                  : 'text-slate-600 hover:text-ink'
              }`}
            >
              {tab} ({counts[tab]})
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by solution name, customer, owner, or branch…"
            className="w-full rounded-lg border border-edge bg-surface pl-8 pr-3 py-1.5 text-xs"
          />
        </div>
        <select
          aria-label="Filter by compatibility result"
          value={compatFilter}
          onChange={(e) => setCompatFilter(e.target.value)}
          className="rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs"
        >
          <option value="ALL">All compatibility results</option>
          <option value="Compatible">Compatible</option>
          <option value="Requires Manual Verification">Requires Manual Verification</option>
          <option value="Incomplete Information">Incomplete Information</option>
          <option value="Incompatible">Incompatible</option>
          <option value="Not checked">Not checked</option>
        </select>
        <select
          aria-label="Sort saved solutions"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as 'updated' | 'created' | 'name')}
          className="rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs"
        >
          <option value="updated">Sort: Last activity</option>
          <option value="created">Sort: Created date</option>
          <option value="name">Sort: Name (A–Z)</option>
        </select>
      </div>

      {filteredRows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-edge bg-surface/60 p-6 text-center text-xs text-slate-500">
          No saved solutions match the current filters.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="solution-table w-full text-left text-xs">
            <thead className="bg-brand-soft text-brand-dark">
              <tr>
                <th className="px-3 py-2">Solution</th>
                <th className="px-3 py-2">Compatibility</th>
                <th className="px-3 py-2">Compliance</th>
                <th className="px-3 py-2">Updated</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {savedPage.pageItems.map((row) => {
                const isActive = activeSolutionId === row.record.id;
                const branchLabel = branchNameById?.get(row.branchId) || row.branchId;
                return (
                  <tr
                    key={row.record.id}
                    className={`align-top ${isActive ? 'bg-brand-soft/60' : 'hover:bg-slate-50/70'}`}
                  >
                    <td className="px-3 py-2.5 min-w-[180px]">
                      <div className="font-semibold text-ink flex flex-wrap items-center gap-1.5">
                        <span>{row.title}</span>
                        {isActive && <StatusBadge tone="info">Open</StatusBadge>}
                        {row.lifecycleState === 'archived' && (
                          <StatusBadge tone="neutral">Archived</StatusBadge>
                        )}
                        {row.isOutdated && <StatusBadge tone="warning">Outdated</StatusBadge>}
                      </div>
                      {row.isInactiveCandidate && (
                        <div className="mt-0.5 text-[10px] text-warning">
                          Inactive &gt; {inactivityThresholdDays}d — eligible to archive
                        </div>
                      )}
                      <div className="mt-1 text-copy">{row.customerName}</div>
                      <details className="mt-1 text-muted">
                        <summary className="cursor-pointer text-brand">Details</summary>
                        <p>{row.ownerName} &middot; {branchLabel}</p>
                        <p>Products {row.productCount} &middot; Groups {row.groupCount}</p>
                        <p>Created {formatShortDate(row.createdAt)}</p>
                      </details>
                    </td>
                    <td data-label="Compatibility" className="px-3 py-2.5 whitespace-nowrap">
                      <StatusBadge tone={statusTone(row.compatibilityStatus)}>
                        {toPlainComplianceLabel(row.compatibilityStatus)}
                      </StatusBadge>
                    </td>
                    <td data-label="Compliance" className="px-3 py-2.5">
                      <div className="flex flex-col items-start gap-1">
                        <StatusBadge tone={statusTone(row.complianceStatus)}>
                          {toPlainComplianceLabel(row.complianceStatus)}
                        </StatusBadge>
                        <span className="text-[10px] text-slate-500">
                          Review: {row.reviewStatus.replace(/-/g, ' ')}
                        </span>
                      </div>
                    </td>
                    <td data-label="Updated" className="px-3 py-2.5 whitespace-nowrap text-slate-600 tabular-nums">
                      {formatShortDate(row.updatedAt)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => onOpen(row.record, 'review')}
                          className="inline-flex items-center gap-1 rounded border border-edge bg-brand-soft px-2 py-1 text-[10px] font-semibold text-brand hover:bg-brand-soft"
                        >
                          <FolderOpen className="h-3 w-3" />
                          Open
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpen(row.record, 'start')}
                          className="inline-flex items-center gap-1 rounded border border-edge bg-surface px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Pencil className="h-3 w-3" />
                          Edit
                        </button>
                        <details>
                          <summary className="cursor-pointer rounded border border-edge px-2 py-1 font-medium text-brand">More</summary>
                          <div className="mt-2 flex flex-wrap justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => void onDuplicate(row.record)}
                          title="Copy solution"
                          className="inline-flex items-center gap-1 rounded border border-edge bg-surface px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Copy className="h-3 w-3" />
                          Duplicate
                        </button>
                        {row.lifecycleState === 'active' ? (
                          <button
                            type="button"
                            onClick={() => void onArchive(row.record)}
                            className="inline-flex items-center gap-1 rounded border border-warning/25 bg-warning-soft px-2 py-1 text-[10px] font-semibold text-warning hover:bg-warning-soft"
                          >
                            <Archive className="h-3 w-3" />
                            Archive
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void onRestore(row.record)}
                            className="inline-flex items-center gap-1 rounded border border-success/25 bg-success-soft px-2 py-1 text-[10px] font-semibold text-success-dark hover:bg-success-soft"
                          >
                            <ArchiveRestore className="h-3 w-3" />
                            Restore
                          </button>
                        )}
                        {row.canDelete ? (
                          pendingDeleteId === row.record.id ? (
                            <span className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setPendingDeleteId(null);
                                  void onDelete(row.record);
                                }}
                                className="rounded bg-red-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-red-700"
                              >
                                Confirm Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingDeleteId(null)}
                                className="rounded border border-slate-300 bg-surface px-1.5 py-1 text-[10px] text-slate-600"
                              >
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setPendingDeleteId(row.record.id)}
                              aria-label="Delete draft"
                              className="inline-flex items-center gap-1 rounded border border-danger/25 bg-surface px-1.5 py-1 text-[10px] font-semibold text-danger hover:bg-danger-soft"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )
                        ) : (
                          <span
                            title="Protected: Approved technical assessments cannot be deleted. Archive instead."
                            className="px-1.5 py-1 text-[10px] text-slate-400"
                          >
                            Protected
                          </span>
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
          {savedPage.pageCount > 1 && <PaginationControls {...savedPage} onPageChange={savedPage.setPage} label="solutions" />}
        </div>
      )}
    </div>
  );
};
