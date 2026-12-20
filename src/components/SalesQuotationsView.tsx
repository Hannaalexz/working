import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Download,
  FileText,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { calculateQuotationDeterministic } from '../engines/pricingAndAssets.ts';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import { apiRequestJson } from '../lib/firebase.ts';
import {
  deleteAdvisoryDraft,
  listAdvisoryDrafts,
  makeId,
  saveAdvisoryDraft,
  type WorkspaceDataset,
} from '../services/enterpriseData.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type AdvisoryDraftRecord,
  type AiWorkflowLaunchContext,
  type AuthContext,
  type FilteredProduct,
  type FilteredQuotation,
  type RolePermissions,
  type SolutionQuotationHandoff,
} from '../types/enterprise.ts';
import { exportQuotationPdf } from '../utils/exportReports.ts';
import { QuotationDraftsPanel } from './QuotationDraftsPanel.tsx';
import {
  EmptyState,
  PageHeader,
  PaginationControls,
  StatusBadge,
  SystemNotice,
  ViewTabs,
} from './ui/WorkspacePrimitives.tsx';

interface Props {
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions?: RolePermissions;
  authUid?: string;
  authContext?: AuthContext;
  branchFilter: string;
  handoff?: SolutionQuotationHandoff | null;
  onClearHandoff?: () => void;
  focusedCustomerId?: string;
  focusedIntakeId?: string;
  onClearFocusedCustomer?: () => void;
  onClearFocusedIntake?: () => void;
  onOpenProductCatalog?: () => void;
  onRefreshData: () => Promise<void>;
  onOpenAiWithPrompt: (prompt: string, context?: AiWorkflowLaunchContext) => void;
}

interface QuotationDraftApiResponse {
  advisoryOnly: true;
  status: 'Draft';
  officialSystemOfRecord: string;
  customerId: string;
  customerName: string;
  branchId: string;
  paymentTerms?: string;
  notes?: string;
  items: FilteredQuotation['items'];
  subtotal: number;
  discountPct: number;
  discountAmount?: number;
  taxAmount: number;
  deliveryFee: number;
  totalAmount: number;
  estimatedMarginPct?: number;
  stockWarnings?: string[];
  requiresApproval?: boolean;
  approvalReasons?: string[];
  disclaimer?: string;
}

function parseSavedQuotationDraft(record: AdvisoryDraftRecord): FilteredQuotation | null {
  try {
    const parsed = JSON.parse(record.payloadJson) as Partial<FilteredQuotation>;
    if (!parsed || !Array.isArray(parsed.items)) return null;
    return {
      id: record.id,
      quoteNumber: parsed.quoteNumber || `DRAFT-${record.id.slice(-6).toUpperCase()}`,
      version: typeof parsed.version === 'number' ? parsed.version : 1,
      customerId: parsed.customerId || '',
      customerName: parsed.customerName || 'Customer',
      branchId: record.branchId || parsed.branchId || '',
      status: 'Draft',
      items: parsed.items,
      subtotal: Number(parsed.subtotal ?? 0),
      discountPct: Number(parsed.discountPct ?? 0),
      taxAmount: Number(parsed.taxAmount ?? 0),
      deliveryFee: Number(parsed.deliveryFee ?? 0),
      totalAmount: Number(parsed.totalAmount ?? 0),
      ...(typeof parsed.estimatedMarginPct === 'number'
        ? { estimatedMarginPct: parsed.estimatedMarginPct }
        : {}),
      paymentTerms: parsed.paymentTerms || 'Net 30 Corporate PO',
      notes: parsed.notes || '',
      createdByUid: record.ownerUid,
    };
  } catch {
    return null;
  }
}

export const SalesQuotationsView: React.FC<Props> = ({
  data,
  role,
  permissions,
  authUid,
  authContext,
  branchFilter,
  handoff,
  onClearHandoff,
  focusedCustomerId,
  focusedIntakeId,
  onClearFocusedCustomer,
  onClearFocusedIntake,
  onOpenProductCatalog,
  onOpenAiWithPrompt,
}) => {
  const [tab, setTab] = useState<'amu-drafts' | 'quotations' | 'builder'>('amu-drafts');

  useEffect(() => {
    if (focusedIntakeId || focusedCustomerId || handoff) {
      setTab('amu-drafts');
    }
  }, [focusedIntakeId, focusedCustomerId, handoff]);

  // Advisory Draft Builder state (persisted via AdvisoryDraftRepository, never written to Odoo)
  const [customerId, setCustomerId] = useState(() => data.customers[0]?.id || '');
  const [quoteBranchId, setQuoteBranchId] = useState(() => branchFilter || data.branches[0]?.id || '');
  const [discountPct, setDiscountPct] = useState<number>(5);
  const [deliveryFee, setDeliveryFee] = useState<number>(0);
  const [paymentTerms, setPaymentTerms] = useState('Net 30 Corporate PO');
  const [notes, setNotes] = useState('');
  const [lineItems, setLineItems] = useState<Array<{ productId: string; quantity: number }>>(() =>
    data.products[0] ? [{ productId: data.products[0].id, quantity: 2 }] : [],
  );
  const [savedDrafts, setSavedDrafts] = useState<FilteredQuotation[]>([]);
  const [draftsLoading, setDraftsLoading] = useState(false);
  const [draftsError, setDraftsError] = useState('');
  const [savingDraft, setSavingDraft] = useState(false);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [editingDraftNumber, setEditingDraftNumber] = useState<string | null>(null);
  const [editingDraftVersion, setEditingDraftVersion] = useState<number>(1);
  const [handoffBanner, setHandoffBanner] = useState<string>('');
  const [serverDraftWarnings, setServerDraftWarnings] = useState<{
    stockWarnings: string[];
    requiresApproval: boolean;
    approvalReasons: string[];
    disclaimer?: string;
  } | null>(null);
  const [serverPolicyState, setServerPolicyState] = useState<{
    loading: boolean;
    ok?: boolean;
    message?: string;
  }>({ loading: false });
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const perms = permissions ?? ROLE_PERMISSIONS[role];
  const effectiveUid = authUid || authContext?.uid || '';
  const effectiveCustomerId = data.customers.some((c) => c.id === customerId)
    ? customerId
    : (data.customers[0]?.id || '');
  const effectiveBranchId = data.branches.some((b) => b.id === quoteBranchId)
    ? quoteBranchId
    : branchFilter && data.branches.some((b) => b.id === branchFilter)
      ? branchFilter
      : (data.branches[0]?.id || '');

  // Load persisted advisory quotation drafts filtered by authorized branch scope
  useEffect(() => {
    let active = true;
    if (!effectiveUid) {
      setSavedDrafts([]);
      return;
    }
    setDraftsLoading(true);
    setDraftsError('');
    void listAdvisoryDrafts(effectiveUid, 'quotation')
      .then((records) => {
        if (!active) return;
        const allowedBranchIds = new Set(authContext?.allowedBranchIds ?? []);
        const allowAll = authContext?.allowAllBranches ?? true;
        const filtered = records
          .filter((record) => allowAll || allowedBranchIds.has(record.branchId))
          .filter((record) => !branchFilter || branchFilter === 'all' || record.branchId === branchFilter)
          .map(parseSavedQuotationDraft)
          .filter((item): item is FilteredQuotation => Boolean(item));
        setSavedDrafts(filtered);
      })
      .catch((loadErr: unknown) => {
        if (!active) return;
        setDraftsError(
          loadErr instanceof Error
            ? `Unable to load saved advisory drafts: ${loadErr.message}`
            : 'Unable to load saved advisory drafts from repository.',
        );
      })
      .finally(() => {
        if (active) setDraftsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [effectiveUid, authContext?.allowAllBranches, authContext?.allowedBranchIds, branchFilter]);

  // Apply validated Solution Builder -> Quotation Draft handoff
  useEffect(() => {
    if (!handoff) return;
    const validItems = handoff.items
      .map((item) => {
        const match =
          data.products.find((p) => p.id === item.productId) ??
          data.products.find((p) => p.sku === item.sku);
        return match ? { productId: match.id, quantity: Math.max(1, Math.min(500, item.quantity)) } : null;
      })
      .filter((entry): entry is { productId: string; quantity: number } => Boolean(entry));

    if (validItems.length > 0) {
      setLineItems(validItems);
    }
    if (handoff.customerName) {
      const normalized = handoff.customerName.trim().toLowerCase();
      const matchedCustomer = data.customers.find(
        (c) => c.name.toLowerCase() === normalized || c.name.toLowerCase().includes(normalized),
      );
      if (matchedCustomer) setCustomerId(matchedCustomer.id);
    }
    if (handoff.targetBranchId && data.branches.some((b) => b.id === handoff.targetBranchId)) {
      setQuoteBranchId(handoff.targetBranchId);
    }
    const compatNote = [
      `Solution Builder handoff: ${handoff.solutionTitle} (${handoff.sourceSolutionId}).`,
      `Compatibility status: ${handoff.compatibilityStatus} — ${handoff.compatibilitySummary}`,
      handoff.requirementsNotes ? `Requirements: ${handoff.requirementsNotes}` : '',
    ]
      .filter(Boolean)
      .join(' ');
    setNotes(compatNote);
    setHandoffBanner(
      `Loaded ${validItems.length} item(s) from Solution Builder "${handoff.solutionTitle}" (Compatibility: ${handoff.compatibilityStatus}).`,
    );
    setEditingDraftId(null);
    setEditingDraftNumber(null);
    setEditingDraftVersion(1);
    setServerDraftWarnings(null);
    setTab('builder');
    onClearHandoff?.();
  }, [handoff, data.products, data.customers, data.branches, onClearHandoff]);

  // Apply Customer 360° -> Quotation Draft focus
  useEffect(() => {
    if (!focusedCustomerId) return;
    if (data.customers.some((c) => c.id === focusedCustomerId)) {
      setCustomerId(focusedCustomerId);
      setTab('builder');
    }
    onClearFocusedCustomer?.();
  }, [focusedCustomerId, data.customers, onClearFocusedCustomer]);

  const draftPage = usePaginatedItems(savedDrafts, 5);
  const quotationPage = usePaginatedItems(data.quotations, 10);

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

  function addLineItem(prod?: FilteredProduct) {
    const target = prod ?? data.products[0];
    if (!target) return;
    setLineItems((prev) => {
      const existing = prev.find((l) => l.productId === target.id);
      if (existing) {
        return prev.map((l) =>
          l.productId === target.id ? { ...l, quantity: Math.min(500, l.quantity + 1) } : l,
        );
      }
      return [...prev, { productId: target.id, quantity: 1 }];
    });
    setTab('builder');
  }

  function buildDraftPreview(): FilteredQuotation | null {
    if (!perms.createQuotations) {
      setError(`Role ${role} is not permitted to prepare quotation drafts.`);
      return null;
    }
    const cust = data.customers.find((c) => c.id === effectiveCustomerId) ?? data.customers[0];
    if (!cust || calc.items.length === 0) {
      setError('Select a customer and at least one product line item.');
      return null;
    }
    const draftNumber =
      editingDraftNumber ||
      `DRAFT-${new Date().getFullYear()}-${String(savedDrafts.length + 1).padStart(3, '0')}`;
    return {
      id: editingDraftId || makeId('qdraft'),
      quoteNumber: draftNumber,
      version: editingDraftId ? editingDraftVersion + 1 : 1,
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
      createdByUid: effectiveUid || 'session',
    };
  }

  async function handleSaveServerValidatedDraft() {
    setError('');
    setFeedback('');
    setDraftsError('');
    if (!perms.createQuotations) {
      setError(`Role ${role} is not permitted to prepare quotation drafts.`);
      return;
    }
    const cust = data.customers.find((c) => c.id === effectiveCustomerId);
    if (!cust || lineItems.length === 0 || !effectiveBranchId) {
      setError('Select a customer, branch, and at least one product line item.');
      return;
    }

    setSavingDraft(true);
    try {
      const serverDraft = await apiRequestJson<QuotationDraftApiResponse>(
        '/api/sales-copilot/quotation-draft',
        {
          method: 'POST',
          body: JSON.stringify({
            customerId: cust.id,
            branchId: effectiveBranchId,
            items: lineItems.map((item) => ({
              productId: item.productId,
              quantity: Math.max(1, Math.min(500, Math.round(item.quantity))),
            })),
            discountPct: Math.max(0, Math.min(50, discountPct)),
            deliveryFee: Math.max(0, deliveryFee),
            ...(paymentTerms.trim() ? { paymentTerms: paymentTerms.trim() } : {}),
            ...(notes.trim() ? { notes: notes.trim() } : {}),
          }),
        },
      );

      setServerDraftWarnings({
        stockWarnings: serverDraft.stockWarnings ?? [],
        requiresApproval: Boolean(serverDraft.requiresApproval),
        approvalReasons: serverDraft.approvalReasons ?? [],
        disclaimer: serverDraft.disclaimer,
      });

      const draftId = editingDraftId || makeId('qdraft');
      const draftNumber =
        editingDraftNumber ||
        `DRAFT-${new Date().getFullYear()}-${String(savedDrafts.length + 1).padStart(3, '0')}`;
      const nextVersion = editingDraftId ? editingDraftVersion + 1 : 1;

      const draftRecord: FilteredQuotation = {
        id: draftId,
        quoteNumber: draftNumber,
        version: nextVersion,
        customerId: serverDraft.customerId,
        customerName: serverDraft.customerName,
        branchId: serverDraft.branchId,
        status: 'Draft',
        items: serverDraft.items,
        subtotal: serverDraft.subtotal,
        discountPct: serverDraft.discountPct,
        taxAmount: serverDraft.taxAmount,
        deliveryFee: serverDraft.deliveryFee,
        totalAmount: serverDraft.totalAmount,
        ...(perms.viewCostsAndMargins && typeof serverDraft.estimatedMarginPct === 'number'
          ? { estimatedMarginPct: serverDraft.estimatedMarginPct }
          : {}),
        paymentTerms: serverDraft.paymentTerms ?? paymentTerms,
        notes:
          serverDraft.notes ??
          (notes.trim() || 'Advisory Draft Proposal (Draft Only). Official quotation must be created in Odoo 18.'),
        createdByUid: effectiveUid || 'session',
      };

      if (!effectiveUid) {
        setSavedDrafts((prev) => [draftRecord, ...prev.filter((d) => d.id !== draftRecord.id)]);
        setDraftsError('Signed-in user ID unavailable — draft could not be persisted across reloads.');
        setFeedback(`Server-validated draft ${draftRecord.quoteNumber} created for this session only.`);
        return;
      }

      try {
        await saveAdvisoryDraft(effectiveUid, {
          id: draftId,
          branchId: draftRecord.branchId,
          draftType: 'quotation',
          title: `${draftRecord.quoteNumber} · ${draftRecord.customerName}`,
          payloadJson: JSON.stringify(draftRecord),
        });
        setSavedDrafts((prev) => {
          const rest = prev.filter((item) => item.id !== draftRecord.id);
          return [draftRecord, ...rest];
        });
        setEditingDraftId(null);
        setEditingDraftNumber(null);
        setEditingDraftVersion(1);
        setFeedback(
          `Saved server-validated Advisory Draft ${draftRecord.quoteNumber} (v${draftRecord.version}). This is not an official Odoo 18 quotation.`,
        );
      } catch (persistErr) {
        setDraftsError(
          persistErr instanceof Error
            ? `Draft validated on server, but failed to persist: ${persistErr.message}`
            : 'Draft validated on server, but failed to persist to repository.',
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create server-validated quotation draft.');
    } finally {
      setSavingDraft(false);
    }
  }

  function handleEditSavedDraft(draft: FilteredQuotation) {
    setEditingDraftId(draft.id);
    setEditingDraftNumber(draft.quoteNumber);
    setEditingDraftVersion(draft.version);
    setCustomerId(draft.customerId);
    setQuoteBranchId(draft.branchId);
    setDiscountPct(draft.discountPct);
    setDeliveryFee(draft.deliveryFee ?? 0);
    setPaymentTerms(draft.paymentTerms ?? 'Net 30 Corporate PO');
    setNotes(draft.notes ?? '');
    setLineItems(
      draft.items.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
      })),
    );
    setTab('builder');
    setFeedback(`Editing ${draft.quoteNumber} (v${draft.version}). Save to validate and update the persisted advisory draft.`);
  }

  async function handleDeleteSavedDraft(draft: FilteredQuotation) {
    setError('');
    setDraftsError('');
    if (!effectiveUid) {
      setSavedDrafts((prev) => prev.filter((item) => item.id !== draft.id));
      return;
    }
    try {
      await deleteAdvisoryDraft(effectiveUid, draft.id);
      setSavedDrafts((prev) => prev.filter((item) => item.id !== draft.id));
      if (editingDraftId === draft.id) {
        setEditingDraftId(null);
        setEditingDraftNumber(null);
        setEditingDraftVersion(1);
      }
      setFeedback(`Deleted advisory draft ${draft.quoteNumber}.`);
    } catch (deleteErr) {
      setDraftsError(
        deleteErr instanceof Error
          ? `Unable to delete draft ${draft.quoteNumber}: ${deleteErr.message}`
          : `Unable to delete draft ${draft.quoteNumber}.`,
      );
    }
  }

  function handleDownloadCurrentDraftPdf() {
    setError('');
    const draft = buildDraftPreview();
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
      <PageHeader
        title="Sales & Quotations"
        subtitle="Prepare server-validated advisory quotation drafts. Official quotations, approvals, and sales orders remain in Odoo 18."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ViewTabs
              label="Sales workspaces"
              activeId={tab}
              onChange={setTab}
              items={[
                { id: 'amu-drafts', label: 'AMU Draft Workspace' },
                { id: 'quotations', label: `Quotation pipeline (${data.quotations.length})` },
                { id: 'builder', label: `Legacy calculator (${savedDrafts.length})` },
              ]}
            />
            {onOpenProductCatalog && (
              <button
                type="button"
                onClick={onOpenProductCatalog}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-xs font-medium text-slate-700 hover:bg-blue-50"
              >
                Browse Product Discovery
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                onOpenAiWithPrompt(
                  'Recommend a multifunction printer with duplex and network connectivity for a bank branch handling 10,000 pages monthly and prepare a quotation draft.',
                )
              }
              className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#2563eb] px-3 py-2 text-xs font-medium text-white hover:bg-[#1d4ed8]"
            >
              <Sparkles className="h-3.5 w-3.5" />
              AI Quote Copilot
            </button>
          </div>
        }
      />

      <SystemNotice tone="warning" title="Advisory drafts only">
        Saved proposals are validated via <code>/api/sales-copilot/quotation-draft</code> and stored per user in the AMU advisory draft repository. Official quotations, discount approvals, and sales orders must be created in Odoo 18.
      </SystemNotice>

      {handoffBanner && (
        <SystemNotice tone="info" title="Loaded from Solution Builder">
          {handoffBanner}
        </SystemNotice>
      )}
      {error && (
        <SystemNotice tone="error" title="Quotation action failed">{error}</SystemNotice>
      )}
      {draftsError && (
        <SystemNotice tone="error" title="Advisory draft storage notice">{draftsError}</SystemNotice>
      )}
      {feedback && (
        <SystemNotice tone="success">{feedback}</SystemNotice>
      )}

      {tab === 'amu-drafts' && (
        <QuotationDraftsPanel
          customers={data.customers}
          products={data.products}
          branchFilter={branchFilter}
          defaultBranchId={authContext?.branchId || data.branches[0]?.id || 'branch_addis_hq'}
          isSynthetic={Boolean(data.provenance?.isSynthetic)}
          canCreate={Boolean(permissions?.createQuotations ?? ROLE_PERMISSIONS[role]?.createQuotations)}
          focusedCustomerId={focusedCustomerId}
          focusedIntakeId={focusedIntakeId}
          handoff={handoff}
          onClearFocusedCustomer={onClearFocusedCustomer}
          onClearFocusedIntake={onClearFocusedIntake}
          onClearHandoff={onClearHandoff}
          onOpenAiWithPrompt={onOpenAiWithPrompt}
        />
      )}

      {tab === 'quotations' && (
        <div className="space-y-6">
          <div className="amu-section-band rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#0f2544]">
                  Saved Advisory Draft Proposals ({savedDrafts.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Persisted across reloads for your account and authorized branch scope. Not official Odoo 18 quotations.
                </p>
              </div>
              {draftsLoading && (
                <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  Loading drafts…
                </span>
              )}
            </div>
            {savedDrafts.length === 0 ? (
              <p className="rounded-lg bg-[#e6eef8] px-3 py-3 text-xs text-slate-500">
                No saved advisory quotation drafts in the current branch scope. Use Draft builder to prepare one.
              </p>
            ) : (
              <>
                <div className="divide-y divide-[#cad9ee]">
                  {draftPage.pageItems.map((d) => (
                    <div key={d.id} className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 font-semibold text-[#0f2544]">
                          <span className="font-mono">{d.quoteNumber} v{d.version}</span>
                          <span>· {d.customerName}</span>
                          <StatusBadge tone="warning">Advisory Draft — Not Official</StatusBadge>
                        </div>
                        <div className="text-slate-600 mt-0.5">
                          {d.items.map((i) => `${i.quantity}× ${i.sku}`).join(' · ')} · Est. Total{' '}
                          <span className="font-mono font-semibold">${d.totalAmount.toLocaleString()}</span>
                          <span className="ml-2 text-slate-400">Branch: {d.branchId}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleEditSavedDraft(d)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#2563eb] bg-blue-50 hover:bg-slate-200/70 border border-[#bfd1ea] rounded-md"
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
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-[#dce8f8] hover:bg-slate-200 rounded-md"
                        >
                          <Download className="w-3 h-3" />
                          Draft PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSavedDraft(d)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-500 hover:text-red-700"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <PaginationControls
                  page={draftPage.page}
                  pageCount={draftPage.pageCount}
                  pageSize={draftPage.pageSize}
                  totalItems={draftPage.totalItems}
                  onPageChange={draftPage.setPage}
                  label="draft proposals"
                />
              </>
            )}
          </div>

          <div className="amu-section-band rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#bfd1ea] bg-[#e6eef8] flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700">Quotation Pipeline Snapshot (Read-Only)</span>
              <span className="text-slate-500">Approvals &amp; conversions belong in Odoo 18</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#bfd1ea] bg-[#e6eef8] text-slate-500">
                    <th className="py-3 px-4 font-medium">Quote #</th>
                    <th className="py-3 px-3 font-medium">Customer</th>
                    <th className="py-3 px-3 font-medium">Items</th>
                    <th className="py-3 px-3 font-medium text-right">Discount</th>
                    <th className="py-3 px-3 font-medium text-right">Total</th>
                    <th className="py-3 px-3 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium text-right">Export / Odoo 18</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#cad9ee]">
                  {data.quotations.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-4">
                        <EmptyState title="No quotation records">No quotations are available in the current authorized branch scope.</EmptyState>
                      </td>
                    </tr>
                  ) : (
                    quotationPage.pageItems.map((q) => (
                      <tr key={q.id} className="hover:bg-blue-50">
                        <td className="py-3 px-4 font-mono font-semibold text-[#0f2544]">
                          {q.quoteNumber} <span className="text-slate-400">v{q.version}</span>
                        </td>
                        <td className="py-3 px-3 font-medium text-[#0f2544]">{q.customerName}</td>
                        <td className="py-3 px-3 text-slate-600">
                          {q.items.map((i) => `${i.quantity}× ${i.sku}`).join(' · ')}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">{q.discountPct}%</td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-[#0f2544]">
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
                                    : 'text-[#2563eb]'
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
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-[#dce8f8] hover:bg-slate-200 rounded-md"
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
            <PaginationControls
              page={quotationPage.page}
              pageCount={quotationPage.pageCount}
              pageSize={quotationPage.pageSize}
              totalItems={quotationPage.totalItems}
              onPageChange={quotationPage.setPage}
              label="quotations"
            />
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
            <div className="lg:col-span-2 amu-section-band rounded-xl p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-[#0f2544]">
                  {editingDraftNumber
                    ? `Edit Advisory Draft ${editingDraftNumber}`
                    : 'Prepare Advisory Draft Proposal (Draft Only)'}
                </h2>
                {onOpenProductCatalog && (
                  <button
                    type="button"
                    onClick={onOpenProductCatalog}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#2563eb] hover:underline"
                  >
                    Browse Product Discovery →
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Customer Account</label>
                  <select
                    value={effectiveCustomerId}
                    onChange={(e) => setCustomerId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#b0c6e3] rounded-md"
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
                    className="w-full px-3 py-2 text-sm border border-[#b0c6e3] rounded-md"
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
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#2563eb] hover:text-[#2563eb]"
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
                      className="flex-1 px-3 py-2 text-sm border border-[#b0c6e3] rounded-md"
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
                            i === idx ? { ...l, quantity: Math.max(1, Math.min(500, Number(e.target.value) || 1)) } : l,
                          ),
                        )
                      }
                      className="w-24 px-3 py-2 text-sm border border-[#b0c6e3] rounded-md font-mono tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => setLineItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-2 text-slate-400 hover:text-red-700"
                      aria-label="Remove line item"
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
                    className="w-full px-3 py-2 text-sm border border-[#b0c6e3] rounded-md font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Delivery Estimate ($)</label>
                  <input
                    type="number"
                    min={0}
                    value={deliveryFee}
                    onChange={(e) => setDeliveryFee(Number(e.target.value) || 0)}
                    className="w-full px-3 py-2 text-sm border border-[#b0c6e3] rounded-md font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Payment Terms</label>
                  <input
                    type="text"
                    value={paymentTerms}
                    onChange={(e) => setPaymentTerms(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#b0c6e3] rounded-md"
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
                  className="w-full px-3 py-2 text-sm border border-[#b0c6e3] rounded-md"
                />
              </div>
            </div>

            {/* Advisory Pricing Summary & Policy Gate */}
            <div className="amu-section-band rounded-xl p-5 space-y-4 self-start">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0f2544]">
                <FileText className="w-4 h-4 text-[#2563eb]" />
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
                <div className="pt-2 border-t border-[#bfd1ea] flex justify-between font-semibold text-[#0f2544] text-base">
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

              {(serverDraftWarnings?.stockWarnings ?? calc.stockWarnings).length > 0 && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-800 space-y-1">
                  {(serverDraftWarnings?.stockWarnings ?? calc.stockWarnings).map((w, i) => (
                    <div key={i}>{w}</div>
                  ))}
                </div>
              )}

              {(serverDraftWarnings?.requiresApproval ?? calc.requiresApproval) && (
                <div className="p-3 bg-[#e6eef8] border border-[#bfd1ea] rounded-md text-xs text-slate-700 space-y-1">
                  <div className="font-semibold text-[#0f2544]">Odoo 18 Approval Required If Submitted:</div>
                  {(serverDraftWarnings?.approvalReasons ?? calc.approvalReasons).map((r, i) => (
                    <div key={i}>· {r}</div>
                  ))}
                </div>
              )}

              <div className="space-y-2 pt-2">
                <button
                  type="button"
                  disabled={!perms.createQuotations || calc.items.length === 0 || serverPolicyState.loading}
                  onClick={() => void handleVerifyPricingOnServer()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-[#2563eb] bg-blue-50 border border-[#bfd1ea] hover:bg-slate-200/70 rounded-md disabled:opacity-50"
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
                  disabled={!perms.createQuotations || calc.items.length === 0 || savingDraft}
                  onClick={() => void handleSaveServerValidatedDraft()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#2563eb] hover:bg-[#1d4ed8] rounded-md disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingDraft
                    ? 'Validating & Saving Draft…'
                    : editingDraftId
                      ? 'Validate & Update Advisory Draft'
                      : 'Validate & Save Advisory Draft'}
                </button>
                <button
                  type="button"
                  disabled={!perms.createQuotations || calc.items.length === 0}
                  onClick={handleDownloadCurrentDraftPdf}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-[#dce8f8] hover:bg-slate-200 rounded-md disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Draft Proposal PDF
                </button>
                <p className="text-[11px] text-slate-500">
                  {serverDraftWarnings?.disclaimer ||
                    'Drafts are non-official. Issue official quotations and sales orders in Odoo 18.'}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
