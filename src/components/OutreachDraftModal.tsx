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
  const [sku, setSku] = useState(defaultSku);
  const [qty, setQty] = useState<string>(defaultQty ? String(defaultQty) : '');
  const [expectedDate, setExpectedDate] = useState(defaultExpectedDate);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<OutreachResponse | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) {
      setSku(defaultSku);
      setQty(defaultQty ? String(defaultQty) : '');
      setExpectedDate(defaultExpectedDate);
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
    const trimmedSku = sku.trim();
    if (trimmedSku) payload.consumableSku = trimmedSku;
    const parsedQty = Number(qty);
    if (qty.trim() && Number.isInteger(parsedQty) && parsedQty >= 1 && parsedQty <= 500) {
      payload.recommendedQty = parsedQty;
    } else if (qty.trim()) {
      setLoading(false);
      setError('Quantity must be a whole number between 1 and 500.');
      return;
    }
    if (expectedDate.trim()) payload.expectedDate = expectedDate.trim();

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
          : 'Unable to generate outreach draft. Check customer channel consent and permissions.',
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="outreach-draft-modal-title"
        className="w-full max-w-xl amu-section-band rounded-xl shadow-xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#bfd1ea] px-5 py-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Mail className="h-4 w-4 text-[#2563eb]" />
              <h2 id="outreach-draft-modal-title" className="text-base font-semibold text-[#0f2544]">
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
            className="rounded p-1 text-slate-400 hover:bg-[#dce8f8] hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleGenerate(e)} className="space-y-4 px-5 py-4">
          <SystemNotice tone="warning" title="Manual review required">
            Advisory draft only — NOT sent automatically. Review and send outside AMU / in Odoo 18.
            External channels (Email, SMS, WhatsApp) are server-blocked unless recorded customer consent exists.
          </SystemNotice>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="outreach-channel" className="mb-1 block text-xs font-medium text-slate-700">
                Channel
              </label>
              <select
                id="outreach-channel"
                value={channel}
                onChange={(e) => setChannel(e.target.value as OutreachChannel)}
                className="w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm focus:border-[#2563eb] focus:outline-none focus:ring-2 focus:ring-[#2563eb]/15"
              >
                {CHANNELS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="outreach-sku" className="mb-1 block text-xs font-medium text-slate-700">
                Product / Consumable SKU (optional)
              </label>
              <input
                id="outreach-sku"
                type="text"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="e.g. HP-89X-BLK"
                className="w-full rounded-md border border-[#b0c6e3] px-3 py-2 text-sm font-mono focus:border-[#2563eb] focus:outline-none focus:ring-2 focus:ring-[#2563eb]/15"
              />
            </div>
            <div>
              <label htmlFor="outreach-qty" className="mb-1 block text-xs font-medium text-slate-700">
                Suggested Quantity (optional, 1–500)
              </label>
              <input
                id="outreach-qty"
                type="number"
                min={1}
                max={500}
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                placeholder="Leave blank if unspecified"
                className="w-full rounded-md border border-[#b0c6e3] px-3 py-2 text-sm font-mono tabular-nums focus:border-[#2563eb] focus:outline-none focus:ring-2 focus:ring-[#2563eb]/15"
              />
            </div>
            <div>
              <label htmlFor="outreach-date" className="mb-1 block text-xs font-medium text-slate-700">
                Target / Expiry Date (optional)
              </label>
              <input
                id="outreach-date"
                type="date"
                value={expectedDate}
                onChange={(e) => setExpectedDate(e.target.value)}
                className="w-full rounded-md border border-[#b0c6e3] px-3 py-2 text-sm focus:border-[#2563eb] focus:outline-none focus:ring-2 focus:ring-[#2563eb]/15"
              />
            </div>
          </div>

          {error && <SystemNotice tone="error" title="Could not generate draft">{error}</SystemNotice>}

          {result && (
            <div className="space-y-2 rounded-lg border border-[#bfd1ea] bg-[#e6eef8] p-3.5">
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
                  className="inline-flex items-center gap-1 rounded border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-[#dce8f8]"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy Draft'}
                </button>
              </div>
              <pre className="whitespace-pre-wrap rounded border border-[#bfd1ea] bg-[#f1f5fb] p-3 font-sans text-xs leading-relaxed text-slate-800">
                {result.message}
              </pre>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#cad9ee] pt-3">
            <div>
              {onOpenAiWithPrompt && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAiWithPrompt(
                      `Help refine a polite, evidence-based ${channel} outreach draft for ${customerName}${sku ? ` regarding SKU ${sku}` : ''}${contextLabel ? ` (${contextLabel})` : ''}. Do not claim it will be sent automatically.`,
                    );
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563eb] hover:underline"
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
                className="rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-xs font-medium text-slate-700 hover:bg-blue-50"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#2563eb] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1d4ed8] disabled:opacity-50"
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
