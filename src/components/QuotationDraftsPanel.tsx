import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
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
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import { PaginationControls, SearchField, StatusBadge, type BadgeTone } from './ui/WorkspacePrimitives.tsx';

interface Props {
  customers: FilteredCustomer[];
  products: FilteredProduct[];
  branchFilter: string;
  defaultBranchId: string;
  isSynthetic: boolean;
  canCreate: boolean;
  startNew?: boolean;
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

function formatMoney(value: number | null, _currency = 'ETB'): string {
  if (value === null || !Number.isFinite(value)) return 'Unavailable';
  return `ETB ${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

export const QuotationDraftsPanel: React.FC<Props> = ({
  customers,
  products,
  branchFilter,
  defaultBranchId,
  isSynthetic,
  canCreate,
  startNew,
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
  const [query, setQuery] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const filteredDrafts = useMemo(() => drafts.filter((draft) =>
    [draft.customerName, draft.draftNumber, draft.title].some((text) =>
      text?.toLowerCase().includes(query.trim().toLowerCase()))), [drafts, query]);
  const page = usePaginatedItems(filteredDrafts, 6);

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
    Array<{ productId: string; quantity: number; unitPrice?: number; compatibilityNote?: string }>
  >([]);
  const [pickProductId, setPickProductId] = useState('');
  const [pickQty, setPickQty] = useState(1);
  const [saving, setSaving] = useState(false);

  // Edit active draft line items & commercial fields
  const [editingProductId, setEditingProductId] = useState<Record<string, string>>({});
  const [editingQty, setEditingQty] = useState<Record<string, number>>({});
  const [editingUnitPrice, setEditingUnitPrice] = useState<Record<string, number | undefined>>({});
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
      setSelectedDraftId((prev) => (prev && dList.some((d) => d.id === prev) ? prev : null));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load your drafts.');
    } finally {
      setLoading(false);
    }
  }, [branchFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!canCreate) setShowBuilder(false);
    else if (startNew) setShowBuilder(true);
  }, [canCreate, startNew]);

  // Apply incoming focused customer/intake or Product Solution handoff
  useEffect(() => {
    if (focusedCustomerId) {
      setLinkType('customer');
      setSelectedCustomerId(focusedCustomerId);
      setShowBuilder(canCreate);
      onClearFocusedCustomer?.();
    }
  }, [focusedCustomerId, onClearFocusedCustomer, canCreate]);

  useEffect(() => {
    if (focusedIntakeId) {
      setLinkType('intake');
      setSelectedIntakeId(focusedIntakeId);
      const found = intakes.find((i) => i.id === focusedIntakeId);
      if (found?.requirementsSummary) {
        setRequirementsSnapshot(found.requirementsSummary);
      }
      setShowBuilder(canCreate);
      onClearFocusedIntake?.();
    }
  }, [focusedIntakeId, intakes, onClearFocusedIntake, canCreate]);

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
        handoff.items.map((item) => {
          const prod = products.find((p) => p.id === item.productId);
          return {
            productId: item.productId,
            quantity: item.quantity,
            unitPrice: typeof prod?.sellingPrice === 'number' && Number.isFinite(prod.sellingPrice) ? prod.sellingPrice : undefined,
            compatibilityNote: handoff.compatibilityStatus,
          };
        }),
      );
      setShowBuilder(canCreate);
      onClearHandoff?.();
    }
  }, [handoff, onClearHandoff, canCreate]);

  useEffect(() => {
    if (linkType !== 'intake' || !selectedIntakeId) return;
    const intake = intakes.find((item) => item.id === selectedIntakeId);
    if (intake?.requirementsSummary) setRequirementsSnapshot((prev) => prev || intake.requirementsSummary || '');
  }, [intakes, selectedIntakeId, linkType]);

  const activeDraft = drafts.find((d) => d.id === selectedDraftId) ?? null;

  useEffect(() => {
    setShowHistory(false);
    if (activeDraft) {
      const prodMap: Record<string, string> = {};
      const qMap: Record<string, number> = {};
      const pMap: Record<string, number | undefined> = {};
      for (const line of activeDraft.lines) {
        prodMap[line.id] = line.productId;
        qMap[line.productId] = line.quantity;
        pMap[line.productId] = typeof line.unitPrice === 'number' && Number.isFinite(line.unitPrice) ? line.unitPrice : undefined;
      }
      setEditingProductId(prodMap);
      setEditingQty(qMap);
      setEditingUnitPrice(pMap);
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
    const pid = pickProductId;
    if (!pid) return;
    const prod = products.find((p) => p.id === pid);
    const defaultPrice =
      typeof prod?.sellingPrice === 'number' && Number.isFinite(prod.sellingPrice) && prod.sellingPrice > 0
        ? prod.sellingPrice
        : undefined;
    setBuilderLines((prev) => {
      const existing = prev.find((l) => l.productId === pid);
      if (existing) {
        return prev.map((l) =>
          l.productId === pid ? { ...l, quantity: l.quantity + Math.max(1, pickQty) } : l,
        );
      }
      return [...prev, { productId: pid, quantity: Math.max(1, pickQty), unitPrice: defaultPrice }];
    });
    setPickQty(1);
    setPickProductId('');
  };

  const handleSaveNewDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (linkType === 'customer' && !selectedCustomerId) {
      setError('Select an existing customer to link this draft.');
      return;
    }
    if (linkType === 'intake' && !selectedIntakeId) {
      setError('Select a new customer request.');
      return;
    }
    if (builderLines.length === 0) {
      setError('Add a product before saving.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const targetBranch = linkedCustomerEntity?.branchId || defaultBranchId || 'dept_ict';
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
      setSelectedCustomerId('');
      setSelectedIntakeId('');
      setRequirementsSnapshot('');
      setDiscountPct(0);
      setDeliveryFee(0);
      setPaymentTerms('Review required');
      setPickProductId('');
      setPickQty(1);
      setInfoMsg(`Draft ${res.draft.draftNumber} saved.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save quotation draft.');
    } finally {
      setSaving(false);
    }
  };

  const handlePersistLineEdits = async (
    nextLines: Array<{ productId: string; quantity: number; unitPrice?: number; compatibilityNote?: string }>,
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
        if (selectedDraftId === draftId) setSelectedDraftId(null);
        return next;
      });
      setInfoMsg('Draft deleted.');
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
      notes: draft.notes || '',
      createdByUid: draft.ownerUid,
    });
  };

  const hasLocalProducts = activeDraft?.lines.some(line => line.priceProvenance === 'amu-local');
  const hasUnsavedEdits = activeDraft !== null && (showCommercialEditor || activeDraft.lines.some((line) => {
    const productChanged = (editingProductId[line.id] ?? line.productId) !== line.productId;
    const qtyChanged = (editingQty[line.productId] ?? line.quantity) !== line.quantity;
    const editedPrice = editingUnitPrice[line.productId];
    const priceChanged =
      editedPrice !== undefined &&
      (line.unitPrice === null || Math.abs(editedPrice - line.unitPrice) > 0.009);
    return productChanged || qtyChanged || priceChanged;
  }));

  const buildEditedActiveLines = (linesToMap: AmuQuotationDraft['lines']) =>
    linesToMap.map((l) => ({
      productId: editingProductId[l.id] ?? l.productId,
      quantity: editingQty[l.productId] ?? l.quantity,
      unitPrice: editingUnitPrice[l.productId] ?? l.unitPrice ?? undefined,
      compatibilityNote: l.compatibilityNote,
    }));

  const builderPreviewSubtotal = builderLines.reduce((sum, line) => {
    const prod = products.find((p) => p.id === line.productId);
    const price = line.unitPrice ?? (typeof prod?.sellingPrice === 'number' ? prod.sellingPrice : 0);
    return sum + Math.max(0, price) * line.quantity;
  }, 0);
  const builderPreviewTotal = Math.max(
    0,
    builderPreviewSubtotal * (1 - Math.max(0, Math.min(50, Number(discountPct) || 0)) / 100) +
      Math.max(0, Number(deliveryFee) || 0),
  );

  const activePreviewSubtotal = activeDraft
    ? activeDraft.lines.reduce((sum, line) => {
        const qty = editingQty[line.productId] ?? line.quantity;
        const unit = editingUnitPrice[line.productId] ?? line.unitPrice ?? 0;
        const lineDisc = line.discountPct ?? 0;
        return sum + Math.max(0, unit) * qty * (1 - lineDisc / 100);
      }, 0)
    : 0;
  const activeDiscPct = activeDraft
    ? (showCommercialEditor ? Math.max(0, Math.min(50, Number(editDiscountPct) || 0)) : activeDraft.discountPct)
    : 0;
  const activeDelivery = activeDraft
    ? (showCommercialEditor ? Math.max(0, Number(editDeliveryFee) || 0) : activeDraft.deliveryFee)
    : 0;
  const activePreviewDiscount = activePreviewSubtotal * (activeDiscPct / 100);
  const activePreviewTotal = Math.max(0, activePreviewSubtotal - activePreviewDiscount + activeDelivery);

  const statusLabel = (status: QuotationWorkflowStatus) => {
    if (status === 'AMU Advisory Draft') return 'Draft';
    if (status === 'Handoff Queued (Odoo Pending)') return 'Waiting for Odoo';
    if (status === 'Official Odoo Quotation') return 'Official';
    return status;
  };

  return (
    <div className="space-y-3">
      {!showBuilder && !activeDraft && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SearchField label="Search drafts" value={query} onChange={setQuery}
            placeholder="Customer, title or draft number" className="w-full sm:w-80" />
          {canCreate && (
            <button type="button" onClick={() => { setShowBuilder(true); setInfoMsg(null); setError(null); }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs text-white">
              <Plus size={15} /> New quotation
            </button>
          )}
        </div>
      )}
      {!showBuilder && activeDraft && (
        <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand"
          onClick={() => {
            if (hasUnsavedEdits && !window.confirm('Leave without saving your changes?')) return;
            setSelectedDraftId(null); setInfoMsg(null); setError(null);
          }}>
          <ArrowLeft size={14} /> Back to drafts
        </button>
      )}
      {error && (
        <div className="rounded-md border border-danger/25 bg-danger-soft px-3 py-2 text-xs text-danger">
          {error}
        </div>
      )}

      {infoMsg && (
        <div className="flex items-start justify-between gap-2 rounded-lg border border-line bg-wash px-3 py-2 text-xs text-ink">
          <span>{infoMsg}</span>
          <button type="button" onClick={() => setInfoMsg(null)} className="text-slate-500 hover:text-slate-800">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {showBuilder && canCreate && (
        <form onSubmit={handleSaveNewDraft} className="space-y-4 rounded-xl border border-line bg-surface p-5">
          <h2 className="text-sm font-semibold text-ink">New quotation</h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Customer type</label>
              <select
                value={linkType}
                onChange={(e) => setLinkType(e.target.value as 'customer' | 'intake')}
                className="w-full rounded-md border border-edge bg-wash px-2.5 py-1.5 text-xs text-ink"
              >
                <option value="customer">Existing customer</option>
                <option value="intake">New customer request</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {linkType === 'customer' ? 'Customer' : 'Customer request'}
              </label>
              {linkType === 'customer' ? (
                <select
                  value={selectedCustomerId}
                  onChange={(e) => setSelectedCustomerId(e.target.value)}
                  required
                  className="w-full rounded-md border border-edge bg-wash px-2.5 py-1.5 text-xs text-ink"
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
                  className="w-full rounded-md border border-edge bg-wash px-2.5 py-1.5 text-xs text-ink"
                >
                  <option value="">Choose a request...</option>
                  {intakes.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.companyName} ({i.branchId})
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Title (optional)</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Office printers"
                className="w-full rounded-md border border-edge px-2.5 py-1.5 text-xs text-ink"
              />
            </div>
          </div>

          <div className="rounded-lg border border-edge bg-wash p-3">
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-0 basis-full sm:flex-1">
                <label className="mb-1 block text-xs font-medium text-slate-700">Product</label>
                <select
                  aria-label="Product"
                  value={pickProductId}
                  onChange={(e) => setPickProductId(e.target.value)}
                  className="w-full rounded-md border border-edge bg-wash px-2.5 py-1.5 text-xs text-ink"
                >
                  <option value="">Choose a product...</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} — {p.name} ({typeof p.sellingPrice === 'number' && p.sellingPrice > 0 ? `ETB ${p.sellingPrice.toLocaleString()}` : 'Price Unavailable'})
                    </option>
                  ))}
                </select>
              </div>
              <div className="w-24">
                <label className="mb-1 block text-xs font-medium text-slate-700">Quantity</label>
                <input
                  type="number"
                  min={1}
                  max={5000}
                  value={pickQty}
                  onChange={(e) => setPickQty(Number(e.target.value) || 1)}
                  className="w-full rounded-md border border-edge bg-wash px-2.5 py-1.5 text-xs tabular-nums"
                />
              </div>
              <button
                type="button"
                disabled={!pickProductId} onClick={handleAddBuilderLine}
                className="inline-flex items-center gap-1 rounded-md border border-edge bg-wash px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-brand-soft"
              >
                <Plus className="h-3.5 w-3.5" />
                Add product
              </button>
            </div>

            {builderLines.length > 0 && (
              <div className="mt-3 overflow-x-auto rounded-lg border border-edge bg-surface">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line bg-wash text-muted">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Product</th>
                      <th className="px-2 py-2 text-right font-semibold">Qty</th>
                      <th className="px-2 py-2 text-right font-semibold whitespace-nowrap">Unit Price (ETB)</th>
                      <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Line Total</th>
                      <th className="px-2 py-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {builderLines.map((line) => {
                      const prod = products.find((p) => p.id === line.productId);
                      const unitVal = line.unitPrice ?? (typeof prod?.sellingPrice === 'number' ? prod.sellingPrice : 0);
                      return (
                        <tr key={line.productId}>
                          <td className="px-3 py-2 font-medium text-ink">
                            <select
                              aria-label="Select product"
                              value={line.productId}
                              onChange={(e) => {
                                const nextPid = e.target.value;
                                if (!nextPid || nextPid === line.productId) return;
                                const nextProd = products.find((p) => p.id === nextPid);
                                const nextPrice =
                                  typeof nextProd?.sellingPrice === 'number' && Number.isFinite(nextProd.sellingPrice)
                                    ? nextProd.sellingPrice
                                    : undefined;
                                setBuilderLines((prev) => {
                                  const dupIdx = prev.findIndex((x) => x.productId === nextPid);
                                  if (dupIdx >= 0) {
                                    return prev
                                      .filter((x) => x.productId !== line.productId)
                                      .map((x) =>
                                        x.productId === nextPid
                                          ? { ...x, quantity: x.quantity + line.quantity }
                                          : x,
                                      );
                                  }
                                  return prev.map((x) =>
                                    x.productId === line.productId
                                      ? { ...x, productId: nextPid, unitPrice: nextPrice }
                                      : x,
                                  );
                                });
                              }}
                              className="w-full min-w-[200px] rounded border border-edge bg-wash px-2 py-1 text-xs font-medium text-ink"
                            >
                              {!prod && (
                                <option value={line.productId}>{line.productId}</option>
                              )}
                              {products.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.sku} — {p.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-2 text-right">
                            <input
                              type="number"
                              min={1}
                              max={5000}
                              aria-label="Quantity"
                              value={line.quantity}
                              onChange={(e) => {
                                const val = Math.max(1, Number(e.target.value) || 1);
                                setBuilderLines((prev) =>
                                  prev.map((l) => (l.productId === line.productId ? { ...l, quantity: val } : l)),
                                );
                              }}
                              className="w-16 rounded border border-edge bg-wash px-2 py-1 text-right text-xs tabular-nums"
                            />
                          </td>
                          <td className="px-2 py-2 text-right">
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              aria-label="Unit Price (ETB)"
                              value={line.unitPrice ?? ''}
                              placeholder={prod?.sellingPrice ? String(prod.sellingPrice) : '0'}
                              onChange={(e) => {
                                const raw = e.target.value;
                                const parsed = raw === '' ? undefined : Math.max(0, Number(raw) || 0);
                                setBuilderLines((prev) =>
                                  prev.map((l) => (l.productId === line.productId ? { ...l, unitPrice: parsed } : l)),
                                );
                              }}
                              className="w-28 rounded border border-edge bg-wash px-2 py-1 text-right text-xs tabular-nums"
                            />
                          </td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums text-ink whitespace-nowrap">
                            {formatMoney(Math.max(0, unitVal) * line.quantity, 'ETB')}
                          </td>
                          <td className="px-2 py-2 text-right">
                            <button
                              type="button"
                              aria-label="Remove product"
                              onClick={() => setBuilderLines((prev) => prev.filter((l) => l.productId !== line.productId))}
                              className="text-slate-400 hover:text-danger"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-wash px-3 py-2 text-xs">
                  <span className="text-muted">You can adjust any unit price in ETB before saving the draft.</span>
                  <span className="font-bold text-ink tabular-nums">
                    Total: {formatMoney(builderPreviewTotal, 'ETB')}
                  </span>
                </div>
              </div>
            )}
          </div>

          <details className="amu-options">
            <summary>Discount, delivery, payment and notes</summary>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="md:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">Customer requirements</label>
              <textarea
                value={requirementsSnapshot}
                onChange={(e) => setRequirementsSnapshot(e.target.value)}
                rows={2}
                placeholder="What does the customer need?"
                className="w-full rounded-md border border-edge px-2.5 py-1.5 text-xs text-ink"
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
                  className="w-full rounded-md border border-edge px-2.5 py-1.5 text-xs tabular-nums"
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
                  className="w-full rounded-md border border-edge px-2.5 py-1.5 text-xs tabular-nums"
                />
              </div>
              <div className="col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-700">Payment Terms</label>
                <input
                  type="text"
                  value={paymentTerms}
                  onChange={(e) => setPaymentTerms(e.target.value)}
                  className="w-full rounded-md border border-edge px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
          </div>

            <label className="block text-xs text-copy">Notes
              <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)}
                className="mt-1 w-full rounded-lg border border-line p-2" />
            </label>
          </details>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="mr-auto w-full text-xs text-muted sm:w-auto">Saving a draft does not send it to the customer.</span>
            <button
              type="button"
              onClick={() => { setShowBuilder(false); setError(null); }}
              className="rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-mist"
            >
              Back to drafts
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving Draft...' : 'Save draft'}
            </button>
          </div>
        </form>
      )}

      {!showBuilder && !activeDraft && (
        <section className="overflow-hidden rounded-xl border border-line bg-surface">
          {loading ? (
            <p className="p-5 text-sm text-muted">Loading drafts...</p>
          ) : filteredDrafts.length === 0 ? (
            <p className="p-7 text-center text-sm text-muted">
              {query ? 'No matching drafts.' : 'No saved drafts yet.'}
            </p>
          ) : (
            <>
              <div className="divide-y divide-line">
                {page.pageItems.map((draft) => (
                  <button type="button" key={draft.id} onClick={() => setSelectedDraftId(draft.id)}
                    className="grid w-full grid-cols-[1fr_auto] items-center gap-2 px-4 py-3 text-left text-xs hover:bg-wash sm:grid-cols-[2fr_1fr_1fr_auto]">
                    <span className="min-w-0">
                      <strong className="block truncate text-sm text-ink">{draft.customerName}</strong>
                      <span className="block truncate text-muted">{draft.draftNumber} &middot; {draft.title}</span>
                    </span>
                    <span><StatusBadge tone={statusBadgeTone(draft.status)}>{statusLabel(draft.status)}</StatusBadge></span>
                    <span className="font-semibold tabular-nums sm:text-right">
                      {formatMoney(draft.estimatedTotal, 'ETB')}
                      {!draft.pricingComplete && <span className="ml-1 text-warning">(Partial)</span>}
                    </span>
                    <ArrowRight size={15} className="justify-self-end text-brand" />
                  </button>
                ))}
              </div>
              <PaginationControls page={page.page} pageCount={page.pageCount} pageSize={page.pageSize}
                totalItems={page.totalItems} onPageChange={page.setPage} label="drafts" />
            </>
          )}
        </section>
      )}

      {!showBuilder && activeDraft && (
        <div key={activeDraft.id} className="space-y-3">
              <div className="rounded-xl border border-line bg-surface p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-base font-semibold text-ink">
                        {activeDraft.draftNumber} — {activeDraft.title}
                      </h4>
                      <StatusBadge tone={statusBadgeTone(activeDraft.status)}>
                        {statusLabel(activeDraft.status)}
                      </StatusBadge>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                      <span>
                        Customer: <strong className="text-ink">{activeDraft.customerName}</strong>
                      </span>
                      <span>· Invoice: <strong className="text-ink">Not issued yet</strong></span>
                      <span>· Customer Warranty: <strong className="text-warning">Pending Invoice</strong></span>
                      {activeDraft.officialOdooQuoteRef && <span>Odoo #{activeDraft.officialOdooQuoteRef}</span>}
                      {activeDraft.isSynthetic && <StatusBadge tone="warning">Sample data</StatusBadge>}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleExportPdf(activeDraft)}
                      className="inline-flex items-center gap-1 rounded-md border border-edge bg-wash px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-brand-soft"
                    >
                      <Download className="h-3.5 w-3.5" />
                      PDF
                    </button>
                    {onOpenAiWithPrompt && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenAiWithPrompt(
                            `Review quotation draft ${activeDraft.draftNumber} for ${activeDraft.customerName}. Verify compatibility, stock constraints, and missing prerequisites before Odoo 18 handoff. Lines: ${activeDraft.lines.map((l) => `${l.sku} x${l.quantity}`).join(', ')}.`,
                            {
                              activeCustomerId: activeDraft.customerId,
                              activeIntakeId: activeDraft.intakeId,
                              activeDraftId: activeDraft.id,
                              label: `${activeDraft.draftNumber} — ${activeDraft.customerName}`,
                            },
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-edge bg-wash px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-brand-soft"
                      >
                        <Sparkles className="h-3.5 w-3.5 text-brand" />
                        Review with AI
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
                                buildEditedActiveLines(activeDraft.lines),
                                'Pending Review',
                                showCommercialEditor,
                              )
                            }
                            className="rounded-md border border-brand bg-wash px-2.5 py-1.5 text-xs font-medium text-brand hover:bg-brand-soft"
                          >
                            {ACTIONS.submitForReview}
                          </button>
                        )}
                        {activeDraft.status !== 'Handoff Queued (Odoo Pending)' && (
                          <button
                            type="button"
                            disabled={updatingDraft || hasUnsavedEdits || hasLocalProducts}
                            title={hasUnsavedEdits ? 'Save changes first' : ACTION_HINTS.confirmAndSendToOdoo}
                            onClick={() => {
                              setHandoffDraft(activeDraft);
                              setHandoffAck(false);
                              setCustomerPrereqAck(false);
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-brand px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
                          >
                            Send to Odoo
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => { if (window.confirm('Delete this draft?')) void handleDeleteDraft(activeDraft.id); }}
                          className="rounded-md border border-line p-1.5 text-slate-400 hover:border-danger/25 hover:text-danger"
                          title="Delete draft"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {hasLocalProducts && <p className="mt-2 text-xs text-warning">Custom ETB prices or local items stay in local drafts until confirmed with matching Odoo products.</p>}
                {hasUnsavedEdits && <p className="mt-2 text-xs text-warning">Save your changes before sending to Odoo.</p>}
                <details className="amu-options mt-3">
                  <summary>Addresses, dates and notes</summary>
                <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-b border-line pb-3 text-[11px] sm:grid-cols-3">
                  <div><strong>Payment terms</strong><div>{activeDraft.paymentTerms}</div></div>
                  <div>
                    <div className="font-semibold text-ink">Invoice Address</div>
                    <div className={activeDraft.invoiceAddressName ? 'text-slate-700' : 'text-slate-500'}>
                      {activeDraft.invoiceAddressName || 'Confirm in Odoo'}
                    </div>
                  </div>
                  <div>
                    <div className="font-semibold text-ink">Delivery Address</div>
                    <div className={activeDraft.deliveryAddressName ? 'text-slate-700' : 'text-slate-500'}>
                      {activeDraft.deliveryAddressName || 'Confirm in Odoo'}
                    </div>
                  </div>
                  <div>
                    <div className="font-semibold text-ink">Quotation Date</div>
                    <div className="text-slate-600 tabular-nums">
                      {activeDraft.quotationDate ||
                        (activeDraft.createdAt ? new Date(activeDraft.createdAt).toLocaleDateString() : 'Draft')}
                    </div>
                  </div>
                  <div>
                    <div className="font-semibold text-ink">Expiration Date</div>
                    <div className={activeDraft.validityDate ? 'text-slate-700 tabular-nums' : 'text-slate-500'}>
                      {activeDraft.validityDate || 'Confirm in Odoo'}
                    </div>
                  </div>
                  <div>
                    <div className="font-semibold text-ink">Pricelist</div>
                    <div className={activeDraft.pricelistName ? 'text-slate-700' : 'text-slate-500'}>
                      {activeDraft.pricelistName || 'Confirm in Odoo'}
                    </div>
                  </div>
                </div>

                {activeDraft.requirementsSnapshot && (
                  <div className="mt-3 rounded-lg border border-edge bg-line px-3 py-2 text-xs text-slate-700">
                    <span className="font-semibold text-ink">Requirements:</span>{' '}
                    {activeDraft.requirementsSnapshot}
                  </div>
                )}

                  {activeDraft.notes && <p className="text-xs text-copy">{activeDraft.notes}</p>}
                </details>

                {activeDraft.compatibilitySummary && (
                  <div className="mt-2 rounded-lg border border-edge bg-line px-3 py-2 text-xs text-slate-700">
                    <span className="font-semibold text-ink">Compatibility Check:</span>{' '}
                    {activeDraft.compatibilitySummary}
                  </div>
                )}



                {activeDraft.handoffStatusMessage && (
                  <div className="mt-3 flex items-start gap-2 rounded-md border border-warning/25 bg-warning-soft px-3 py-2 text-xs text-warning">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                    <span>{activeDraft.handoffStatusMessage}</span>
                  </div>
                )}

                {canCreate && activeDraft.status !== 'Official Odoo Quotation' && showCommercialEditor && (
                  <div className="mt-3 space-y-3 rounded-lg border border-line bg-wash p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-ink">Edit details</span>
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
                          className="w-full rounded-md border border-edge bg-wash px-2.5 py-1.5 text-xs text-ink"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Payment Terms</label>
                        <input
                          type="text"
                          value={editPaymentTerms}
                          onChange={(e) => setEditPaymentTerms(e.target.value)}
                          className="w-full rounded-md border border-edge bg-wash px-2.5 py-1.5 text-xs text-ink"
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
                          className="w-full rounded-md border border-edge bg-wash px-2.5 py-1.5 text-xs tabular-nums"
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
                          className="w-full rounded-md border border-edge bg-wash px-2.5 py-1.5 text-xs tabular-nums"
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Requirements</label>
                        <textarea
                          rows={2}
                          value={editRequirements}
                          onChange={(e) => setEditRequirements(e.target.value)}
                          className="w-full rounded-md border border-edge bg-wash px-2.5 py-1.5 text-xs text-ink"
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Internal Notes</label>
                        <textarea
                          rows={2}
                          value={editNotes}
                          onChange={(e) => setEditNotes(e.target.value)}
                          className="w-full rounded-md border border-edge bg-wash px-2.5 py-1.5 text-xs text-ink"
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-line text-slate-600">
                        <th className="py-2 pr-3 font-semibold">Products</th>
                        <th className="py-2 pr-3 text-right font-semibold">Quantity</th>
                        <th className="py-2 pr-3 text-right font-semibold whitespace-nowrap">Unit Price (ETB)</th>
                        <th className="py-2 pr-3 font-semibold">Stock</th>
                        <th className="py-2 text-right font-semibold">Subtotal</th>
                        {canCreate && activeDraft.status !== 'Official Odoo Quotation' && <th className="py-2 pl-2" />}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {activeDraft.lines.map((line) => (
                        <tr key={line.id}>
                          <td className="py-2.5 pr-3">
                            {canCreate && activeDraft.status !== 'Official Odoo Quotation' ? (
                              <select
                                aria-label={`Product for line ${line.sku}`}
                                value={editingProductId[line.id] ?? line.productId}
                                onChange={(e) => {
                                  const nextPid = e.target.value;
                                  const nextProd = products.find((p) => p.id === nextPid);
                                  setEditingProductId((prev) => ({ ...prev, [line.id]: nextPid }));
                                  if (nextProd && typeof nextProd.sellingPrice === 'number' && Number.isFinite(nextProd.sellingPrice)) {
                                    setEditingUnitPrice((prev) => ({ ...prev, [line.productId]: nextProd.sellingPrice }));
                                  }
                                }}
                                className="w-full min-w-[200px] rounded border border-line bg-wash px-2 py-1 text-xs font-medium text-ink"
                              >
                                {!products.some((p) => p.id === (editingProductId[line.id] ?? line.productId)) && (
                                  <option value={line.productId}>
                                    {line.sku} — {line.productName}
                                  </option>
                                )}
                                {products.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.sku} — {p.name}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <div className="font-medium text-ink">{line.productName}</div>
                            )}
                            <div className="mt-0.5 text-[11px] text-muted">{line.sku} &middot; {line.uomName || 'Unit'}</div>
                            {line.priceProvenance === 'amu-local' && <span className="text-xs text-warning">Custom / local ETB price</span>}
                            {line.priceProvenance === 'synthetic-demo' && !activeDraft.isSynthetic && <span className="text-xs text-warning">Sample price</span>}
                            {line.taxLabel && <div className="text-[11px] text-muted">{line.taxLabel}</div>}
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
                                className="w-16 rounded border border-line bg-wash px-1.5 py-0.5 text-right text-xs tabular-nums"
                              />
                            ) : (
                              line.quantity
                            )}
                          </td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">
                            {canCreate && activeDraft.status !== 'Official Odoo Quotation' ? (
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                aria-label={`Unit price ETB for ${line.productName}`}
                                value={editingUnitPrice[line.productId] ?? ''}
                                placeholder={line.unitPrice !== null ? String(line.unitPrice) : '0'}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const parsed = raw === '' ? undefined : Math.max(0, Number(raw) || 0);
                                  setEditingUnitPrice((prev) => ({
                                    ...prev,
                                    [line.productId]: parsed,
                                  }));
                                }}
                                className="w-28 rounded border border-line bg-wash px-2 py-0.5 text-right text-xs tabular-nums"
                              />
                            ) : (
                              formatMoney(line.unitPrice, 'ETB')
                            )}
                          </td>
                          <td className="py-2.5 pr-3 text-[11px] text-slate-600">
                            {line.stockStatus || 'Unknown'}
                          </td>
                          <td className="py-2.5 text-right font-semibold tabular-nums text-ink whitespace-nowrap">
                            {formatMoney(
                              (editingUnitPrice[line.productId] ?? line.unitPrice) !== null &&
                                (editingUnitPrice[line.productId] ?? line.unitPrice) !== undefined
                                ? Number(
                                    (
                                      (editingUnitPrice[line.productId] ?? line.unitPrice ?? 0) *
                                      (editingQty[line.productId] ?? line.quantity) *
                                      (1 - (line.discountPct ?? 0) / 100)
                                    ).toFixed(2),
                                  )
                                : null,
                              'ETB',
                            )}
                          </td>
                          {canCreate && activeDraft.status !== 'Official Odoo Quotation' && (
                            <td className="py-2.5 pl-2 text-right">
                              {activeDraft.lines.length > 1 && (
                                <button
                                  type="button"
                                  disabled={updatingDraft}
                                  onClick={() =>
                                    void handlePersistLineEdits(
                                      buildEditedActiveLines(
                                        activeDraft.lines.filter((l) => l.productId !== line.productId),
                                      ),
                                    )
                                  }
                                  className="text-slate-400 hover:text-danger"
                                  title="Remove product"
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
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <select
                        value={addExistingProductId}
                        onChange={(e) => setAddExistingProductId(e.target.value)}
                        className="rounded-md border border-edge bg-wash px-2 py-1 text-xs"
                      >
                        <option value="">Choose a product...</option>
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
                          const merged: Array<{ productId: string; quantity: number; unitPrice?: number; compatibilityNote?: string }> =
                            buildEditedActiveLines(activeDraft.lines);
                          const found = merged.find((m) => m.productId === addExistingProductId);
                          if (found) found.quantity += 1;
                          else merged.push({ productId: addExistingProductId, quantity: 1 });
                          setAddExistingProductId('');
                          void handlePersistLineEdits(merged);
                        }}
                        className="rounded-md border border-edge bg-wash px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-brand-soft disabled:opacity-50"
                      >
                        Add
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowCommercialEditor((v) => !v)}
                        className="rounded-md border border-edge bg-wash px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-brand-soft"
                      >
                        {showCommercialEditor ? 'Hide details' : 'Edit details'}
                      </button>
                      <button
                        type="button"
                        disabled={updatingDraft}
                        onClick={() =>
                          void handlePersistLineEdits(
                            buildEditedActiveLines(activeDraft.lines),
                            undefined,
                            showCommercialEditor,
                          )
                        }
                        className="rounded-md bg-brand px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-dark disabled:opacity-50"
                      >
                        {updatingDraft ? 'Saving...' : 'Save changes'}
                      </button>
                    </div>
                  </div>
                )}

                <div className="mt-4 flex flex-wrap justify-between gap-4 border-t border-edge pt-3 text-xs">
                  <div className="max-w-md text-[11px] text-slate-500">
                    {activeDraft.taxNote}
                    {activeDraft.unavailablePriceCount > 0 && (
                      <div className="mt-1 font-medium text-warning">
                        {activeDraft.unavailablePriceCount} line item(s) have no verified price; totals exclude unavailable items.
                      </div>
                    )}
                  </div>
                  <div className="space-y-1 text-right tabular-nums">
                    <div className="text-slate-600">
                      Subtotal:{' '}
                      <span className="font-medium text-ink">
                        {formatMoney(hasUnsavedEdits ? activePreviewSubtotal : activeDraft.subtotal, 'ETB')}
                      </span>
                    </div>
                    {activeDiscPct > 0 && (
                      <div className="text-slate-600">
                        Discount ({activeDiscPct}%):{' '}
                        <span className="font-medium text-ink">
                          -{formatMoney(hasUnsavedEdits ? activePreviewDiscount : activeDraft.discountAmount, 'ETB')}
                        </span>
                      </div>
                    )}
                    {typeof activeDraft.estimatedTaxAmount === 'number' && (
                      <div className="text-slate-600">
                        Taxes (Odoo):{' '}
                        <span className="font-medium text-ink">
                          {formatMoney(activeDraft.estimatedTaxAmount, 'ETB')}
                        </span>
                      </div>
                    )}
                    {activeDelivery > 0 && (
                      <div className="text-slate-600">
                        Delivery:{' '}
                        <span className="font-medium text-ink">
                          {formatMoney(hasUnsavedEdits ? activeDelivery : activeDraft.deliveryFee, 'ETB')}
                        </span>
                      </div>
                    )}
                    <div className="text-sm font-bold text-ink">
                      {activeDraft.officialOdooQuoteRef ? 'Official total: ' : 'Quotation total: '}
                      {formatMoney(hasUnsavedEdits ? activePreviewTotal : activeDraft.estimatedTotal, 'ETB')}
                    </div>
                  </div>
                </div>
              </div>

          <details className="amu-options" onToggle={(event) => setShowHistory(event.currentTarget.open)}>
            <summary>Customer activity</summary>
            {showHistory && <CustomerInteractionsPanel
              customerId={activeDraft.customerId}
              intakeId={activeDraft.intakeId}
              entityName={activeDraft.customerName}
              entityLabel={activeDraft.customerSource === 'amu-intake' ? 'Customer request' : 'Customer'}
              branchId={activeDraft.branchId}
              compact
              onAnalyzeWithAi={onOpenAiWithPrompt}
            />}
          </details>
        </div>
      )}

      {handoffDraft && (
        <div className="amu-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
          <div role="dialog" aria-modal="true" aria-label="Send to Odoo" className="w-full max-w-md amu-section-band rounded-xl p-5 shadow-lg">
            <h4 className="text-sm font-semibold text-ink">
              Send to Odoo?
            </h4>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              Send draft <strong>{handoffDraft.draftNumber}</strong> for{' '}
              <strong>{handoffDraft.customerName}</strong> ({handoffDraft.lines.length} products) to Odoo.
            </p>
            <p className="mt-2 rounded-md border border-warning/25 bg-warning-soft px-3 py-2 text-xs text-warning">
              If Odoo is offline, the draft will wait in the queue. It becomes official only after Odoo issues a quote number.
            </p>

            {handoffDraft.customerSource === 'amu-intake' && !handoffDraft.officialOdooCustomerId && (
              <label className="mt-3 flex items-start gap-2 text-xs text-warning">
                <input
                  type="checkbox"
                  checked={customerPrereqAck}
                  onChange={(e) => setCustomerPrereqAck(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I understand this customer must be created in Odoo first.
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
                I have checked the details and understand this may create an official quote in Odoo.
              </span>
            </label>

            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setHandoffDraft(null);
                  setHandoffAck(false);
                  setCustomerPrereqAck(false);
                }}
                className="rounded-md border border-edge bg-wash px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-brand-soft"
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
                className="rounded-md bg-brand px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-dark disabled:opacity-50"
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
