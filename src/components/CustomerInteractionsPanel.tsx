import React, { useCallback, useEffect, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Circle,
  MessageSquarePlus,
  Sparkles,
  FileText,
} from 'lucide-react';
import { ACTIONS } from '../lib/terminology.ts';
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
import { StatusBadge, type BadgeTone } from './ui/WorkspacePrimitives.tsx';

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

const INTERACTION_TYPE_META: Record<
  CustomerInteractionType,
  { label: string; tone: BadgeTone }
> = {
  conversation: { label: 'Conversation', tone: 'info' },
  'meeting-note': { label: 'Meeting Note', tone: 'neutral' },
  requirement: { label: 'Requirement', tone: 'success' },
  preference: { label: 'Preference', tone: 'neutral' },
  'follow-up': { label: 'Follow-up', tone: 'warning' },
  'ai-summary': { label: 'AI Summary', tone: 'info' },
};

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

  const [type, setType] = useState<CustomerInteractionType>('conversation');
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
      setError(err instanceof Error ? err.message : 'Unable to load AMU interaction history.');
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save record.');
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update follow-up.');
    }
  };

  const handleAnalyzeClick = () => {
    if (!onAnalyzeWithAi) return;
    const reqBullets = records
      .slice(0, 6)
      .map((r) => `[${r.type}] ${r.title}: ${r.content}`)
      .join(' | ');
    onAnalyzeWithAi(
      `Analyze the AMU conversation history and requirements for ${entityName} (${entityLabel}) and recommend suitable catalog products, compatibility checks, and follow-up actions. Saved context: ${reqBullets || 'No notes recorded yet.'}`,
      {
        activeCustomerId: customerId,
        activeIntakeId: intakeId,
        label: `${entityName} (${entityLabel})`,
      },
    );
  };

  return (
    <div className="amu-section-band rounded-xl">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#bfd1ea] px-4 py-3">
        <div>
          <h4 className="text-sm font-semibold text-[#0f2544]">
            AMU Conversations, Requirements & Follow-ups
          </h4>
          <p className="text-xs text-slate-500">
            Internal AMU context saved for {entityName} (not stored in Odoo 18).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!compact && (
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-blue-50"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              {showAddForm ? 'Cancel' : ACTIONS.addCustomerNoteOrReq}
            </button>
          )}
          {onAnalyzeWithAi && (
            <button
              type="button"
              onClick={handleAnalyzeClick}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#2563eb] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#1d4ed8]"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Analyze History with AMU
            </button>
          )}
          {onOpenQuotation && (
            <button
              type="button"
              onClick={onOpenQuotation}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#2563eb] bg-[#f4f8fd] px-2.5 py-1.5 text-xs font-medium text-[#2563eb] hover:bg-blue-50"
            >
              <FileText className="h-3.5 w-3.5" />
              Quotation Workspace
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="mx-4 mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      {showAddForm && (
        <form onSubmit={handleSave} className="space-y-3 border-b border-[#bfd1ea] bg-[#e6eef8] px-4 py-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Type</label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as CustomerInteractionType)}
                className="w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs text-slate-800"
              >
                <option value="conversation">Conversation</option>
                <option value="meeting-note">Meeting Note</option>
                <option value="requirement">Requirement</option>
                <option value="preference">Preference</option>
                <option value="follow-up">Follow-up Action</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">Summary Title</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                maxLength={180}
                placeholder="e.g. Needs 2 high-duty MFPs + UPS backup for Addis HQ"
                className="w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs text-slate-800"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Details</label>
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              required
              rows={3}
              maxLength={4000}
              placeholder="Capture meeting notes, technical requirements, delivery constraints, or preferred brands..."
              className="w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs text-slate-800"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-slate-700">Follow-up due:</label>
              <input
                type="date"
                value={followUpDueDate}
                onChange={(e) => setFollowUpDueDate(e.target.value)}
                className="rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2 py-1 text-xs text-slate-800"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="rounded-md bg-[#2563eb] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1d4ed8] disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save to AMU'}
            </button>
          </div>
        </form>
      )}

      <div className="divide-y divide-[#cad9ee]">
        {loading && (
          <p className="px-4 py-4 text-xs text-slate-500">Loading saved AMU records...</p>
        )}
        {!loading && records.length === 0 && (
          <p className="px-4 py-4 text-xs text-slate-500">
            No conversations, meeting notes, requirements, or follow-ups saved yet.
          </p>
        )}
        {!loading &&
          records.map((rec) => {
            const meta = INTERACTION_TYPE_META[rec.type] ?? { label: rec.type, tone: 'neutral' as BadgeTone };
            const isFollowUp = rec.type === 'follow-up' || Boolean(rec.followUpDueDate);
            return (
              <div key={rec.id} className="px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>
                    <span className="text-xs font-semibold text-[#0f2544]">{rec.title}</span>
                  </div>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    {new Date(rec.createdAt).toLocaleDateString()}
                  </span>
                </div>
                <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-slate-700">
                  {rec.content}
                </p>
                {isFollowUp && (
                  <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                    {rec.followUpDueDate && (
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <CalendarClock className="h-3.5 w-3.5 text-slate-400" />
                        Due {rec.followUpDueDate}
                      </span>
                    )}
                    {!compact && (
                      <button
                        type="button"
                        onClick={() => void handleToggleFollowUp(rec)}
                        className="inline-flex items-center gap-1 font-medium text-[#2563eb] hover:underline"
                      >
                        {rec.followUpCompleted ? (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                            Completed
                          </>
                        ) : (
                          <>
                            <Circle className="h-3.5 w-3.5 text-slate-400" />
                            Mark completed
                          </>
                        )}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
      </div>
    </div>
  );
};
