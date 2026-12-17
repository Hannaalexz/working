import React, { useMemo, useState } from 'react';
import { Download, FileText, Info, Plus, Search, ShieldCheck, Sparkles, Trash2, X } from 'lucide-react';
import { calculateQuotationDeterministic } from '../engines/pricingAndAssets.ts';
import { apiRequestJson } from '../lib/firebase.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import {
  EnterpriseRole,
  PRODUCT_CATEGORIES,
  ROLE_PERMISSIONS,
  type FilteredProduct,
  type FilteredQuotation,
  type RolePermissions,
} from '../types/enterprise.ts';
import { exportQuotationPdf } from '../utils/exportReports.ts';
import { SystemNotice } from './ui/WorkspacePrimitives.tsx';

interface Props {
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions?: RolePermissions;
  branchFilter: string;
  onRefreshData: () => Promise<void>;
  onOpenAiWithPrompt: (prompt: string) => void;
}

export const SalesQuotationsView: React.FC<Props> = ({
  data,
  role,
  permissions,
  branchFilter,
  onOpenAiWithPrompt,
}) => {
  const [tab, setTab] = useState<'quotations' | 'builder' | 'catalog'>('quotations');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [compareIds, setCompareIds] = useState<string[]>([]);

  // Advisory Draft Builder state (local session only — never written to Firestore or Odoo)
  const [customerId, setCustomerId] = useState(() => data.customers[0]?.id || '');
  const [quoteBranchId, setQuoteBranchId] = useState(() => branchFilter || data.branches[0]?.id || '');
  const [discountPct, setDiscountPct] = useState<number>(5);
  const [deliveryFee, setDeliveryFee] = useState<number>(0);
  const [paymentTerms, setPaymentTerms] = useState('Net 30 Corporate PO');
  const [notes, setNotes] = useState('');
  const [lineItems, setLineItems] = useState<Array<{ productId: string; quantity: number }>>(() =>
    data.products[0] ? [{ productId: data.products[0].id, quantity: 2 }] : [],
  );
  const [sessionDrafts, setSessionDrafts] = useState<FilteredQuotation[]>([]);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [serverPolicyState, setServerPolicyState] = useState<{
    loading: boolean;
    ok?: boolean;
    message?: string;
  }>({ loading: false });
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const perms = permissions ?? ROLE_PERMISSIONS[role];
  const effectiveCustomerId = data.customers.some((c) => c.id === customerId)
    ? customerId
    : (data.customers[0]?.id || '');
  const effectiveBranchId = data.branches.some((b) => b.id === quoteBranchId)
    ? quoteBranchId
    : branchFilter && data.branches.some((b) => b.id === branchFilter)
      ? branchFilter
      : (data.branches[0]?.id || '');

  const filteredProducts = useMemo(() => {
    const q = search.toLowerCase();
    return data.products.filter((p) => {
      const matchCat = categoryFilter === 'all' || p.category === categoryFilter;
      const matchSearch =
        !q ||
        `${p.sku} ${p.name} ${p.brand} ${p.model} ${p.specsSummary}`.toLowerCase().includes(q);
      return matchCat && matchSearch;
    });
  }, [data.products, categoryFilter, search]);

  const comparedProducts = useMemo(
    () => data.products.filter((p) => compareIds.includes(p.id)),
    [data.products, compareIds],
  );

  const calc = useMemo(
    () =>
      calculateQuotationDeterministic(
        lineItems,
        data.products,
        data.inventory,
        effectiveBranchId,
        discountPct,
        deliveryFee,
      ),
    [lineItems, data.products, data.inventory, effectiveBranchId, discountPct, deliveryFee],
  );

  function getStockForProduct(productId: string): number {
    return data.inventory
      .filter((i) => i.productId === productId && (!branchFilter || i.branchId === branchFilter))
      .reduce((s, i) => s + Math.max(0, i.availableQty - i.committedQty), 0);
  }

  function addLineItem(prod?: FilteredProduct) {
    const target = prod ?? data.products[0];
    if (!target) return;
    setLineItems((prev) => {
      const existing = prev.find((l) => l.productId === target.id);
      if (existing) {
        return prev.map((l) =>
          l.productId === target.id ? { ...l, quantity: l.quantity + 1 } : l,
        );
      }
      return [...prev, { productId: target.id, quantity: 1 }];
    });
    setTab('builder');
  }

  function buildLocalDraftProposal(): FilteredQuotation | null {
    if (!perms.createQuotations) {
      setError(`Role ${role} is not permitted to prepare quotation drafts.`);
      return null;
    }
    const cust = data.customers.find((c) => c.id === effectiveCustomerId) ?? data.customers[0];
    if (!cust || calc.items.length === 0) {
      setError('Select a customer and at least one product line item.');
      return null;
    }
    const draftNumber = `DRAFT-${new Date().getFullYear()}-${String(sessionDrafts.length + 1).padStart(3, '0')}`;
    return {
      id: `session_draft_${Date.now()}`,
      quoteNumber: draftNumber,
      version: 1,
      customerId: cust.id,
      customerName: cust.name,
      branchId: effectiveBranchId,
      status: 'Draft',
      items: calc.items,
      subtotal: calc.subtotal,
      discountPct: calc.discountPct,
      taxAmount: calc.taxAmount,
      deliveryFee: calc.deliveryFee,
      totalAmount: calc.totalAmount,
      ...(perms.viewCostsAndMargins && calc.estimatedMarginPct !== undefined
        ? { estimatedMarginPct: calc.estimatedMarginPct }
        : {}),
      paymentTerms,
      notes:
        notes.trim() ||
        'Advisory Draft Proposal (Draft Only). Official quotation and pricing approval must be created in Odoo 18.',
      createdByUid: 'local_session',
    };
  }

  function handlePrepareLocalDraft() {
    setError('');
    setFeedback('');
    const draft = buildLocalDraftProposal();
    if (!draft) return;
    if (editingDraftId) {
      setSessionDrafts((prev) =>
        prev.map((existing) =>
          existing.id === editingDraftId
            ? { ...draft, id: existing.id, quoteNumber: existing.quoteNumber, version: existing.version + 1 }
            : existing,
        ),
      );
      setEditingDraftId(null);
      setFeedback(`Updated local session Draft Proposal ${draft.quoteNumber} (Draft Only).`);
      return;
    }
    setSessionDrafts((prev) => [draft, ...prev]);
    setFeedback(
      `Prepared local session Draft Proposal ${draft.quoteNumber} (Draft Only — not saved to Firestore or Odoo 18).`,
    );
  }

  function handleEditSessionDraft(draft: FilteredQuotation) {
    setEditingDraftId(draft.id);
    setCustomerId(draft.customerId);
    setQuoteBranchId(draft.branchId);
    setDiscountPct(draft.discountPct);
    setDeliveryFee(draft.deliveryFee ?? 0);
    setPaymentTerms(draft.paymentTerms ?? 'Net 30 Corporate PO');
    setNotes(draft.notes ?? '');
    setLineItems(draft.items.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
    })));
    setTab('builder');
    setFeedback(`Editing ${draft.quoteNumber}. Update the draft, then save it again as a local advisory proposal.`);
  }

  function handleDownloadCurrentDraftPdf() {
    setError('');
    const draft = buildLocalDraftProposal();
    if (!draft) return;
    exportQuotationPdf(draft, {
      isDraftProposal: true,
      isSynthetic: data.provenance?.isSynthetic,
    });
  }

  async function handleVerifyPricingOnServer() {
    if (!effectiveBranchId || lineItems.length === 0) return;
    setServerPolicyState({ loading: true });
    try {
      const payload = await apiRequestJson<{
        totalAmount: number;
        requiresApproval: boolean;
        approvalReasons: string[];
      }>('/api/pricing/calculate', {
        method: 'POST',
        body: JSON.stringify({
          requestedItems: lineItems.map((l) => ({ productId: l.productId, quantity: l.quantity })),
          branchId: effectiveBranchId,
          discountPct,
          deliveryFee,
        }),
      });
      const approvalNote = payload.requiresApproval
        ? `Approval required: ${payload.approvalReasons.join('; ')}`
        : 'Within discount & margin policy.';
      setServerPolicyState({
        loading: false,
        ok: true,
        message: `Server pricing verified ($${payload.totalAmount.toLocaleString()}). ${approvalNote}`,
      });
    } catch (err) {
      setServerPolicyState({
        loading: false,
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to verify pricing policy on server.',
      });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Sales, Product Intelligence &amp; Quotation Assistant
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Catalog specifications, compatibility checks, advisory draft calculation, and read-only quotation snapshots.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            {(
              [
                ['quotations', `Quotations (${data.quotations.length})`],
                ['builder', 'Draft Proposal Builder'],
                ['catalog', `Product Catalog (${data.products.length})`],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  tab === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() =>
              onOpenAiWithPrompt(
                'Recommend a multifunction printer with duplex and network connectivity for a bank branch handling 10,000 pages monthly and prepare a quotation draft.',
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" />
            AI Quote Copilot
          </button>
        </div>
      </div>

      <div className="px-4 py-2.5 bg-slate-100 border border-slate-200 rounded-md text-xs text-slate-700 flex items-center gap-2">
        <Info className="w-4 h-4 text-slate-500 shrink-0" />
        <span>
          <strong>Draft &amp; Advisory Only:</strong> Prepared proposals stay in your local browser session for review/PDF export. Official quotations, discount approvals, and sales order conversions execute in <strong>Odoo 18</strong>.
        </span>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-3 bg-blue-50 border border-blue-200 rounded-md text-xs text-blue-900">
          {feedback}
        </div>
      )}

      {tab === 'quotations' && (
        <div className="space-y-6">
          {sessionDrafts.length > 0 && (
            <div className="bg-white border border-blue-200 rounded-lg p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Session Draft Proposals (Draft Only — Not Official Odoo Quotations)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Prepared in this browser session for internal review or Draft PDF export. Not persisted to Firestore or Odoo 18.
                  </p>
                </div>
              </div>
              <div className="divide-y divide-slate-100">
                {sessionDrafts.map((d) => (
                  <div key={d.id} className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900">
                        <span className="font-mono">{d.quoteNumber}</span> · {d.customerName}{' '}
                        <span className="ml-2 px-1.5 py-0.5 bg-blue-50 text-blue-700 border border-blue-200 rounded">
                          Draft Only
                        </span>
                      </div>
                      <div className="text-slate-600 mt-0.5">
                        {d.items.map((i) => `${i.quantity}× ${i.sku}`).join(' · ')} · Est. Total{' '}
                        <span className="font-mono font-semibold">${d.totalAmount.toLocaleString()}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleEditSessionDraft(d)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          exportQuotationPdf(d, {
                            isDraftProposal: true,
                            isSynthetic: data.provenance?.isSynthetic,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                      >
                        <Download className="w-3 h-3" />
                        Draft PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => setSessionDrafts((prev) => prev.filter((x) => x.id !== d.id))}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-500 hover:text-red-700"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Discard
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700">Quotation Pipeline Snapshot (Read-Only)</span>
              <span className="text-slate-500">Approvals &amp; conversions belong in Odoo 18</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="py-3 px-4 font-medium">Quote #</th>
                    <th className="py-3 px-3 font-medium">Customer</th>
                    <th className="py-3 px-3 font-medium">Items</th>
                    <th className="py-3 px-3 font-medium text-right">Discount</th>
                    <th className="py-3 px-3 font-medium text-right">Total</th>
                    <th className="py-3 px-3 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium text-right">Export / Odoo 18</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.quotations.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 px-4 text-center text-slate-500">
                        No quotations in the current branch scope.
                      </td>
                    </tr>
                  ) : (
                    data.quotations.map((q) => (
                      <tr key={q.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono font-semibold text-slate-900">
                          {q.quoteNumber} <span className="text-slate-400">v{q.version}</span>
                        </td>
                        <td className="py-3 px-3 font-medium text-slate-900">{q.customerName}</td>
                        <td className="py-3 px-3 text-slate-600">
                          {q.items.map((i) => `${i.quantity}× ${i.sku}`).join(' · ')}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">{q.discountPct}%</td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          ${q.totalAmount.toLocaleString()}
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`font-medium ${
                              q.status === 'Pending Approval'
                                ? 'text-amber-700'
                                : q.status === 'Converted' || q.status === 'Approved' || q.status === 'Accepted'
                                  ? 'text-emerald-700'
                                  : q.status === 'Rejected' || q.status === 'Expired'
                                    ? 'text-red-700'
                                    : 'text-blue-700'
                            }`}
                          >
                            {q.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              exportQuotationPdf(q, {
                                isDraftProposal: false,
                                isSynthetic: data.provenance?.isSynthetic,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                          >
                            <Download className="w-3 h-3" />
                            Snapshot PDF
                          </button>
                          <span className="text-slate-400">Manage in Odoo 18</span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'builder' && (
        <div className="space-y-4">
          {!perms.createQuotations && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900">
              Read-Only Permission Notice: Your role ({role}) can inspect catalog pricing and calculations, while preparing quotation drafts requires quotation creation permission.
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5 space-y-5">
              <h2 className="text-base font-semibold text-slate-900">
                Prepare Advisory Draft Proposal (Draft Only)
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Customer Account</label>
                  <select
                    value={effectiveCustomerId}
                    onChange={(e) => setCustomerId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  >
                    {data.customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.segment})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Fulfillment Branch</label>
                  <select
                    value={effectiveBranchId}
                    onChange={(e) => setQuoteBranchId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  >
                    {data.branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">Line Items</span>
                  <button
                    type="button"
                    onClick={() => addLineItem()}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Product Line
                  </button>
                </div>

                {lineItems.map((line, idx) => (
                  <div key={idx} className="flex items-center gap-3">
                    <select
                      value={line.productId}
                      onChange={(e) =>
                        setLineItems((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, productId: e.target.value } : l)),
                        )
                      }
                      className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-md"
                    >
                      {data.products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.sku} — {p.name} (${p.sellingPrice})
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={line.quantity}
                      onChange={(e) =>
                        setLineItems((prev) =>
                          prev.map((l, i) =>
                            i === idx ? { ...l, quantity: Math.max(1, Number(e.target.value) || 1) } : l,
                          ),
                        )
                      }
                      className="w-24 px-3 py-2 text-sm border border-slate-300 rounded-md font-mono tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => setLineItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-2 text-slate-400 hover:text-red-700"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Advisory Discount (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step={0.5}
                    value={discountPct}
                    onChange={(e) => setDiscountPct(Number(e.target.value) || 0)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Delivery Estimate ($)</label>
                  <input
                    type="number"
                    min={0}
                    value={deliveryFee}
                    onChange={(e) => setDeliveryFee(Number(e.target.value) || 0)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Payment Terms</label>
                  <input
                    type="text"
                    value={paymentTerms}
                    onChange={(e) => setPaymentTerms(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Commercial Notes &amp; Warranty Conditions</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Include delivery SLA, installation scope, or warranty conditions..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
            </div>

            {/* Advisory Pricing Summary & Policy Gate */}
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 self-start">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <FileText className="w-4 h-4 text-blue-700" />
                Advisory Pricing &amp; Policy Check
              </div>

              <div className="space-y-2 text-sm tabular-nums">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span className="font-mono">${calc.subtotal.toLocaleString()}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Discount ({calc.discountPct}%)</span>
                  <span className="font-mono text-red-700">-${calc.discountAmount.toLocaleString()}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Est. VAT (15%)</span>
                  <span className="font-mono">${calc.taxAmount.toLocaleString()}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Delivery</span>
                  <span className="font-mono">${calc.deliveryFee.toLocaleString()}</span>
                </div>
                <div className="pt-2 border-t border-slate-200 flex justify-between font-semibold text-slate-900 text-base">
                  <span>Estimated Draft Total</span>
                  <span className="font-mono">${calc.totalAmount.toLocaleString()}</span>
                </div>
                {perms.viewCostsAndMargins && calc.estimatedMarginPct !== undefined && (
                  <div className="flex justify-between text-xs text-slate-500 pt-1">
                    <span>Estimated Gross Margin</span>
                    <span className="font-mono">{calc.estimatedMarginPct}%</span>
                  </div>
                )}
              </div>

              {calc.stockWarnings.length > 0 && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-800 space-y-1">
                  {calc.stockWarnings.map((w, i) => (
                    <div key={i}>{w}</div>
                  ))}
                </div>
              )}

              {calc.requiresApproval && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700 space-y-1">
                  <div className="font-semibold text-slate-900">Odoo 18 Approval Required If Submitted:</div>
                  {calc.approvalReasons.map((r, i) => (
                    <div key={i}>· {r}</div>
                  ))}
                </div>
              )}

              <div className="space-y-2 pt-2">
                <button
                  type="button"
                  disabled={!perms.createQuotations || calc.items.length === 0 || serverPolicyState.loading}
                  onClick={() => void handleVerifyPricingOnServer()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md disabled:opacity-50"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {serverPolicyState.loading ? 'Validating Policy...' : 'Verify Policy & Margin on Server'}
                </button>
                {serverPolicyState.message && (
                  <SystemNotice tone={serverPolicyState.ok ? 'success' : 'error'}>
                    {serverPolicyState.message}
                  </SystemNotice>
                )}
                <button
                  type="button"
                  disabled={!perms.createQuotations || calc.items.length === 0}
                  onClick={handlePrepareLocalDraft}
                  className="w-full px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50"
                >
                  {editingDraftId ? 'Save Draft Changes (Session Only)' : 'Prepare Draft Proposal (Session Only)'}
                </button>
                <button
                  type="button"
                  disabled={!perms.createQuotations || calc.items.length === 0}
                  onClick={handleDownloadCurrentDraftPdf}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Draft Proposal PDF
                </button>
                <p className="text-[11px] text-slate-500">
                  Drafts are non-official. Issue official quotations and sales orders in Odoo 18.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'catalog' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by SKU, brand, model, duplex, network, or specs..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
              />
            </div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
            >
              <option value="all">All Categories</option>
              {PRODUCT_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          {comparedProducts.length >= 2 && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Side-by-Side Specification &amp; Compatibility Comparison</h3>
                <button
                  type="button"
                  onClick={() => setCompareIds([])}
                  className="text-xs text-slate-500 hover:text-slate-900"
                >
                  Clear Comparison
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                {comparedProducts.map((p) => (
                  <div key={p.id} className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1">
                    <div className="font-semibold text-slate-900">{p.name}</div>
                    <div className="font-mono text-slate-500">{p.sku} · ${p.sellingPrice.toLocaleString()}</div>
                    <div>Duty Cycle: {p.monthlyDutyCycle ? `${p.monthlyDutyCycle.toLocaleString()} pgs/mo` : 'N/A'}</div>
                    <div>Duplex: {p.duplex ? 'Yes' : 'No'} · Network: {p.networked ? 'Yes' : 'No'}</div>
                    <div>Warranty: {p.warrantyMonths} months</div>
                    {p.compatibleSkus && p.compatibleSkus.length > 0 && (
                      <div className="font-mono text-slate-600">Compat: {p.compatibleSkus.join(', ')}</div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {filteredProducts.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-6 text-xs text-slate-500 text-center">
              No catalog products match your current filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredProducts.map((p) => {
                const stock = getStockForProduct(p.id);
                const isCompared = compareIds.includes(p.id);
                async function handleVerifyPricingOnServer() {
    if (!effectiveBranchId || lineItems.length === 0) return;
    setServerPolicyState({ loading: true });
    try {
      const payload = await apiRequestJson<{
        totalAmount: number;
        requiresApproval: boolean;
        approvalReasons: string[];
      }>('/api/pricing/calculate', {
        method: 'POST',
        body: JSON.stringify({
          requestedItems: lineItems.map((l) => ({ productId: l.productId, quantity: l.quantity })),
          branchId: effectiveBranchId,
          discountPct,
          deliveryFee,
        }),
      });
      const approvalNote = payload.requiresApproval
        ? `Approval required: ${payload.approvalReasons.join('; ')}`
        : 'Within discount & margin policy.';
      setServerPolicyState({
        loading: false,
        ok: true,
        message: `Server pricing verified ($${payload.totalAmount.toLocaleString()}). ${approvalNote}`,
      });
    } catch (err) {
      setServerPolicyState({
        loading: false,
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to verify pricing policy on server.',
      });
    }
  }

  return (
                  <div key={p.id} className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between space-y-4">
                    <div className="space-y-2">
                      <div className="text-xs text-slate-500">
                        {p.brand} · {p.category} · <span className="font-mono">{p.sku}</span>
                      </div>
                      <h3 className="text-base font-semibold text-slate-900">{p.name}</h3>
                      <p className="text-xs text-slate-600 leading-relaxed">{p.specsSummary}</p>
                      {p.compatibleSkus && p.compatibleSkus.length > 0 && (
                        <div className="text-xs text-slate-500 font-mono">
                          Compatible: {p.compatibleSkus.join(', ')}
                        </div>
                      )}
                    </div>

                    <div className="pt-3 border-t border-slate-100 space-y-3">
                      <div className="flex items-baseline justify-between tabular-nums">
                        <div>
                          <span className="text-lg font-semibold font-mono text-slate-900">
                            ${p.sellingPrice.toLocaleString()}
                          </span>
                          {perms.viewCostsAndMargins && typeof p.costPrice === 'number' && (
                            <span className="ml-2 text-xs text-slate-500 font-mono">
                              Cost ${p.costPrice.toLocaleString()}
                            </span>
                          )}
                        </div>
                        <span className={`text-xs font-medium ${stock > 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                          {stock} in stock
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => addLineItem(p)}
                          className="flex-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                        >
                          Add to Draft
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setCompareIds((prev) =>
                              prev.includes(p.id)
                                ? prev.filter((id) => id !== p.id)
                                : prev.length < 3
                                  ? [...prev, p.id]
                                  : prev,
                            )
                          }
                          className={`px-3 py-1.5 text-xs font-medium rounded-md border ${
                            isCompared
                              ? 'bg-blue-50 border-blue-300 text-blue-700'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {isCompared ? 'Compared' : 'Compare'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
