import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Circle,
  FileText,
  Plus,
  Sparkles,
} from 'lucide-react';
import type {
  AiWorkflowLaunchContext,
  CustomerInteractionRecord,
  CustomerInteractionType,
} from '../types/enterprise.ts';
import {
  createCustomerInteractionApi,
  listCustomerInteractionsApi,
  updateCustomerInteractionApi,
} from '../services/salesWorkflowApi.ts';

interface Props {
  customerId?: string;
  intakeId?: string;
  entityName: string;
  branchId: string;
  entityLabel?: string;
  compact?: boolean;
  onAnalyzeWithAi?: (summaryPrompt: string, context?: AiWorkflowLaunchContext) => void;
  onOpenQuotation?: () => void;
}

const INTERACTION_TYPE_LABELS: Record<CustomerInteractionType, string> = {
  conversation: 'Conversation',
  'meeting-note': 'Meeting note',
  requirement: 'Requirement',
  preference: 'Preference',
  'follow-up': 'Follow-up',
  'ai-summary': 'AI summary',
};

type FilterTab = 'all' | 'follow-ups' | 'notes';

export const CustomerInteractionsPanel: React.FC<Props> = ({
  customerId,
  intakeId,
  entityName,
  branchId,
  entityLabel = 'Customer',
  compact = false,
  onAnalyzeWithAi,
  onOpenQuotation,
}) => {
  const [records, setRecords] = useState<CustomerInteractionRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState<FilterTab>('all');

  const [type, setType] = useState<CustomerInteractionType>('meeting-note');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [followUpDueDate, setFollowUpDueDate] = useState('');

  const load = useCallback(async () => {
    if (!customerId && !intakeId) {
      setRecords([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await listCustomerInteractionsApi({ customerId, intakeId });
      setRecords(res.interactions ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load saved notes.');
    } finally {
      setLoading(false);
    }
  }, [customerId, intakeId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const res = await createCustomerInteractionApi({
        customerId,
        intakeId,
        branchId,
        type,
        title: title.trim(),
        content: content.trim(),
        followUpDueDate: followUpDueDate || undefined,
      });
      setRecords((prev) => [res.interaction, ...prev]);
      setTitle('');
      setContent('');
      setFollowUpDueDate('');
      setShowAddForm(false);
      if (followUpDueDate) {
        window.dispatchEvent(new CustomEvent('amu:notifications-updated'));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save note.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleFollowUp = async (rec: CustomerInteractionRecord) => {
    try {
      const res = await updateCustomerInteractionApi(rec.id, {
        followUpCompleted: !rec.followUpCompleted,
      });
      setRecords((prev) => prev.map((r) => (r.id === rec.id ? res.interaction : r)));
      window.dispatchEvent(new CustomEvent('amu:notifications-updated'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update follow-up.');
    }
  };

  const handleAnalyzeClick = () => {
    if (!onAnalyzeWithAi) return;
    const reqBullets = records
      .slice(0, 6)
      .map((r) => `[${r.type}] ${r.title}: ${r.content}`)
      .join(' | ');
    onAnalyzeWithAi(
      `Analyze the saved conversation history and requirements for ${entityName} (${entityLabel}) and recommend suitable catalog products, compatibility checks, and follow-up actions. Saved context: ${reqBullets || 'No notes recorded yet.'}`,
      {
        activeCustomerId: customerId,
        activeIntakeId: intakeId,
        label: `${entityName} (${entityLabel})`,
      },
    );
  };

  const visibleRecords = useMemo(() => {
    if (filter === 'all') return records;
    if (filter === 'follow-ups') {
      return records.filter((r) => r.type === 'follow-up' || Boolean(r.followUpDueDate));
    }
    return records.filter((r) => r.type !== 'follow-up' && !r.followUpDueDate);
  }, [records, filter]);

  return (
    <section className="overflow-hidden rounded-xl border border-line bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
        <div>
          <h4 className="text-sm font-semibold text-ink">Notes &amp; Follow-ups</h4>
          <p className="mt-0.5 text-xs text-muted">
            Meeting summaries, requirements, and reminders for {entityName}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!compact && (
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className={
                showAddForm
                  ? 'inline-flex items-center gap-1.5 rounded-md border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-copy transition-colors hover:bg-mist whitespace-nowrap'
                  : 'inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-brand-dark whitespace-nowrap'
              }
            >
              {showAddForm ? (
                'Cancel'
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5" />
                  Add Note
                </>
              )}
            </button>
          )}
          {onOpenQuotation && (
            <button
              type="button"
              onClick={onOpenQuotation}
              className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-copy transition-colors hover:bg-mist whitespace-nowrap"
            >
              <FileText className="h-3.5 w-3.5 text-muted" />
              Create Quote
            </button>
          )}
          {onAnalyzeWithAi && (
            <button
              type="button"
              onClick={handleAnalyzeClick}
              className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-copy transition-colors hover:bg-mist whitespace-nowrap"
            >
              <Sparkles className="h-3.5 w-3.5 text-brand" />
              Ask AI
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="mx-5 mt-3 rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-xs text-danger">
          {error}
        </div>
      )}

      {showAddForm && (
        <form
          onSubmit={handleSave}
          className="space-y-3 border-b border-line bg-wash px-5 py-4"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-copy">Type</label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as CustomerInteractionType)}
                className="w-full rounded-md border border-edge bg-surface px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
              >
                <option value="meeting-note">Meeting note</option>
                <option value="conversation">Conversation</option>
                <option value="requirement">Requirement</option>
                <option value="preference">Preference</option>
                <option value="follow-up">Follow-up</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-copy">Title</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                maxLength={180}
                placeholder="e.g. Branch printer upgrade call"
                className="w-full rounded-md border border-edge bg-surface px-3 py-2 text-xs text-ink placeholder:text-quiet focus:border-brand focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-copy">Details</label>
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              required
              rows={3}
              maxLength={4000}
              placeholder="Write down key requests, delivery needs, or next steps..."
              className="w-full rounded-md border border-edge bg-surface px-3 py-2 text-xs text-ink placeholder:text-quiet focus:border-brand focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <label className="inline-flex items-center gap-2 text-xs text-copy">
                <span className="font-medium">Follow-up date</span>
                <input
                  type="date"
                  value={followUpDueDate}
                  onChange={(e) => setFollowUpDueDate(e.target.value)}
                  className="rounded-md border border-edge bg-surface px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
                />
              </label>
              <p className="text-[11px] text-muted">
                Adding a date sends a reminder to your notification bell.
              </p>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="rounded-md bg-brand px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-brand-dark disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save Note'}
            </button>
          </div>
        </form>
      )}

      {records.length >= 3 && (
        <div className="flex items-center gap-1 border-b border-mist px-5 py-2">
          {(
            [
              { id: 'all', label: `All (${records.length})` },
              {
                id: 'follow-ups',
                label: 'Follow-ups',
              },
              { id: 'notes', label: 'Notes' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={
                filter === tab.id
                  ? 'rounded-md bg-mist px-2.5 py-1 text-xs font-semibold text-ink whitespace-nowrap'
                  : 'rounded-md px-2.5 py-1 text-xs font-medium text-muted hover:bg-wash hover:text-ink whitespace-nowrap'
              }
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      <div className="divide-y divide-mist">
        {loading && (
          <p className="px-5 py-5 text-xs text-muted">Loading notes…</p>
        )}
        {!loading && visibleRecords.length === 0 && (
          <div className="px-5 py-7 text-center">
            <p className="text-xs font-medium text-copy">
              {records.length === 0
                ? 'No notes saved yet.'
                : 'No entries match this filter.'}
            </p>
            {!compact && records.length === 0 && !showAddForm && (
              <p className="mt-1 text-xs text-muted">
                Click <strong>Add Note</strong> to record a call, request, or follow-up reminder.
              </p>
            )}
          </div>
        )}
        {!loading &&
          visibleRecords.map((rec) => {
            const typeLabel = INTERACTION_TYPE_LABELS[rec.type] ?? rec.type;
            const isFollowUp = rec.type === 'follow-up' || Boolean(rec.followUpDueDate);
            return (
              <article key={rec.id} className="px-5 py-4 transition-colors hover:bg-wash/70">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h5 className="text-[13px] font-semibold text-ink">{rec.title}</h5>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                      <span>{typeLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {new Date(rec.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                  {isFollowUp && !compact && (
                    <button
                      type="button"
                      onClick={() => void handleToggleFollowUp(rec)}
                      className={
                        rec.followUpCompleted
                          ? 'inline-flex items-center gap-1.5 rounded-md border border-success/25 bg-success-soft px-2.5 py-1 text-[11px] font-medium text-success-dark hover:bg-success-soft whitespace-nowrap'
                          : 'inline-flex items-center gap-1.5 rounded-md border border-edge bg-surface px-2.5 py-1 text-[11px] font-medium text-copy hover:bg-mist whitespace-nowrap'
                      }
                    >
                      {rec.followUpCompleted ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Done
                        </>
                      ) : (
                        <>
                          <Circle className="h-3.5 w-3.5 text-quiet" />
                          Mark done
                        </>
                      )}
                    </button>
                  )}
                </div>
                <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-copy">
                  {rec.content}
                </p>
                {rec.followUpDueDate && (
                  <div className="mt-2.5 inline-flex items-center gap-1.5 text-[11px] text-muted tabular-nums">
                    <CalendarClock className="h-3.5 w-3.5 text-quiet" />
                    <span>Due {rec.followUpDueDate}</span>
                    {rec.followUpCompleted && compact && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-success-dark font-medium">Done</span>
                      </>
                    )}
                  </div>
                )}
              </article>
            );
          })}
      </div>
    </section>
  );
};
