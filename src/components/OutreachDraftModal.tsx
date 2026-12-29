import React, { useEffect, useState } from 'react';
import { Check, Copy, Mail, Send, Sparkles, X } from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import { StatusBadge, SystemNotice } from './ui/WorkspacePrimitives.tsx';

export type OutreachChannel = 'CRM Notification' | 'Email' | 'SMS' | 'WhatsApp';

interface OutreachResponse {
  status: string;
  sent: boolean;
  requiresHumanReview: boolean;
  customerId: string;
  channel: OutreachChannel;
  message: string;
  provenance?: {
    isSynthetic?: boolean;
    label?: string;
    source?: string;
  };
}

interface Props {
  open: boolean;
  onClose: () => void;
  customerId: string;
  customerName: string;
  defaultSku?: string;
  defaultQty?: number;
  defaultExpectedDate?: string;
  contextLabel?: string;
  onOpenAiWithPrompt?: (prompt: string) => void;
}

const CHANNELS: OutreachChannel[] = ['CRM Notification', 'Email', 'SMS', 'WhatsApp'];

export const OutreachDraftModal: React.FC<Props> = ({
  open,
  onClose,
  customerId,
  customerName,
  defaultSku = '',
  defaultQty,
  defaultExpectedDate = '',
  contextLabel,
  onOpenAiWithPrompt,
}) => {
  const [channel, setChannel] = useState<OutreachChannel>('CRM Notification');
  const [messageHint, setMessageHint] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<OutreachResponse | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) {
      setMessageHint('');
      setError('');
      setResult(null);
      setCopied(false);
    }
  }, [open, customerId, defaultSku, defaultQty, defaultExpectedDate]);

  if (!open) return null;

  async function handleGenerate(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError('');
    setResult(null);
    setCopied(false);

    const payload: Record<string, unknown> = {
      customerId,
      channel,
    };
    const trimmedSku = defaultSku.trim();
    if (trimmedSku) payload.consumableSku = trimmedSku;
    if (defaultQty && Number.isInteger(defaultQty) && defaultQty >= 1 && defaultQty <= 500) {
      payload.recommendedQty = defaultQty;
    }
    if (defaultExpectedDate.trim()) payload.expectedDate = defaultExpectedDate.trim();

    try {
      const response = await apiRequestJson<OutreachResponse>('/api/ai/outreach', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setResult(response);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to generate draft right now. Please try again.',
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleCopy() {
    if (!result?.message) return;
    try {
      await navigator.clipboard.writeText(result.message);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Clipboard unavailable — select and copy the draft message manually.');
    }
  }

  return (
    <div className="amu-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="outreach-draft-modal-title"
        className="w-full max-w-xl amu-section-band rounded-xl shadow-xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-edge px-5 py-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Mail className="h-4 w-4 text-brand" />
              <h2 id="outreach-draft-modal-title" className="text-base font-semibold text-ink">
                Draft Customer Outreach
              </h2>
              <StatusBadge tone="warning">Draft Only — Not Sent</StatusBadge>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {customerName}
              {contextLabel ? ` · ${contextLabel}` : ''}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close outreach draft modal"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-brand-soft hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleGenerate(e)} className="space-y-4 px-5 py-4">
          <p className="rounded-lg border border-warning/25 bg-warning-soft/70 px-3 py-2 text-xs text-warning">
            Draft only — nothing is sent automatically. You can review, edit, and copy it before sending.
          </p>

          <div className="space-y-3">
            <div>
              <label htmlFor="outreach-channel" className="mb-1 block text-xs font-medium text-slate-700">
                Channel
              </label>
              <select
                id="outreach-channel"
                value={channel}
                onChange={(e) => setChannel(e.target.value as OutreachChannel)}
                className="w-full rounded-md border border-edge bg-wash px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/15"
              >
                {CHANNELS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="outreach-goal" className="mb-1 block text-xs font-medium text-slate-700">
                What do you want to ask them? (optional)
              </label>
              <input
                id="outreach-goal"
                type="text"
                value={messageHint}
                onChange={(e) => setMessageHint(e.target.value)}
                placeholder={
                  defaultSku
                    ? `e.g. "Are you looking for ${defaultSku} or need a fresh option this month?"`
                    : 'e.g. "Are you looking for new office equipment or a refill soon?"'
                }
                className="w-full rounded-md border border-edge bg-wash px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/15"
              />
            </div>
          </div>

          {error && <SystemNotice tone="error" title="Could not generate draft">{error}</SystemNotice>}

          {result && (
            <div className="space-y-2 rounded-lg border border-edge bg-line p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone="warning">{result.status}</StatusBadge>
                  <StatusBadge tone="info">{result.channel}</StatusBadge>
                  {result.provenance?.label && (
                    <span className="text-[11px] text-slate-500">
                      Source: {result.provenance.label}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex items-center gap-1 rounded border border-edge bg-wash px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-brand-soft"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-success-dark" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy Draft'}
                </button>
              </div>
              <pre className="whitespace-pre-wrap rounded border border-edge bg-wash p-3 font-sans text-xs leading-relaxed text-slate-800">
                {result.message}
              </pre>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <div>
              {onOpenAiWithPrompt && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAiWithPrompt(
                      `Write a warm, human, conversational ${channel} message to ${customerName} — like a helpful salesperson checking in (for example: "Are you looking for..." or "Would you like us to put together an option for...").${
                        messageHint.trim() ? ` Focus on: ${messageHint.trim()}.` : ''
                      }${defaultSku ? ` Relevant product: ${defaultSku}.` : ''} Do not sound robotic and do not claim it will be sent automatically.`,
                    );
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-brand hover:underline"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Refine in Ask AMU
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-md border border-edge bg-wash px-3 py-2 text-xs font-medium text-slate-700 hover:bg-brand-soft"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3.5 py-2 text-xs font-medium text-white hover:bg-brand-dark disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                {loading ? 'Generating…' : 'Generate Draft'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
