import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Download,
  Plus,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ACTION_HINTS, ACTIONS } from '../lib/terminology.ts';
import type {
  AiWorkflowLaunchContext,
  AmuQuotationDraft,
  CustomerIntakeRecord,
  FilteredCustomer,
  FilteredProduct,
  QuotationWorkflowStatus,
  SolutionQuotationHandoff,
} from '../types/enterprise.ts';
import {
  confirmQuotationDraftHandoffApi,
  createQuotationDraftApi,
  deleteQuotationDraftApi,
  listCustomerIntakesApi,
  listQuotationDraftsApi,
  updateQuotationDraftApi,
} from '../services/salesWorkflowApi.ts';
import { exportQuotationPdf } from '../utils/exportReports.ts';
import { CustomerInteractionsPanel } from './CustomerInteractionsPanel.tsx';
import { ProvenanceLabel, QuotationStageIndicator } from './ui/ProvenanceLabel.tsx';
import { StatusBadge, type BadgeTone } from './ui/WorkspacePrimitives.tsx';

interface Props {
  customers: FilteredCustomer[];
  products: FilteredProduct[];
  branchFilter: string;
  defaultBranchId: string;
  isSynthetic: boolean;
  canCreate: boolean;
  focusedCustomerId?: string;
  focusedIntakeId?: string;
  handoff?: SolutionQuotationHandoff | null;
  onClearFocusedCustomer?: () => void;
  onClearFocusedIntake?: () => void;
  onClearHandoff?: () => void;
  onOpenAiWithPrompt?: (prompt: string, context?: AiWorkflowLaunchContext) => void;
}

function statusBadgeTone(status: QuotationWorkflowStatus): BadgeTone {
  switch (status) {
    case 'Official Odoo Quotation':
      return 'success';
    case 'Handoff Queued (Odoo Pending)':
      return 'warning';
    case 'Pending Review':
      return 'info';
    default:
      return 'neutral';
  }
}

function formatMoney(value: number | null, currency: string): string {
  if (value === null || !Number.isFinite(value)) return 'Unavailable';
  const label = currency === 'ETB' ? 'ETB ' : '$';
  return `${label}${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

export const QuotationDraftsPanel: React.FC<Props> = ({
  customers,
  products,
  branchFilter,
  defaultBranchId,
  isSynthetic,
  canCreate,
  focusedCustomerId,
  focusedIntakeId,
  handoff,
  onClearFocusedCustomer,
  onClearFocusedIntake,
  onClearHandoff,
  onOpenAiWithPrompt,
}) => {
  const [drafts, setDrafts] = useState<AmuQuotationDraft[]>([]);
  const [intakes, setIntakes] = useState<CustomerIntakeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(null);
  const [showBuilder, setShowBuilder] = useState(false);

  // Builder state
  const [linkType, setLinkType] = useState<'customer' | 'intake'>('customer');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [selectedIntakeId, setSelectedIntakeId] = useState('');
  const [title, setTitle] = useState('');
  const [paymentTerms, setPaymentTerms] = useState('Review required');
  const [discountPct, setDiscountPct] = useState(0);
  const [deliveryFee, setDeliveryFee] = useState(0);
  const [requirementsSnapshot, setRequirementsSnapshot] = useState('');
  const [notes, setNotes] = useState('');
  const [builderLines, setBuilderLines] = useState<
    Array<{ productId: string; quantity: number; compatibilityNote?: string }>
  >([]);
  const [pickProductId, setPickProductId] = useState('');
  const [pickQty, setPickQty] = useState(1);
  const [saving, setSaving] = useState(false);

  // Edit active draft line items & commercial fields
  const [editingQty, setEditingQty] = useState<Record<string, number>>({});
  const [addExistingProductId, setAddExistingProductId] = useState('');
  const [showCommercialEditor, setShowCommercialEditor] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editPaymentTerms, setEditPaymentTerms] = useState('');
  const [editDiscountPct, setEditDiscountPct] = useState(0);
  const [editDeliveryFee, setEditDeliveryFee] = useState(0);
  const [editRequirements, setEditRequirements] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [updatingDraft, setUpdatingDraft] = useState(false);

  // Explicit Odoo handoff confirmation modal
  const [handoffDraft, setHandoffDraft] = useState<AmuQuotationDraft | null>(null);
  const [handoffAck, setHandoffAck] = useState(false);
  const [customerPrereqAck, setCustomerPrereqAck] = useState(false);
  const [submittingHandoff, setSubmittingHandoff] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dRes, iRes] = await Promise.all([
        listQuotationDraftsApi(),
        listCustomerIntakesApi(branchFilter).catch(() => ({ intakes: [], durable: true })),
      ]);
      const dList = dRes.drafts ?? [];
      setDrafts(dList);
      setIntakes(iRes.intakes ?? []);
      setSelectedDraftId((prev) => (prev && dList.some((d) => d.id === prev) ? prev : dList[0]?.id ?? null));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load server quotation drafts.');
    } finally {
      setLoading(false);
    }
  }, [branchFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  // Apply incoming focused customer/intake or Product Solution handoff
  useEffect(() => {
    if (focusedCustomerId) {
      setLinkType('customer');
      setSelectedCustomerId(focusedCustomerId);
      setShowBuilder(true);
      onClearFocusedCustomer?.();
    }
  }, [focusedCustomerId, onClearFocusedCustomer]);

  useEffect(() => {
    if (focusedIntakeId) {
      setLinkType('intake');
      setSelectedIntakeId(focusedIntakeId);
      const found = intakes.find((i) => i.id === focusedIntakeId);
      if (found?.requirementsSummary) {
        setRequirementsSnapshot(found.requirementsSummary);
      }
      setShowBuilder(true);
      onClearFocusedIntake?.();
    }
  }, [focusedIntakeId, intakes, onClearFocusedIntake]);

  useEffect(() => {
    if (handoff) {
      if (handoff.intakeId) {
        setLinkType('intake');
        setSelectedIntakeId(handoff.intakeId);
      } else if (handoff.customerId) {
        setLinkType('customer');
        setSelectedCustomerId(handoff.customerId);
      }
      setTitle(handoff.solutionTitle ? `Advisory Quote — ${handoff.solutionTitle}` : '');
      setRequirementsSnapshot(handoff.requirementsNotes || '');
      setNotes(`Compatibility: ${handoff.compatibilityStatus} — ${handoff.compatibilitySummary}`);
      setBuilderLines(
        handoff.items.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
          compatibilityNote: handoff.compatibilityStatus,
        })),
      );
      setShowBuilder(true);
      onClearHandoff?.();
    }
  }, [handoff, onClearHandoff]);

  const activeDraft = drafts.find((d) => d.id === selectedDraftId) ?? null;

  useEffect(() => {
    if (activeDraft) {
      const qMap: Record<string, number> = {};
      for (const line of activeDraft.lines) {
        qMap[line.productId] = line.quantity;
      }
      setEditingQty(qMap);
      setEditTitle(activeDraft.title);
      setEditPaymentTerms(activeDraft.paymentTerms);
      setEditDiscountPct(activeDraft.discountPct);
      setEditDeliveryFee(activeDraft.deliveryFee);
      setEditRequirements(activeDraft.requirementsSnapshot || '');
      setEditNotes(activeDraft.notes || '');
      setShowCommercialEditor(false);
    }
  }, [activeDraft]);

  const linkedCustomerEntity = useMemo(() => {
    if (linkType === 'customer') {
      const c = customers.find((x) => x.id === selectedCustomerId);
      return c ? { name: c.name, branchId: c.branchId } : null;
    }
    const i = intakes.find((x) => x.id === selectedIntakeId);
    return i ? { name: i.companyName, branchId: i.branchId, requirements: i.requirementsSummary } : null;
  }, [linkType, selectedCustomerId, selectedIntakeId, customers, intakes]);

  const handleAddBuilderLine = () => {
    const pid = pickProductId || products[0]?.id;
    if (!pid) return;
    setBuilderLines((prev) => {
      const existing = prev.find((l) => l.productId === pid);
      if (existing) {
        return prev.map((l) =>
          l.productId === pid ? { ...l, quantity: l.quantity + Math.max(1, pickQty) } : l,
        );
      }
      return [...prev, { productId: pid, quantity: Math.max(1, pickQty) }];
    });
    setPickQty(1);
  };

  const handleSaveNewDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (linkType === 'customer' && !selectedCustomerId) {
      setError('Select an existing customer to link this draft.');
      return;
    }
    if (linkType === 'intake' && !selectedIntakeId) {
      setError('Select an AMU customer intake to link this draft.');
      return;
    }
    if (builderLines.length === 0) {
      setError('Add at least one catalog product line item.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const targetBranch = linkedCustomerEntity?.branchId || defaultBranchId || 'branch_addis_hq';
      const res = await createQuotationDraftApi({
        title: title.trim() || undefined,
        branchId: targetBranch,
        customerId: linkType === 'customer' ? selectedCustomerId : undefined,
        intakeId: linkType === 'intake' ? selectedIntakeId : undefined,
        paymentTerms: paymentTerms.trim() || 'Review required',
        discountPct: Number(discountPct) || 0,
        deliveryFee: Number(deliveryFee) || 0,
        requirementsSnapshot: requirementsSnapshot.trim() || undefined,
        notes: notes.trim() || undefined,
        lines: builderLines,
      });
      setDrafts((prev) => [res.draft, ...prev]);
      setSelectedDraftId(res.draft.id);
      setShowBuilder(false);
      setBuilderLines([]);
      setTitle('');
      setNotes('');
      setInfoMsg(`Saved persistent draft ${res.draft.draftNumber} (${res.draft.status}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save quotation draft.');
    } finally {
      setSaving(false);
    }
  };

  const handlePersistLineEdits = async (
    nextLines: Array<{ productId: string; quantity: number; compatibilityNote?: string }>,
    nextStatus?: 'AMU Advisory Draft' | 'Pending Review',
    includeCommercialFields = false,
  ) => {
    if (!activeDraft || nextLines.length === 0) return;
    setUpdatingDraft(true);
    setError(null);
    try {
      const res = await updateQuotationDraftApi(activeDraft.id, {
        lines: nextLines,
        ...(includeCommercialFields
          ? {
              title: editTitle.trim() || activeDraft.title,
              paymentTerms: editPaymentTerms.trim() || 'Review required',
              discountPct: Math.max(0, Math.min(50, Number(editDiscountPct) || 0)),
              deliveryFee: Math.max(0, Number(editDeliveryFee) || 0),
              requirementsSnapshot: editRequirements.trim(),
              notes: editNotes.trim(),
            }
          : {}),
        ...(nextStatus ? { status: nextStatus } : {}),
      });
      setDrafts((prev) => prev.map((d) => (d.id === res.draft.id ? res.draft : d)));
      if (includeCommercialFields) setShowCommercialEditor(false);
      setInfoMsg(`Updated ${res.draft.draftNumber}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update draft.');
    } finally {
      setUpdatingDraft(false);
    }
  };

  const handleDeleteDraft = async (draftId: string) => {
    setError(null);
    try {
      await deleteQuotationDraftApi(draftId);
      setDrafts((prev) => {
        const next = prev.filter((d) => d.id !== draftId);
        if (selectedDraftId === draftId) setSelectedDraftId(next[0]?.id ?? null);
        return next;
      });
      setInfoMsg('Removed AMU advisory draft.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete draft.');
    }
  };

  const handleConfirmHandoff = async () => {
    if (!handoffDraft || !handoffAck) return;
    const needsCustAck =
      handoffDraft.customerSource === 'amu-intake' && !handoffDraft.officialOdooCustomerId;
    if (needsCustAck && !customerPrereqAck) return;
    setSubmittingHandoff(true);
    setError(null);
    try {
      const res = await confirmQuotationDraftHandoffApi(handoffDraft.id, needsCustAck);
      setDrafts((prev) => prev.map((d) => (d.id === res.draft.id ? res.draft : d)));
      setInfoMsg(res.message);
      setHandoffDraft(null);
      setHandoffAck(false);
      setCustomerPrereqAck(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to confirm handoff.');
    } finally {
      setSubmittingHandoff(false);
    }
  };

  const handleExportPdf = (draft: AmuQuotationDraft) => {
    exportQuotationPdf({
      id: draft.id,
      quoteNumber: draft.draftNumber,
      version: 1,
      customerId: draft.customerId || draft.intakeId || '',
      customerName: draft.customerName,
      branchId: draft.branchId,
      status: 'Draft',
      items: draft.lines.map((l) => ({
        productId: l.productId,
        sku: l.sku,
        name: l.productName,
        quantity: l.quantity,
        unitPrice: l.unitPrice ?? 0,
        lineTotal: l.lineTotal ?? 0,
        stockWarning: l.stockStatus,
      })),
      subtotal: draft.subtotal ?? 0,
      discountPct: draft.discountPct,
      taxAmount: 0,
      deliveryFee: draft.deliveryFee,
      totalAmount: draft.estimatedTotal ?? 0,
      paymentTerms: draft.paymentTerms,
      notes: `${draft.status} · ${draft.taxNote}${draft.notes ? `\n${draft.notes}` : ''}`,
      createdByUid: draft.ownerUid,
    });
  };

  const mapDraftToStage = (
    status: QuotationWorkflowStatus,
  ): 'draft' | 'approved-handoff' | 'official-odoo' => {
    if (status === 'Official Odoo Quotation') return 'official-odoo';
    if (status === 'Pending Review' || status === 'Handoff Queued (Odoo Pending)') {
      return 'approved-handoff';
    }
    return 'draft';
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#d6e2f2] bg-white px-4 py-3.5">
        <div>
          <h3 className="text-sm font-semibold text-[#102a4e]">
            Saved Quotation Drafts
          </h3>
          <p className="text-xs text-slate-500">
            Track drafts linked to existing customers or new customer requests. Prices clearly show{' '}
            {isSynthetic ? 'sample demo pricing' : 'Odoo 18 pricing'} or Unavailable — never guessed.
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={() => setShowBuilder((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#163a70] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#102c56]"
          >
            {showBuilder ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            {showBuilder ? 'Close Form' : 'New Quotation Draft'}
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      {infoMsg && (
        <div className="flex items-start justify-between gap-2 rounded-lg border border-[#c5d6ea] bg-[#f8fbff] px-3 py-2 text-xs text-[#102a4e]">
          <span>{infoMsg}</span>
          <button type="button" onClick={() => setInfoMsg(null)} className="text-slate-500 hover:text-slate-800">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {showBuilder && canCreate && (
        <form onSubmit={handleSaveNewDraft} className="space-y-4 rounded-xl border border-[#d6e2f2] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e3ebf6] pb-3">
            <div>
              <h4 className="text-sm font-semibold text-[#102a4e]">New Quotation Draft</h4>
              <p className="text-[11px] text-slate-500">
                Internal AMU draft only. Official quotations are issued after review in Odoo 18.
              </p>
            </div>
            <ProvenanceLabel kind="needs-review" detail="Not an official Odoo quotation" />
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Link Record Type</label>
              <select
                value={linkType}
                onChange={(e) => setLinkType(e.target.value as 'customer' | 'intake')}
                className="w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs text-[#0f2544]"
              >
                <option value="customer">Existing Customer ({isSynthetic ? 'Demo' : 'Odoo 18'})</option>
                <option value="intake">AMU Customer Intake (Pre-Odoo)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {linkType === 'customer' ? 'Select Customer *' : 'Select AMU Intake *'}
              </label>
              {linkType === 'customer' ? (
                <select
                  value={selectedCustomerId}
                  onChange={(e) => setSelectedCustomerId(e.target.value)}
                  required
                  className="w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs text-[#0f2544]"
                >
                  <option value="">Select a customer...</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.branchId})
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  value={selectedIntakeId}
                  onChange={(e) => {
                    setSelectedIntakeId(e.target.value);
                    const found = intakes.find((i) => i.id === e.target.value);
                    if (found?.requirementsSummary && !requirementsSnapshot) {
                      setRequirementsSnapshot(found.requirementsSummary);
                    }
                  }}
                  required
                  className="w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs text-[#0f2544]"
                >
                  <option value="">Select an AMU intake...</option>
                  {intakes.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.companyName} ({i.branchId})
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Draft Title</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Branch Print & UPS Refresh"
                className="w-full rounded-md border border-[#b0c6e3] px-2.5 py-1.5 text-xs text-[#0f2544]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="md:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">Customer Requirements Snapshot</label>
              <textarea
                value={requirementsSnapshot}
                onChange={(e) => setRequirementsSnapshot(e.target.value)}
                rows={2}
                placeholder="Summarize key requirements or pull from saved customer notes..."
                className="w-full rounded-md border border-[#b0c6e3] px-2.5 py-1.5 text-xs text-[#0f2544]"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Discount %</label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  step="0.5"
                  value={discountPct}
                  onChange={(e) => setDiscountPct(Number(e.target.value))}
                  className="w-full rounded-md border border-[#b0c6e3] px-2.5 py-1.5 text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Delivery Fee</label>
                <input
                  type="number"
                  min={0}
                  step="1"
                  value={deliveryFee}
                  onChange={(e) => setDeliveryFee(Number(e.target.value))}
                  className="w-full rounded-md border border-[#b0c6e3] px-2.5 py-1.5 text-xs tabular-nums"
                />
              </div>
              <div className="col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-700">Payment Terms</label>
                <input
                  type="text"
                  value={paymentTerms}
                  onChange={(e) => setPaymentTerms(e.target.value)}
                  className="w-full rounded-md border border-[#b0c6e3] px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-[#bfd1ea] bg-[#e6eef8] p-3">
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[240px] flex-1">
                <label className="mb-1 block text-xs font-medium text-slate-700">Add Product from Catalog</label>
                <select
                  value={pickProductId}
                  onChange={(e) => setPickProductId(e.target.value)}
                  className="w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs text-[#0f2544]"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} — {p.name} ({typeof p.sellingPrice === 'number' && p.sellingPrice > 0 ? `${isSynthetic ? '$' : 'ETB '}${p.sellingPrice.toLocaleString()}` : 'Price Unavailable'})
                    </option>
                  ))}
                </select>
              </div>
              <div className="w-24">
                <label className="mb-1 block text-xs font-medium text-slate-700">Qty</label>
                <input
                  type="number"
                  min={1}
                  max={5000}
                  value={pickQty}
                  onChange={(e) => setPickQty(Number(e.target.value) || 1)}
                  className="w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs tabular-nums"
                />
              </div>
              <button
                type="button"
                onClick={handleAddBuilderLine}
                className="inline-flex items-center gap-1 rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-[#dce8f8]"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Line
              </button>
            </div>

            {builderLines.length > 0 && (
              <div className="mt-3 divide-y divide-[#bfd1ea] rounded-lg border border-[#bfd1ea] bg-[#e6eef8]">
                {builderLines.map((line) => {
                  const prod = products.find((p) => p.id === line.productId);
                  return (
                    <div key={line.productId} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                      <span className="font-medium text-slate-800">
                        {prod?.sku || line.productId} — {prod?.name || 'Product'}
                      </span>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={1}
                          max={5000}
                          value={line.quantity}
                          onChange={(e) => {
                            const val = Math.max(1, Number(e.target.value) || 1);
                            setBuilderLines((prev) =>
                              prev.map((l) => (l.productId === line.productId ? { ...l, quantity: val } : l)),
                            );
                          }}
                          className="w-16 rounded border border-[#b0c6e3] px-2 py-1 text-right text-xs tabular-nums"
                        />
                        <button
                          type="button"
                          onClick={() => setBuilderLines((prev) => prev.filter((l) => l.productId !== line.productId))}
                          className="text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowBuilder(false)}
              className="rounded-md border border-[#c5d6ea] bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-[#f0f5fc]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#163a70] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#102c56] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving Draft...' : 'Save Quotation Draft'}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-xl border border-[#d6e2f2] bg-white lg:col-span-4">
          <div className="border-b border-[#e3ebf6] bg-[#f8fbff] px-3.5 py-2.5 text-xs font-semibold text-[#102a4e]">
            Drafts ({drafts.length})
          </div>
          {loading ? (
            <p className="p-4 text-xs text-slate-500">Loading drafts...</p>
          ) : drafts.length === 0 ? (
            <p className="p-4 text-xs text-slate-500">
              No saved quotation drafts yet. Start from a customer, new customer request, Solution Workspace, or click New Quotation Draft.
            </p>
          ) : (
            <div className="divide-y divide-[#cad9ee]">
              {drafts.map((d) => {
                const active = d.id === selectedDraftId;
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setSelectedDraftId(d.id)}
                    className={`w-full px-3 py-3 text-left transition-colors ${active ? 'bg-[#dce8f8]' : 'hover:bg-blue-50'}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-[#0f2544]">{d.draftNumber}</span>
                      <StatusBadge tone={statusBadgeTone(d.status)}>{d.status}</StatusBadge>
                    </div>
                    <p className="mt-1 truncate text-xs font-medium text-slate-800">{d.customerName}</p>
                    <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                      {d.lines.length} line(s) · {formatMoney(d.estimatedTotal, d.isSynthetic ? 'USD' : 'ETB')}
                      {!d.pricingComplete ? ' (Partial price)' : ''}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="space-y-4 lg:col-span-8">
          {activeDraft ? (
            <>
              <div className="rounded-xl border border-[#d6e2f2] bg-white p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-base font-semibold text-[#102a4e]">
                        {activeDraft.draftNumber} — {activeDraft.title}
                      </h4>
                      <StatusBadge tone={statusBadgeTone(activeDraft.status)}>
                        {activeDraft.status}
                      </StatusBadge>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                      <span>
                        Customer: <strong className="text-[#102a4e]">{activeDraft.customerName}</strong>
                      </span>
                      <ProvenanceLabel
                        kind={
                          activeDraft.customerSource === 'amu-intake'
                            ? 'needs-review'
                            : activeDraft.isSynthetic
                              ? 'demo-data'
                              : 'odoo-data'
                        }
                        detail={
                          activeDraft.customerSource === 'amu-intake'
                            ? 'Pre-Odoo customer request'
                            : activeDraft.isSynthetic
                              ? 'Sample demo customer'
                              : 'Odoo customer'
                        }
                      />
                      <span className="text-slate-300">·</span>
                      <span>
                        Odoo Ref:{' '}
                        <strong className="text-[#102a4e]">
                          {activeDraft.officialOdooQuoteRef || 'Not created in Odoo yet'}
                        </strong>
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleExportPdf(activeDraft)}
                      className="inline-flex items-center gap-1 rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-blue-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      PDF
                    </button>
                    {onOpenAiWithPrompt && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenAiWithPrompt(
                            `Review AMU quotation draft ${activeDraft.draftNumber} for ${activeDraft.customerName}. Verify compatibility, stock constraints, and missing prerequisites before Odoo 18 handoff. Lines: ${activeDraft.lines.map((l) => `${l.sku} x${l.quantity}`).join(', ')}.`,
                            {
                              activeCustomerId: activeDraft.customerId,
                              activeIntakeId: activeDraft.intakeId,
                              activeDraftId: activeDraft.id,
                              label: `${activeDraft.draftNumber} — ${activeDraft.customerName}`,
                            },
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-blue-50"
                      >
                        <Sparkles className="h-3.5 w-3.5 text-[#2563eb]" />
                        Review with AMU
                      </button>
                    )}
                    {canCreate && activeDraft.status !== 'Official Odoo Quotation' && (
                      <>
                        {activeDraft.status === 'AMU Advisory Draft' && (
                          <button
                            type="button"
                            disabled={updatingDraft}
                            title={ACTION_HINTS.submitForReview}
                            onClick={() =>
                              void handlePersistLineEdits(
                                activeDraft.lines.map((l) => ({
                                  productId: l.productId,
                                  quantity: editingQty[l.productId] ?? l.quantity,
                                  compatibilityNote: l.compatibilityNote,
                                })),
                                'Pending Review',
                              )
                            }
                            className="rounded-md border border-[#2563eb] bg-[#f4f8fd] px-2.5 py-1.5 text-xs font-medium text-[#2563eb] hover:bg-blue-50"
                          >
                            {ACTIONS.submitForReview}
                          </button>
                        )}
                        {activeDraft.status !== 'Handoff Queued (Odoo Pending)' && (
                          <button
                            type="button"
                            title={ACTION_HINTS.confirmAndSendToOdoo}
                            onClick={() => {
                              setHandoffDraft(activeDraft);
                              setHandoffAck(false);
                              setCustomerPrereqAck(false);
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-[#163a70] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#102c56]"
                          >
                            Send to Odoo 18
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDeleteDraft(activeDraft.id)}
                          className="rounded-md border border-[#d6e2f2] p-1.5 text-slate-400 hover:border-red-200 hover:text-red-600"
                          title="Delete draft"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <QuotationStageIndicator
                  stage={mapDraftToStage(activeDraft.status)}
                  odooRef={activeDraft.officialOdooQuoteRef}
                  odooStatus={activeDraft.status === 'Official Odoo Quotation' ? 'Active in Odoo' : undefined}
                  className="mt-4"
                />

                <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-b border-[#e3ebf6] pb-3 text-[11px] sm:grid-cols-5">
                  <div>
                    <div className="font-semibold text-[#102a4e]">Invoice Address</div>
                    <div className={activeDraft.invoiceAddressName ? 'text-slate-700' : 'text-slate-500'}>
                      {activeDraft.invoiceAddressName || 'Not set — confirm in Odoo'}
                    </div>
                  </div>
                  <div>
                    <div className="font-semibold text-[#102a4e]">Delivery Address</div>
                    <div className={activeDraft.deliveryAddressName ? 'text-slate-700' : 'text-slate-500'}>
                      {activeDraft.deliveryAddressName || 'Not set — confirm in Odoo'}
                    </div>
                  </div>
                  <div>
                    <div className="font-semibold text-[#102a4e]">Quotation Date</div>
                    <div className="text-slate-600 tabular-nums">
                      {activeDraft.quotationDate ||
                        (activeDraft.createdAt ? new Date(activeDraft.createdAt).toLocaleDateString() : 'Draft')}
                    </div>
                  </div>
                  <div>
                    <div className="font-semibold text-[#102a4e]">Expiration Date</div>
                    <div className={activeDraft.validityDate ? 'text-slate-700 tabular-nums' : 'text-slate-500'}>
                      {activeDraft.validityDate || 'Not set — confirm in Odoo'}
                    </div>
                  </div>
                  <div>
                    <div className="font-semibold text-[#102a4e]">Pricelist</div>
                    <div className={activeDraft.pricelistName ? 'text-slate-700' : 'text-slate-500'}>
                      {activeDraft.pricelistName || 'Not set — confirm in Odoo'}
                    </div>
                  </div>
                </div>

                {activeDraft.requirementsSnapshot && (
                  <div className="mt-3 rounded-lg border border-[#bfd1ea] bg-[#e6eef8] px-3 py-2 text-xs text-slate-700">
                    <span className="font-semibold text-[#0f2544]">Requirements Snapshot:</span>{' '}
                    {activeDraft.requirementsSnapshot}
                  </div>
                )}

                {activeDraft.compatibilitySummary && (
                  <div className="mt-2 rounded-lg border border-[#bfd1ea] bg-[#e6eef8] px-3 py-2 text-xs text-slate-700">
                    <span className="font-semibold text-[#0f2544]">Compatibility Check:</span>{' '}
                    {activeDraft.compatibilitySummary}
                  </div>
                )}

                {activeDraft.notes && !showCommercialEditor && (
                  <div className="mt-2 rounded-lg border border-[#bfd1ea] bg-[#e6eef8] px-3 py-2 text-xs text-slate-700">
                    <span className="font-semibold text-[#0f2544]">Notes:</span> {activeDraft.notes}
                  </div>
                )}

                {activeDraft.handoffStatusMessage && (
                  <div className="mt-3 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    <span>{activeDraft.handoffStatusMessage}</span>
                  </div>
                )}

                {canCreate && activeDraft.status !== 'Official Odoo Quotation' && showCommercialEditor && (
                  <div className="mt-3 space-y-3 rounded-lg border border-[#bfd1ea] bg-[#e6eef8] p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#0f2544]">Edit Draft Commercial Details</span>
                      <button
                        type="button"
                        onClick={() => setShowCommercialEditor(false)}
                        className="text-slate-500 hover:text-slate-800"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Draft Title</label>
                        <input
                          type="text"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          className="w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs text-[#0f2544]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Payment Terms</label>
                        <input
                          type="text"
                          value={editPaymentTerms}
                          onChange={(e) => setEditPaymentTerms(e.target.value)}
                          className="w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs text-[#0f2544]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Discount %</label>
                        <input
                          type="number"
                          min={0}
                          max={50}
                          step="0.5"
                          value={editDiscountPct}
                          onChange={(e) => setEditDiscountPct(Number(e.target.value))}
                          className="w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Delivery Fee</label>
                        <input
                          type="number"
                          min={0}
                          step="1"
                          value={editDeliveryFee}
                          onChange={(e) => setEditDeliveryFee(Number(e.target.value))}
                          className="w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs tabular-nums"
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Requirements Snapshot</label>
                        <textarea
                          rows={2}
                          value={editRequirements}
                          onChange={(e) => setEditRequirements(e.target.value)}
                          className="w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs text-[#0f2544]"
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Internal Notes</label>
                        <textarea
                          rows={2}
                          value={editNotes}
                          onChange={(e) => setEditNotes(e.target.value)}
                          className="w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs text-[#0f2544]"
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#d6e2f2] text-slate-600">
                        <th className="py-2 pr-3 font-semibold">Products</th>
                        <th className="py-2 pr-3 text-right font-semibold">Quantity</th>
                        <th className="py-2 pr-3 font-semibold whitespace-nowrap">Unit of Measure</th>
                        <th className="py-2 pr-3 text-right font-semibold whitespace-nowrap">Unit Price</th>
                        <th className="py-2 pr-3 font-semibold whitespace-nowrap">Price Source</th>
                        <th className="py-2 pr-3 font-semibold">Taxes</th>
                        <th className="py-2 pr-3 font-semibold">Stock</th>
                        <th className="py-2 text-right font-semibold">Subtotal</th>
                        {canCreate && <th className="py-2 pl-2" />}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#e3ebf6]">
                      {activeDraft.lines.map((line) => (
                        <tr key={line.id}>
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-[#102a4e]">{line.productName}</div>
                            <div className="font-mono text-[11px] text-slate-500">{line.sku}</div>
                          </td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">
                            {canCreate && activeDraft.status !== 'Official Odoo Quotation' ? (
                              <input
                                type="number"
                                min={1}
                                max={5000}
                                value={editingQty[line.productId] ?? line.quantity}
                                onChange={(e) =>
                                  setEditingQty((prev) => ({
                                    ...prev,
                                    [line.productId]: Math.max(1, Number(e.target.value) || 1),
                                  }))
                                }
                                className="w-16 rounded border border-[#c5d6ea] px-1.5 py-0.5 text-right text-xs tabular-nums"
                              />
                            ) : (
                              line.quantity
                            )}
                          </td>
                          <td className="py-2.5 pr-3 text-[11px] text-slate-600 whitespace-nowrap">
                            {line.uomName || 'Unit'}
                          </td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">
                            {formatMoney(line.unitPrice, activeDraft.isSynthetic ? 'USD' : 'ETB')}
                          </td>
                          <td className="py-2.5 pr-3">
                            <ProvenanceLabel
                              kind={
                                line.priceProvenance === 'official-odoo'
                                  ? 'odoo-data'
                                  : line.priceProvenance === 'synthetic-demo'
                                    ? 'demo-data'
                                    : 'needs-review'
                              }
                              detail={
                                line.priceProvenance === 'official-odoo'
                                  ? 'Odoo 18'
                                  : line.priceProvenance === 'synthetic-demo'
                                    ? 'Sample demo'
                                    : 'Unavailable'
                              }
                            />
                          </td>
                          <td className="py-2.5 pr-3 text-[11px] text-slate-500 whitespace-nowrap">
                            {line.taxLabel || (line.taxIds && line.taxIds.length > 0 ? `${line.taxIds.length} Odoo tax(es)` : 'Confirm in Odoo')}
                          </td>
                          <td className="py-2.5 pr-3 text-[11px] text-slate-600">
                            {line.stockStatus || 'Unknown'}
                          </td>
                          <td className="py-2.5 text-right font-semibold tabular-nums text-[#102a4e]">
                            {formatMoney(line.lineTotal, activeDraft.isSynthetic ? 'USD' : 'ETB')}
                          </td>
                          {canCreate && (
                            <td className="py-2.5 pl-2 text-right">
                              {activeDraft.lines.length > 1 && (
                                <button
                                  type="button"
                                  disabled={updatingDraft}
                                  onClick={() =>
                                    void handlePersistLineEdits(
                                      activeDraft.lines
                                        .filter((l) => l.productId !== line.productId)
                                        .map((l) => ({
                                          productId: l.productId,
                                          quantity: editingQty[l.productId] ?? l.quantity,
                                          compatibilityNote: l.compatibilityNote,
                                        })),
                                    )
                                  }
                                  className="text-slate-400 hover:text-red-600"
                                  title="Remove line"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {canCreate && activeDraft.status !== 'Official Odoo Quotation' && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#cad9ee] pt-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={addExistingProductId}
                        onChange={(e) => setAddExistingProductId(e.target.value)}
                        className="rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2 py-1 text-xs"
                      >
                        <option value="">Add product line...</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.sku} — {p.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!addExistingProductId || updatingDraft}
                        onClick={() => {
                          if (!addExistingProductId) return;
                          const merged: Array<{ productId: string; quantity: number; compatibilityNote?: string }> = activeDraft.lines.map((l) => ({
                            productId: l.productId,
                            quantity: editingQty[l.productId] ?? l.quantity,
                            compatibilityNote: l.compatibilityNote,
                          }));
                          const found = merged.find((m) => m.productId === addExistingProductId);
                          if (found) found.quantity += 1;
                          else merged.push({ productId: addExistingProductId, quantity: 1 });
                          setAddExistingProductId('');
                          void handlePersistLineEdits(merged);
                        }}
                        className="rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-blue-50 disabled:opacity-50"
                      >
                        Add
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowCommercialEditor((v) => !v)}
                        className="rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-blue-50"
                      >
                        {showCommercialEditor ? 'Hide Commercial Details' : 'Edit Commercial Details'}
                      </button>
                      <button
                        type="button"
                        disabled={updatingDraft}
                        onClick={() =>
                          void handlePersistLineEdits(
                            activeDraft.lines.map((l) => ({
                              productId: l.productId,
                              quantity: editingQty[l.productId] ?? l.quantity,
                              compatibilityNote: l.compatibilityNote,
                            })),
                            undefined,
                            showCommercialEditor,
                          )
                        }
                        className="rounded-md bg-[#2563eb] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1d4ed8] disabled:opacity-50"
                      >
                        {updatingDraft ? 'Saving...' : showCommercialEditor ? 'Save Draft Changes' : 'Save Line Changes'}
                      </button>
                    </div>
                  </div>
                )}

                <div className="mt-4 flex flex-wrap justify-between gap-4 border-t border-[#bfd1ea] pt-3 text-xs">
                  <div className="max-w-md text-[11px] text-slate-500">
                    {activeDraft.taxNote}
                    {activeDraft.unavailablePriceCount > 0 && (
                      <div className="mt-1 font-medium text-amber-800">
                        {activeDraft.unavailablePriceCount} line item(s) have no verified price; totals exclude unavailable items.
                      </div>
                    )}
                  </div>
                  <div className="space-y-1 text-right tabular-nums">
                    <div className="text-slate-600">
                      Subtotal:{' '}
                      <span className="font-medium text-[#0f2544]">
                        {formatMoney(activeDraft.subtotal, activeDraft.isSynthetic ? 'USD' : 'ETB')}
                      </span>
                    </div>
                    {activeDraft.discountPct > 0 && (
                      <div className="text-slate-600">
                        Discount ({activeDraft.discountPct}%):{' '}
                        <span className="font-medium text-[#0f2544]">
                          -{formatMoney(activeDraft.discountAmount, activeDraft.isSynthetic ? 'USD' : 'ETB')}
                        </span>
                      </div>
                    )}
                    {typeof activeDraft.estimatedTaxAmount === 'number' && (
                      <div className="text-slate-600">
                        Taxes (Odoo):{' '}
                        <span className="font-medium text-[#0f2544]">
                          {formatMoney(activeDraft.estimatedTaxAmount, activeDraft.isSynthetic ? 'USD' : 'ETB')}
                        </span>
                      </div>
                    )}
                    {activeDraft.deliveryFee > 0 && (
                      <div className="text-slate-600">
                        Delivery:{' '}
                        <span className="font-medium text-[#0f2544]">
                          {formatMoney(activeDraft.deliveryFee, activeDraft.isSynthetic ? 'USD' : 'ETB')}
                        </span>
                      </div>
                    )}
                    <div className="text-sm font-bold text-[#102a4e]">
                      {activeDraft.officialOdooQuoteRef ? 'Total (Odoo Authoritative): ' : 'Total (Estimated): '}
                      {formatMoney(activeDraft.estimatedTotal, activeDraft.isSynthetic ? 'USD' : 'ETB')}
                    </div>
                  </div>
                </div>
              </div>

              <CustomerInteractionsPanel
                customerId={activeDraft.customerId}
                intakeId={activeDraft.intakeId}
                entityName={activeDraft.customerName}
                entityLabel={activeDraft.customerSource === 'amu-intake' ? 'AMU Customer Intake' : 'Linked Customer'}
                branchId={activeDraft.branchId}
                compact
                onAnalyzeWithAi={onOpenAiWithPrompt}
              />
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-[#c5d6ea] bg-[#f8fbff] p-8 text-center text-xs text-slate-500">
              Select a saved quotation draft or click <strong>New Quotation Draft</strong> to prepare a draft linked to a customer or new customer request.
            </div>
          )}
        </div>
      </div>

      {handoffDraft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md amu-section-band rounded-xl p-5 shadow-lg">
            <h4 className="text-sm font-semibold text-[#0f2544]">
              Confirm Handoff to Odoo 18
            </h4>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              Confirm sending advisory draft <strong>{handoffDraft.draftNumber}</strong> for{' '}
              <strong>{handoffDraft.customerName}</strong> ({handoffDraft.lines.length} line item(s)) to Odoo 18.
            </p>
            <p className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              If Odoo 18 is currently unreachable from this runtime, the draft will move to <strong>Handoff Queued (Odoo Pending)</strong> with no fabricated official quote number, tax, or approval.
            </p>

            {handoffDraft.customerSource === 'amu-intake' && !handoffDraft.officialOdooCustomerId && (
              <label className="mt-3 flex items-start gap-2 text-xs text-amber-900">
                <input
                  type="checkbox"
                  checked={customerPrereqAck}
                  onChange={(e) => setCustomerPrereqAck(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I understand this draft is linked to an AMU Customer Intake and the official Odoo customer must be created first before Odoo generates the quotation.
                </span>
              </label>
            )}

            <label className="mt-3 flex items-start gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={handoffAck}
                onChange={(e) => setHandoffAck(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                I confirm this Quotation Draft is ready to submit to Odoo. {ACTION_HINTS.confirmAndSendToOdoo}
              </span>
            </label>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setHandoffDraft(null);
                  setHandoffAck(false);
                  setCustomerPrereqAck(false);
                }}
                className="rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-blue-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  !handoffAck ||
                  submittingHandoff ||
                  (handoffDraft.customerSource === 'amu-intake' &&
                    !handoffDraft.officialOdooCustomerId &&
                    !customerPrereqAck)
                }
                onClick={() => void handleConfirmHandoff()}
                className="rounded-md bg-[#2563eb] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1d4ed8] disabled:opacity-50"
              >
                {submittingHandoff ? 'Sending...' : ACTIONS.confirmAndSendToOdoo}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
