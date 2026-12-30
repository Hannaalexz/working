import React, { useEffect, useMemo, useState } from 'react';
import { toast } from './ui/ToastProvider.tsx';
import {
  Download,
  FileText,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { calculateQuotationDeterministic } from '../engines/pricingAndAssets.ts';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import { apiRequestJson } from '../lib/firebase.ts';

import type { NavigationKey } from '../navigation.ts';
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
import { ProvenanceLabel } from './ui/ProvenanceLabel.tsx';
import {
  EmptyState,
  SearchField,
  PageHeader,
  PaginationControls,
  SystemNotice,
  ViewTabs,
} from './ui/WorkspacePrimitives.tsx';

export type QuotationsSection = 'overview' | 'prepare' | 'drafts' | 'official' | 'followups';

interface Props {
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions?: RolePermissions;
  authUid?: string;
  authContext?: AuthContext;
  branchFilter: string;
  section?: QuotationsSection;
  hideTabs?: boolean;
  onSelectSection?: (key: NavigationKey) => void;
  handoff?: SolutionQuotationHandoff | null;
  onClearHandoff?: () => void;
  focusedCustomerId?: string;
  focusedIntakeId?: string;
  onClearFocusedCustomer?: () => void;
  onClearFocusedIntake?: () => void;
  onOpenProductCatalog?: () => void;
  onOpenDocument?: (doc: import('../types/enterprise.ts').KnowledgeDoc, page?: number) => void;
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
  section,
  hideTabs = false,
  onSelectSection,
  handoff,
  onClearHandoff,
  focusedCustomerId,
  focusedIntakeId,
  onClearFocusedCustomer,
  onClearFocusedIntake,
  onOpenProductCatalog,
  onOpenDocument,
  onOpenAiWithPrompt,
}) => {
  type ListTab = 'drafts' | 'followups' | 'official' | 'estimates';
  const [listTab, setListTab] = useState<ListTab>('drafts');
  const [startNew, setStartNew] = useState(false);
  const [showBuilder, setShowBuilder] = useState(false);
  const [search, setSearch] = useState('');
  const draftRequested = Boolean(focusedIntakeId || focusedCustomerId || handoff?.intakeId);

  useEffect(() => {
    setStartNew(section === 'prepare' && !handoff);
    setSearch('');
    setListTab(section === 'official' || section === 'followups' ? section : 'drafts');
    setShowBuilder(false);
  }, [section]);

  useEffect(() => {
    if (draftRequested && (!handoff || handoff.intakeId)) {
      setShowBuilder(false);
      setListTab('drafts');
    }
  }, [draftRequested, handoff]);

  // Advisory Draft Builder state (persisted via AdvisoryDraftRepository, never written to Odoo)
  const [customerId, setCustomerId] = useState('');
  const [quoteBranchId, setQuoteBranchId] = useState(() => branchFilter || data.branches[0]?.id || '');
  const [discountPct, setDiscountPct] = useState<number>(0);
  const [deliveryFee, setDeliveryFee] = useState<number>(0);
  const [paymentTerms, setPaymentTerms] = useState('Net 30 Corporate PO');
  const [notes, setNotes] = useState('');
  const [lineItems, setLineItems] = useState<Array<{ productId: string; quantity: number; unitPrice?: number }>>([]);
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
  useEffect(() => {
    setServerDraftWarnings(null);
    setServerPolicyState({ loading: false });
  }, [customerId, quoteBranchId, lineItems, discountPct, deliveryFee]);

  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const perms = permissions ?? ROLE_PERMISSIONS[role];
  const effectiveUid = authUid || authContext?.uid || '';
  const effectiveCustomerId = data.customers.some((c) => c.id === customerId)
    ? customerId
    : '';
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
    if (!handoff || handoff.intakeId) return;
    const validItems = handoff.items
      .map((item) => {
        const match =
          data.products.find((p) => p.id === item.productId) ??
          data.products.find((p) => p.sku === item.sku);
        return match
          ? {
              productId: match.id,
              quantity: Math.max(1, Math.min(500, item.quantity)),
              unitPrice: typeof match.sellingPrice === 'number' && Number.isFinite(match.sellingPrice) ? match.sellingPrice : undefined,
            }
          : null;
      })
      .filter((entry): entry is { productId: string; quantity: number; unitPrice: number | undefined } => Boolean(entry));

    setLineItems(validItems);
    setDiscountPct(0);
    setDeliveryFee(0);
    setCustomerId(handoff.customerId ?? '');
    if (!handoff.customerId && handoff.customerName) {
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
    setStartNew(false);
    setShowBuilder(true);
    if (focusedCustomerId) onClearFocusedCustomer?.();
    onClearHandoff?.();
  }, [handoff, data.products, data.customers, data.branches, onClearHandoff]);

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
    if (!prod) return;
    setLineItems((prev) => prev.some((line) => line.productId === prod.id)
      ? prev.map((line) => line.productId === prod.id ? { ...line, quantity: Math.min(500, line.quantity + 1) } : line)
      : [...prev, {
          productId: prod.id,
          quantity: 1,
          unitPrice: typeof prod.sellingPrice === 'number' && Number.isFinite(prod.sellingPrice) ? prod.sellingPrice : undefined,
        }]);
  }

  function buildDraftPreview(): FilteredQuotation | null {
    if (!perms.createQuotations) {
      const msg = `Role ${role} is not permitted to prepare quotation drafts.`;
      setError(msg);
      toast.error(msg);
      return null;
    }
    const cust = data.customers.find((c) => c.id === effectiveCustomerId);
    if (!cust || calc.items.length === 0) {
      const msg = 'Select a customer and at least one product line item.';
      setError(msg);
      toast.error(msg);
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
      const msg = `Role ${role} is not permitted to prepare quotation drafts.`;
      setError(msg);
      toast.error(msg);
      return;
    }
    const cust = data.customers.find((c) => c.id === effectiveCustomerId);
    if (!cust || lineItems.length === 0 || !effectiveBranchId) {
      const msg = 'Select a customer, branch, and at least one product line item.';
      setError(msg);
      toast.error(msg);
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
              ...(typeof item.unitPrice === 'number' && Number.isFinite(item.unitPrice)
                ? { unitPrice: Math.max(0, Number(item.unitPrice.toFixed(2))) }
                : {}),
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
        setFeedback(`Quotation ${draftRecord.quoteNumber} created for this session only.`);
        toast.warning(`Quotation ${draftRecord.quoteNumber} created for this session only.`);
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
        // Keep warnings visible and update the same quotation on the next save.
        if (serverDraft.requiresApproval || serverDraft.stockWarnings?.length) {
          setEditingDraftId(draftId);
          setEditingDraftNumber(draftNumber);
          setEditingDraftVersion(nextVersion);
        } else {
          setEditingDraftId(null);
          setEditingDraftNumber(null);
          setEditingDraftVersion(1);
          setShowBuilder(false);
        }
        setListTab('estimates');
        setSearch('');
        const msg = `Quotation ${draftRecord.quoteNumber} saved.`;
        setFeedback(msg);
        toast.success(msg);
      } catch (persistErr) {
        const msg =
          persistErr instanceof Error
            ? `Could not save this quotation: ${persistErr.message}`
            : 'Could not save this quotation. Please try again.';
        setDraftsError(msg);
        toast.error(msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save the quotation.';
      setError(msg);
      toast.error(msg);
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
        unitPrice: typeof item.unitPrice === 'number' && Number.isFinite(item.unitPrice) ? item.unitPrice : undefined,
      })),
    );
    setShowBuilder(true);
    setError('');
    setHandoffBanner('');
    setFeedback('');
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
      const msg = `Deleted quotation ${draft.quoteNumber}.`;
      setFeedback(msg);
      toast.success(msg);
    } catch (deleteErr) {
      const msg =
        deleteErr instanceof Error
          ? `Unable to delete draft ${draft.quoteNumber}: ${deleteErr.message}`
          : `Unable to delete draft ${draft.quoteNumber}.`;
      setDraftsError(msg);
      toast.error(msg);
    }
  }

  function handleDownloadCurrentDraftPdf() {
    setError('');
    const draft = buildDraftPreview();
    if (!draft) return;
    const branchName = data.branches.find((b) => b.id === draft.branchId)?.name;
    exportQuotationPdf(draft, {
      isDraftProposal: true,
      isSynthetic: data.provenance?.isSynthetic,
      branchName,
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
          requestedItems: lineItems.map((l) => ({
            productId: l.productId,
            quantity: l.quantity,
            ...(typeof l.unitPrice === 'number' && Number.isFinite(l.unitPrice)
              ? { unitPrice: Math.max(0, Number(l.unitPrice.toFixed(2))) }
              : {}),
          })),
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
        message: `Price checked (ETB ${payload.totalAmount.toLocaleString()}). ${approvalNote}`,
      });
    } catch (err) {
      setServerPolicyState({
        loading: false,
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to verify pricing policy on server.',
      });
    }
  }

  const followUpQuotes = useMemo(
    () =>
      data.quotations.filter(
        (q) => !['Approved', 'Rejected', 'Expired', 'Converted'].includes(q.status),
      ),
    [data.quotations],
  );
  const matches = (quote: FilteredQuotation) =>
    [quote.customerName, quote.quoteNumber].some((value) => value.toLowerCase().includes(search.trim().toLowerCase()));
  const visibleEstimates = useMemo(() => savedDrafts.filter(matches), [savedDrafts, search]);
  const visibleQuotes = useMemo(() =>
    (listTab === 'followups' ? followUpQuotes : data.quotations).filter(matches),
    [listTab, followUpQuotes, data.quotations, search]);
  const draftPage = usePaginatedItems(visibleEstimates, 6);
  const quotationPage = usePaginatedItems(visibleQuotes, 6);
  const references = data.knowledgeDocs.filter((doc) =>
    ['Pricing Policy', 'Sales Playbook', 'Warranty Policy', 'Product Datasheet'].includes(doc.category));
  const isSyntheticData = Boolean(data.provenance?.isSynthetic);

  const pageTitle = showBuilder
    ? editingDraftNumber ? `Edit quotation ${editingDraftNumber}` : 'New quotation'
    : 'Quotations';

  return (
    <div className="amu-quotes space-y-4">
      <PageHeader
        icon={<FileText />}
        title={pageTitle}
        actions={showBuilder ? (
          <button type="button" onClick={() => { setShowBuilder(false); setListTab('estimates'); setFeedback(''); setError(''); }}
            className="rounded-lg border bg-surface px-3 py-2 text-xs">Back to quotations</button>
        ) : undefined}
      />
      {!showBuilder && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ViewTabs<ListTab>
            label="Quotations"
            className="w-full sm:w-auto"
            activeId={listTab}
            onChange={(next) => { setSearch(''); setListTab(next); setFeedback(''); }}
            items={[
              { id: 'drafts', label: 'Drafts' },
              { id: 'followups', label: 'Follow-ups', badge: followUpQuotes.length },
              { id: 'official', label: 'Official quotes', badge: data.quotations.length },
              { id: 'estimates', label: 'Prepared quotations', badge: savedDrafts.length },
            ]}
          />
          {listTab !== 'drafts' && (
            <SearchField label="Search quotations" value={search} onChange={setSearch}
              placeholder="Customer or quote number" className="w-full sm:w-64" />
          )}
        </div>
      )}

      {showBuilder && handoffBanner && (
        <SystemNotice tone="info" title="Solution added">
          {handoffBanner}
        </SystemNotice>
      )}
      {error && (
        <SystemNotice tone="error" title="Quotation action failed">{error}</SystemNotice>
      )}
      {(showBuilder || listTab === 'estimates') && draftsError && (
        <SystemNotice tone="error" title="Quotation unavailable">{draftsError}</SystemNotice>
      )}

      <div hidden={showBuilder || listTab !== 'drafts'}>
          <QuotationDraftsPanel
            customers={data.customers}
            products={data.products}
            branchFilter={branchFilter}
            defaultBranchId={authContext?.branchId || data.branches[0]?.id || 'dept_ict'}
            isSynthetic={Boolean(data.provenance?.isSynthetic)}
            canCreate={Boolean(permissions?.createQuotations ?? ROLE_PERMISSIONS[role]?.createQuotations)}
            startNew={startNew}
            focusedCustomerId={handoff && !handoff.intakeId ? undefined : focusedCustomerId}
            focusedIntakeId={focusedIntakeId}
            handoff={handoff?.intakeId ? handoff : null}
            onClearFocusedCustomer={onClearFocusedCustomer}
            onClearFocusedIntake={onClearFocusedIntake}
            onClearHandoff={onClearHandoff}
            onOpenAiWithPrompt={onOpenAiWithPrompt}
          />
      </div>

      {!showBuilder && listTab === 'estimates' && (
        <div className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-wash px-4 py-3">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-ink">Prepared quotations</h2>
              {draftsLoading && (
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-muted" aria-label="Loading quotations" />
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingDraftId(null); setEditingDraftNumber(null); setEditingDraftVersion(1);
                setCustomerId(''); setLineItems([]); setNotes(''); setDeliveryFee(0); setDiscountPct(0);
                setPaymentTerms('Net 30 Corporate PO'); setHandoffBanner(''); setFeedback(''); setError('');
                setShowBuilder(true);
              }}
              className="rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
            >
              New quotation
            </button>
          </div>

          {visibleEstimates.length === 0 ? (
            <p className="p-6 text-center text-xs text-muted">
              {search ? 'No matching quotations.' : 'No prepared quotations yet.'}
            </p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line bg-wash text-muted">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Quote #</th>
                      <th className="px-3 py-2.5 font-semibold">Customer</th>
                      <th className="px-3 py-2.5 font-semibold">Items</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Total (ETB)</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {draftPage.pageItems.map((d) => (
                      <tr key={d.id} className="hover:bg-wash/70">
                        <td className="px-4 py-3 font-mono font-semibold text-ink whitespace-nowrap">
                          {d.quoteNumber}
                        </td>
                        <td className="px-3 py-3 font-medium text-ink">
                          {d.customerName}
                        </td>
                        <td className="px-3 py-3 text-muted whitespace-nowrap">
                          {d.items.length} item{d.items.length === 1 ? '' : 's'}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold text-ink tabular-nums whitespace-nowrap">
                          ETB {d.totalAmount.toLocaleString()}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleEditSavedDraft(d)}
                              className="rounded-md border border-edge bg-brand-soft px-2.5 py-1 text-xs font-medium text-brand hover:bg-mist"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                exportQuotationPdf(d, {
                                  isDraftProposal: true,
                                  isSynthetic: data.provenance?.isSynthetic,
                                  branchName: data.branches.find((b) => b.id === d.branchId)?.name,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1 text-xs font-medium text-copy hover:bg-mist"
                            >
                              <Download className="h-3 w-3" />
                              PDF
                            </button>
                            <button
                              type="button"
                              aria-label="Delete quotation"
                              onClick={() => { if (window.confirm('Delete this quotation?')) void handleDeleteSavedDraft(d); }}
                              className="rounded-md p-1.5 text-muted hover:bg-danger-soft hover:text-danger"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {draftPage.pageCount > 1 && (
                <div className="border-t border-line px-4 py-2">
                  <PaginationControls
                    page={draftPage.page}
                    pageCount={draftPage.pageCount}
                    pageSize={draftPage.pageSize}
                    totalItems={draftPage.totalItems}
                    onPageChange={draftPage.setPage}
                    label="quotations"
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}

      {!showBuilder && (listTab === 'followups' || listTab === 'official') && (
        <div className="space-y-6">

          <div className="overflow-hidden rounded-xl border border-line bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-wash px-4 py-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-ink">{listTab === 'followups' ? 'Open quotes' : 'Official quotes'}</span>
                <ProvenanceLabel kind={isSyntheticData ? 'demo-data' : 'odoo-data'} />
              </div>
              <span className="text-slate-500">{listTab === 'followups' ? 'Total: ETB ' + visibleQuotes.reduce((sum, q) => sum + q.totalAmount, 0).toLocaleString() : 'Edit in Odoo'}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="amu-quote-list w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-line bg-wash text-slate-600">
                    <th className="py-3 px-4 font-semibold">Quote #</th>
                    <th className="py-3 px-3 font-semibold">Customer</th>
                    <th className="py-3 px-3 font-semibold">Products</th>
                    <th className="py-3 px-3 font-semibold text-right">Discount</th>
                    <th className="py-3 px-3 font-semibold text-right">Total</th>
                    <th className="py-3 px-3 font-semibold">Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {visibleQuotes.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-4">
                        <EmptyState title={search ? 'No matches found' : listTab === 'followups' ? 'No follow-ups due' : 'No official quotes yet'} />
                      </td>
                    </tr>
                  ) : (
                    quotationPage.pageItems.map((q) => (
                      <tr key={q.id} className="hover:bg-brand-soft">
                        <td className="py-3 px-4 font-mono font-semibold text-ink">
                          {q.quoteNumber} <span className="text-slate-400">v{q.version}</span>
                        </td>
                        <td className="py-3 px-3 font-medium text-ink">{q.customerName}</td>
                        <td className="max-w-48 truncate py-3 px-3 text-slate-600" title={q.items.map((item) => item.sku).join(', ')}>
                          {q.items.map((i) => `${i.quantity}× ${i.sku}`).join(' · ')}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">{q.discountPct}%</td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-ink">
                          ETB {q.totalAmount.toLocaleString()}
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`font-medium ${
                              q.status === 'Pending Approval'
                                ? 'text-warning'
                                : q.status === 'Converted' || q.status === 'Approved' || q.status === 'Accepted'
                                  ? 'text-success-dark'
                                  : q.status === 'Rejected' || q.status === 'Expired'
                                    ? 'text-danger'
                                    : 'text-brand'
                            }`}
                          >
                            {q.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                          {listTab === 'followups' && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenAiWithPrompt(
                                  `Draft a concise, polite follow-up message for quotation ${q.quoteNumber} (${q.customerName}, status: ${q.status}, total: ETB ${q.totalAmount.toLocaleString()}).`,
                                  { activeCustomerId: q.customerId, label: 'Quotation Follow-up' },
                                )
                              }
                              className="rounded-md bg-success px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-success-dark"
                            >
                              Write follow-up
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              exportQuotationPdf(q, {
                                isDraftProposal: false,
                                isSynthetic: data.provenance?.isSynthetic,
                                branchName: data.branches.find((b) => b.id === q.branchId)?.name,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-brand-soft hover:bg-slate-200 rounded-md"
                          >
                            <Download className="w-3 h-3" />
                            PDF
                          </button>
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

      {showBuilder && (
        <div className="space-y-4">
          {!perms.createQuotations && (
            <div className="rounded-lg border border-warning/25 bg-warning-soft p-3 text-xs text-warning">
              You can check prices but cannot save quotations.
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="min-w-0 space-y-4 rounded-xl border border-line bg-surface p-4 lg:col-span-2">
              {/* Customer & Branch */}
              <div className="grid grid-cols-1 gap-4 text-xs md:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-ink">Customer</label>
                  <select
                    value={effectiveCustomerId}
                    onChange={(e) => setCustomerId(e.target.value)}
                    className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none"
                  >
                    <option value="">Choose a customer…</option>
                    {data.customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block font-semibold text-ink">Branch</label>
                  <select
                    value={effectiveBranchId}
                    onChange={(e) => setQuoteBranchId(e.target.value)}
                    className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none"
                  >
                    {data.branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Products Table */}
              <div className="space-y-3 border-t border-line pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-ink">Products</h3>
                  <select
                    aria-label="Add product" value=""
                    onChange={(e) => addLineItem(data.products.find((p) => p.id === e.target.value))}
                    className="max-w-full rounded-lg border border-edge bg-wash px-3 py-2 text-xs sm:max-w-72"
                  >
                    <option value="">+ Add product…</option>
                    {data.products.map((product) => (
                      <option key={product.id} value={product.id}>{product.name} ({product.sku})</option>
                    ))}
                  </select>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-line text-slate-600">
                        <th className="py-2 pr-3 font-semibold">Product</th>
                        <th className="py-2 px-2 font-semibold text-right w-20">Qty</th>
                        <th className="py-2 px-2 font-semibold text-right whitespace-nowrap">Unit Price (ETB)</th>
                        <th className="py-2 pl-2 font-semibold text-right whitespace-nowrap">Subtotal</th>
                        <th className="py-2 pl-2 w-8" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {lineItems.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-xs text-slate-500">
                            Choose a product above to get started.
                          </td>
                        </tr>
                      ) : (
                        lineItems.map((line, idx) => {
                          const prod = data.products.find((p) => p.id === line.productId);
                          const unitPrice =
                            typeof line.unitPrice === 'number' && Number.isFinite(line.unitPrice)
                              ? line.unitPrice
                              : (prod?.sellingPrice ?? 0);
                          const lineSubtotal = Math.round(unitPrice * line.quantity * 100) / 100;
                          return (
                            <tr key={idx}>
                              <td className="py-2.5 pr-3 min-w-[220px]">
                                <select
                                  value={line.productId}
                                  onChange={(e) => {
                                    const nextProd = data.products.find((p) => p.id === e.target.value);
                                    setLineItems((prev) =>
                                      prev.map((l, i) =>
                                        i === idx
                                          ? {
                                              ...l,
                                              productId: e.target.value,
                                              unitPrice:
                                                typeof nextProd?.sellingPrice === 'number' && Number.isFinite(nextProd.sellingPrice)
                                                  ? nextProd.sellingPrice
                                                  : undefined,
                                            }
                                          : l,
                                      ),
                                    );
                                  }}
                                  className="w-full max-w-64 rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
                                >
                                  {data.products.filter((p) => p.id === line.productId || !lineItems.some((l) => l.productId === p.id)).map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.sku} — {p.name}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="py-2.5 px-2 text-right">
                                <input
                                  type="number"
                                  min={1}
                                  max={500}
                                  value={line.quantity}
                                  onChange={(e) =>
                                    setLineItems((prev) =>
                                      prev.map((l, i) =>
                                        i === idx
                                          ? { ...l, quantity: Math.max(1, Math.min(500, Number(e.target.value) || 1)) }
                                          : l,
                                      ),
                                    )
                                  }
                                  className="w-18 rounded-md border border-line bg-surface px-2 py-1.5 text-right font-mono text-xs tabular-nums text-ink"
                                />
                              </td>
                              <td className="py-2.5 px-2 text-right">
                                <input
                                  type="number"
                                  min={0}
                                  step="0.01"
                                  aria-label={`Unit price ETB for ${prod?.name || 'product'}`}
                                  value={line.unitPrice ?? ''}
                                  placeholder={prod?.sellingPrice ? String(prod.sellingPrice) : '0'}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    const parsed = raw === '' ? undefined : Math.max(0, Number(raw) || 0);
                                    setLineItems((prev) =>
                                      prev.map((l, i) => (i === idx ? { ...l, unitPrice: parsed } : l)),
                                    );
                                  }}
                                  className="w-28 rounded-md border border-line bg-surface px-2 py-1.5 text-right font-mono text-xs tabular-nums text-ink"
                                />
                              </td>
                              <td className="py-2.5 pl-2 text-right font-mono font-semibold tabular-nums text-ink whitespace-nowrap">
                                ETB {lineSubtotal.toLocaleString()}
                              </td>
                              <td className="py-2.5 pl-2 text-right">
                                <button
                                  type="button"
                                  onClick={() => setLineItems((prev) => prev.filter((_, i) => i !== idx))}
                                  className="rounded p-1 text-slate-400 hover:bg-danger-soft hover:text-danger"
                                  aria-label="Remove product line"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <details className="amu-options" key={editingDraftId ?? 'new'}>
                <summary>Discount, delivery &amp; notes</summary>
                <div className="mt-3 grid grid-cols-1 gap-3 text-xs md:grid-cols-3">
                  <div>
                    <label className="mb-1 block font-semibold text-ink">Discount (%)</label>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      step={0.5}
                      value={discountPct}
                      onChange={(e) => setDiscountPct(Number(e.target.value) || 0)}
                      className="w-full rounded-md border border-line bg-surface px-3 py-2 font-mono text-sm tabular-nums text-ink"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold text-ink">Delivery (ETB)</label>
                    <input
                      type="number"
                      min={0}
                      value={deliveryFee}
                      onChange={(e) => setDeliveryFee(Number(e.target.value) || 0)}
                      className="w-full rounded-md border border-line bg-surface px-3 py-2 font-mono text-sm tabular-nums text-ink"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold text-ink">Payment terms</label>
                    <input
                      value={paymentTerms}
                      onChange={(e) => setPaymentTerms(e.target.value)}
                      className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink"
                    />
                  </div>
                </div>

                <div className="mt-3">
                  <label className="mb-1 block text-xs font-semibold text-ink">Notes</label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Warranty, delivery, or installation notes…"
                    className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none"
                  />
                </div>
              </details>
            </div>

            {/* Summary Sidebar */}
            <aside className="self-start rounded-xl border border-line bg-surface p-5 space-y-4">
              <div className="flex items-center gap-2 border-b border-line pb-3 text-sm font-semibold text-ink">
                <FileText className="h-4 w-4 text-brand" />
                Summary
              </div>

              <div className="space-y-2 text-sm tabular-nums">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span className="font-mono text-ink">ETB {calc.subtotal.toLocaleString()}</span>
                </div>
                {calc.discountAmount > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Discount ({calc.discountPct}%)</span>
                  <span className="font-mono text-danger">-ETB {calc.discountAmount.toLocaleString()}</span>
                </div>
                )}
                <div className="flex justify-between text-slate-600">
                  <span>VAT (15%)</span>
                  <span className="font-mono text-ink">ETB {calc.taxAmount.toLocaleString()}</span>
                </div>
                {calc.deliveryFee > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Delivery</span>
                  <span className="font-mono text-ink">ETB {calc.deliveryFee.toLocaleString()}</span>
                </div>
                )}
                <div className="flex justify-between border-t border-line pt-2.5 text-base font-bold text-ink">
                  <span>Total</span>
                  <span className="font-mono">ETB {calc.totalAmount.toLocaleString()}</span>
                </div>
                {perms.viewCostsAndMargins && calc.estimatedMarginPct !== undefined && (
                  <div className="flex justify-between pt-1 text-xs text-slate-500">
                    <span>Margin</span>
                    <span className="font-mono">{calc.estimatedMarginPct}%</span>
                  </div>
                )}
              </div>

              {(serverDraftWarnings?.stockWarnings ?? calc.stockWarnings).length > 0 && (
                <div className="rounded-md border border-warning/25 bg-warning-soft p-2.5 text-xs text-warning space-y-1">
                  <div className="font-semibold">Low stock</div>
                  {(serverDraftWarnings?.stockWarnings ?? calc.stockWarnings).map((w, i) => (
                    <div key={i}>{w}</div>
                  ))}
                </div>
              )}

              {(serverDraftWarnings?.requiresApproval ?? calc.requiresApproval) && (
                <div className="rounded-md border border-line bg-wash p-2.5 text-xs text-copy space-y-1">
                  <div className="font-semibold text-ink">Approval required</div>
                  {(serverDraftWarnings?.approvalReasons ?? calc.approvalReasons).map((r, i) => (
                    <div key={i}>· {r}</div>
                  ))}
                </div>
              )}

              <div className="space-y-2 border-t border-line pt-3">
                <button
                  type="button"
                  disabled={!perms.createQuotations || !effectiveCustomerId || calc.items.length === 0 || savingDraft}
                  onClick={() => void handleSaveServerValidatedDraft()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-brand px-4 py-2.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingDraft
                    ? 'Saving…'
                    : editingDraftId
                      ? 'Update quotation'
                      : 'Save quotation'}
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={!perms.createQuotations || calc.items.length === 0 || serverPolicyState.loading}
                    onClick={() => void handleVerifyPricingOnServer()}
                    className="inline-flex items-center justify-center gap-1 rounded-md border border-line bg-surface px-3 py-2 text-xs font-semibold text-brand hover:bg-mist disabled:opacity-50"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {serverPolicyState.loading ? 'Checking…' : 'Check'}
                  </button>
                  <button
                    type="button"
                    disabled={!perms.createQuotations || !effectiveCustomerId || calc.items.length === 0}
                    onClick={handleDownloadCurrentDraftPdf}
                    className="inline-flex items-center justify-center gap-1 rounded-md border border-line bg-wash px-3 py-2 text-xs font-medium text-ink hover:bg-mist disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    PDF
                  </button>
                </div>

                {serverPolicyState.message && (
                  <SystemNotice tone={serverPolicyState.ok ? 'success' : 'error'}>
                    {serverPolicyState.message}
                  </SystemNotice>
                )}
              </div>
            </aside>
          </div>
        </div>
      )}
    </div>
  );
};
