import React, { useEffect } from 'react';
import {
  BookOpen,
  ExternalLink,
  FileText,
  Link2,
  Sparkles,
  X,
} from 'lucide-react';
import type { KnowledgeDoc } from '../types/enterprise.ts';
import { StatusBadge } from './ui/WorkspacePrimitives.tsx';

interface DocumentPreviewModalProps {
  doc: KnowledgeDoc | null;
  highlightPage?: number;
  onClose: () => void;
  onAskAboutDoc?: (doc: KnowledgeDoc) => void;
  onOpenInReferences?: (doc: KnowledgeDoc) => void;
}

function safeExternalUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : undefined;
}

export const DocumentPreviewModal: React.FC<DocumentPreviewModalProps> = ({
  doc,
  highlightPage,
  onClose,
  onAskAboutDoc,
  onOpenInReferences,
}) => {
  useEffect(() => {
    if (!doc) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [doc, onClose]);

  if (!doc) return null;

  const externalUrl = safeExternalUrl(doc.sourceUrl);
  const extractedSpecs = doc.extractedSpecs ?? [];
  const extractedReqs = doc.extractedRequirements ?? [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f2544]/40 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="amu-doc-preview-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[#b9cde8] bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#d4e2f3] bg-[#f4f8fd] px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <FileText className="h-4 w-4 shrink-0 text-[#1d4ed8]" />
              <h2
                id="amu-doc-preview-title"
                className="text-base font-bold leading-snug text-[#0f2544]"
              >
                {doc.title}
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
              <span>{doc.category}</span>
              {doc.manufacturer && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{doc.manufacturer}</span>
                </>
              )}
              {doc.version && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>v{doc.version}</span>
                </>
              )}
              {typeof doc.pageCount === 'number' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{doc.pageCount} page{doc.pageCount === 1 ? '' : 's'}</span>
                </>
              )}
              {highlightPage && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-[#1d4ed8]">Cited page {highlightPage}</span>
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close document preview"
            className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-[#e1ebf8] hover:text-[#0f2544]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-xs">
          {/* Status & Linked identifiers */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex flex-wrap items-center gap-2 text-slate-600">
              <StatusBadge
                tone={
                  doc.status === 'failed'
                    ? 'danger'
                    : doc.status === 'outdated'
                      ? 'warning'
                      : 'success'
                }
              >
                {doc.status === 'indexed'
                  ? 'Indexed'
                  : doc.status === 'outdated'
                    ? 'Outdated'
                    : doc.status === 'failed'
                      ? 'Needs review'
                      : doc.status || 'Available'}
              </StatusBadge>
              {doc.productSku && (
                <span className="font-mono text-[11px] text-[#173f7d]">
                  SKU: {doc.productSku}
                </span>
              )}
              {doc.model && (
                <span className="text-[11px] text-slate-600">Model: {doc.model}</span>
              )}
              {doc.linkedOpportunityRef && (
                <span className="font-mono text-[11px] text-amber-800">
                  Ref: {doc.linkedOpportunityRef}
                </span>
              )}
            </div>
            {doc.sourceFilename && (
              <span className="text-[11px] text-slate-500">File: {doc.sourceFilename}</span>
            )}
          </div>

          {doc.linkedSkus && doc.linkedSkus.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[#1e3e6b]">
                Linked product SKUs
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px] font-mono text-[#173f7d]">
                {doc.linkedSkus.map((sku) => (
                  <span
                    key={sku}
                    className="inline-flex items-center gap-1 rounded border border-[#d2e1f3] bg-[#f4f8fd] px-2 py-0.5"
                  >
                    <Link2 className="h-2.5 w-2.5" />
                    {sku}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Extracted Technical Specifications */}
          {extractedSpecs.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-xs font-bold text-[#0f2544]">
                Extracted technical specifications ({extractedSpecs.length})
              </h3>
              <div className="overflow-hidden rounded-lg border border-[#d2e1f3]">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr>
                      <th className="px-3 py-2 font-semibold">Specification</th>
                      <th className="px-3 py-2 font-semibold">Value</th>
                      <th className="px-3 py-2 text-right font-semibold">Source page</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e3ecf7]">
                    {extractedSpecs.map((spec, idx) => {
                      const highlighted = highlightPage && spec.pageNumber === highlightPage;
                      return (
                        <tr key={idx} className={highlighted ? 'bg-[#e8f0fe]' : undefined}>
                          <td className="px-3 py-2 font-medium text-[#0f2544]">{spec.key}</td>
                          <td className="px-3 py-2 text-slate-700">{spec.value}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-[#1d4ed8]">
                            p.{spec.pageNumber}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Extracted Customer Requirements (for RFPs/RFQs) */}
          {extractedReqs.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-xs font-bold text-[#0f2544]">
                Extracted requirements ({extractedReqs.length})
              </h3>
              <div className="overflow-hidden rounded-lg border border-[#d2e1f3]">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr>
                      <th className="px-3 py-2 font-semibold">Code</th>
                      <th className="px-3 py-2 font-semibold">Requirement</th>
                      <th className="px-3 py-2 font-semibold">Review</th>
                      <th className="px-3 py-2 text-right font-semibold">Page</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e3ecf7]">
                    {extractedReqs.map((req) => (
                      <tr key={req.id}>
                        <td className="whitespace-nowrap px-3 py-2 font-mono font-semibold text-[#1748a8]">
                          {req.requirementCode}
                        </td>
                        <td className="px-3 py-2 text-slate-700">{req.specification}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                          {req.reviewStatus === 'approved'
                            ? 'Approved'
                            : req.reviewStatus === 'edited'
                              ? 'Edited'
                              : req.reviewStatus === 'rejected'
                                ? 'Rejected'
                                : 'Pending review'}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-[#1d4ed8]">
                          p.{req.sourcePage}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Document content */}
          <section className="space-y-2">
            <h3 className="text-xs font-bold text-[#0f2544]">Document excerpt &amp; notes</h3>
            {doc.contentText ? (
              <div className="whitespace-pre-line rounded-lg border border-[#d2e1f3] bg-[#f8fbff] p-4 text-xs leading-relaxed text-slate-700">
                {doc.contentText}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-[#c7d7eb] bg-[#f8fbff] p-4 text-slate-500">
                No inline text preview is stored for this document.
                {externalUrl ? ' Open the original source link below.' : ' Use "Extract Document Information Again" or upload text to inspect its contents.'}
              </p>
            )}
          </section>

          <p className="text-[11px] leading-relaxed text-slate-500">
            AMU-managed reference document linked to business records by stable ID. Manufacturer documentation provides advisory technical evidence and does not override official Odoo 18 records.
          </p>
        </div>

        {/* Footer actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#d4e2f3] bg-[#f4f8fd] px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            {externalUrl && (
              <a
                href={externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#b4cae6] bg-white px-3 py-1.5 text-xs font-semibold text-[#173f7d] hover:bg-[#edf3fb]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open source URL
              </a>
            )}
            {onOpenInReferences && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenInReferences(doc);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#b4cae6] bg-white px-3 py-1.5 text-xs font-semibold text-[#173f7d] hover:bg-[#edf3fb]"
              >
                <BookOpen className="h-3.5 w-3.5" />
                Manage in References
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {onAskAboutDoc && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onAskAboutDoc(doc);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0ca678] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#098c65]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Ask AMU about this document
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#bfd1ea] bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
