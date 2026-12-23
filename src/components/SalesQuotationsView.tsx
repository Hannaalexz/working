import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Plus,
  PlusCircle,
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
import { ACTION_HINTS, ACTIONS, TERMS } from '../lib/terminology.ts';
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
import { ProvenanceLabel, QuotationStageIndicator } from './ui/ProvenanceLabel.tsx';
import {
  EmptyState,
  KpiCard,
  PageHeader,
  PaginationControls,
  StatusBadge,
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
  const [listTab, setListTab] = useState<'all' | 'drafts' | 'official'>(() =>
    section === 'drafts' ? 'drafts' : section === 'official' ? 'official' : 'all',
  );
  const [showBuilder, setShowBuilder] = useState<boolean>(
    Boolean(section === 'prepare' || handoff || focusedCustomerId || focusedIntakeId),
  );
  const [internalSection, setInternalSection] = useState<QuotationsSection>(
    section ?? 'overview',
  );
  const activeSection: QuotationsSection = showBuilder
    ? 'prepare'
    : listTab === 'drafts'
      ? 'drafts'
      : listTab === 'official'
        ? 'official'
        : 'overview';
  const setTab = (next: 'amu-drafts' | 'quotations' | 'builder') => {
    if (next === 'builder') {
      setShowBuilder(true);
      setInternalSection('prepare');
    } else if (next === 'quotations') {
      setShowBuilder(false);
      setListTab('official');
      setInternalSection('official');
    } else {
      setShowBuilder(false);
      setListTab('drafts');
      setInternalSection('drafts');
    }
  };
  void onSelectSection;
  void hideTabs;
  void internalSection;

  useEffect(() => {
    if (section === 'prepare') {
      setShowBuilder(true);
    } else if (section === 'drafts') {
      setShowBuilder(false);
      setListTab('drafts');
    } else if (section === 'official') {
      setShowBuilder(false);
      setListTab('official');
    } else if (section === 'overview' || section === 'followups') {
      setShowBuilder(false);
      setListTab('all');
    }
  }, [section]);

  useEffect(() => {
    if (focusedIntakeId || focusedCustomerId || handoff) {
      setShowBuilder(true);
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

  const followUpQuotes = useMemo(
    () =>
      data.quotations.filter(
        (q) => !['Approved', 'Rejected', 'Expired', 'Converted'].includes(q.status),
      ),
    [data.quotations],
  );
  const selectedCustomer = data.customers.find((c) => c.id === effectiveCustomerId) ?? data.customers[0];
  const selectedBranch = data.branches.find((b) => b.id === effectiveBranchId) ?? data.branches[0];
  const todayDisplay = new Date().toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  const isSyntheticData = Boolean(data.provenance?.isSynthetic);

  const pageTitle = showBuilder
    ? editingDraftNumber
      ? `Edit Quotation Draft · ${editingDraftNumber}`
      : 'Prepare Quotation Draft'
    : 'Quotations';
  const pageSubtitle = showBuilder
    ? 'Build an internal AMU quotation draft with estimated pricing and policy checks. Official quotations are issued in Odoo 18.'
    : 'Review AMU quotation drafts, check approval readiness, and inspect official Odoo quotations in one workspace.';

  return (
    <div className="space-y-6">
      <PageHeader
        title={pageTitle}
        subtitle={pageSubtitle}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {showBuilder ? (
              <button
                type="button"
                onClick={() => setShowBuilder(false)}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-[#c5d6ea] bg-white px-3 py-2 text-xs font-semibold text-[#163a70] hover:bg-[#f0f5fc]"
              >
                <X className="h-3.5 w-3.5" />
                Back to Quotations
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowBuilder(true)}
                className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#163a70] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#102c56]"
              >
                <PlusCircle className="h-3.5 w-3.5" />
                Prepare Quotation
              </button>
            )}
            {onOpenProductCatalog && (
              <button
                type="button"
                onClick={onOpenProductCatalog}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-[#b0c6e3] bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-[#edf3fb]"
              >
                Product Catalogue
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                onOpenAiWithPrompt(
                  'Help review commercial policy, product fit, and pricing guidelines for preparing an advisory customer quotation.',
                  { activeCustomerId: customerId || undefined, label: 'Quotation Preparation' },
                )
              }
              className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#0ca678] px-3 py-2 text-xs font-semibold text-white hover:bg-[#098c65]"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Ask AMU
            </button>
          </div>
        }
      />

      {!showBuilder && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ViewTabs
            label="Quotation Workspace filters"
            activeId={listTab}
            onChange={(next) => setListTab(next)}
            items={[
              {
                id: 'all',
                label: `All Quotations (${savedDrafts.length + data.quotations.length})`,
              },
              {
                id: 'drafts',
                label: `${TERMS.quotationDraft}s (${savedDrafts.length})`,
              },
              {
                id: 'official',
                label: `Official Odoo Quotations (${data.quotations.length})`,
              },
            ]}
          />
        </div>
      )}

      <QuotationStageIndicator
        stage={showBuilder ? 'draft' : listTab === 'official' ? 'official-odoo' : 'draft'}
        odooStatus={showBuilder ? undefined : listTab === 'official' ? 'Read-only from Odoo 18' : undefined}
      />

      {data.knowledgeDocs.length > 0 && onOpenDocument && (
        <section className="rounded-xl border border-[#c8d8ee] bg-white px-4 py-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold text-[#0f2544]">
              Commercial &amp; Technical References ({data.knowledgeDocs.filter((d) => ['Pricing Policy', 'Sales Playbook', 'Warranty Policy', 'Product Datasheet'].includes(d.category)).length})
            </h2>
          </div>
          <div className="flex flex-wrap gap-2">
            {data.knowledgeDocs
              .filter((d) =>
                ['Pricing Policy', 'Sales Playbook', 'Warranty Policy', 'Product Datasheet'].includes(
                  d.category,
                ),
              )
              .slice(0, 6)
              .map((doc) => (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => onOpenDocument(doc)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#cad9ee] bg-[#f6f9fe] px-2.5 py-1.5 text-[11px] font-medium text-[#173f7d] transition-colors hover:bg-[#e5eefb]"
                >
                  <FileText className="h-3 w-3 shrink-0 text-[#1d4ed8]" />
                  <span className="max-w-52 truncate">{doc.title}</span>
                  <span className="text-slate-400">· {doc.category}</span>
                </button>
              ))}
          </div>
        </section>
      )}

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

      {!showBuilder && listTab === 'all' && (
        <section className="space-y-5">
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard label="AMU draft quotations" value={savedDrafts.length} variant="blue-teal" />
            <KpiCard label="Official Odoo quotations" value={data.quotations.length} tone="success" />
            <KpiCard label="Awaiting follow-up" value={followUpQuotes.length} tone="warning" />
            <KpiCard
              label="Open pipeline value"
              value={`$${Math.round(followUpQuotes.reduce((s, q) => s + q.totalAmount, 0)).toLocaleString()}`}
              tone="info"
            />
          </div>
        </section>
      )}

      {!showBuilder && listTab === 'all' && followUpQuotes.length > 0 && (
        <section className="space-y-4">
          <div className="overflow-hidden rounded-xl border border-[#c8d8ee] bg-white">
            <div className="flex items-center justify-between border-b border-[#e1ebf7] px-5 py-3">
              <h2 className="flex items-center gap-2 text-sm font-bold text-[#0f2544]">
                <FileSpreadsheet className="h-4 w-4 text-[#1d4ed8]" />
                Open Official Quotations Awaiting Follow-up ({followUpQuotes.length})
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#e1ebf7] bg-[#f4f8fd] text-[#0f2544]">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Quote #</th>
                    <th className="px-4 py-2.5 font-semibold">Customer</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Total</th>
                    <th className="px-4 py-2.5 font-semibold">Status</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Next Step</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf2f9]">
                  {followUpQuotes.map((q) => (
                    <tr key={q.id}>
                      <td className="px-4 py-3 font-mono font-semibold text-[#0f2544]">{q.quoteNumber}</td>
                      <td className="px-4 py-3 text-slate-700">{q.customerName}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">${q.totalAmount.toLocaleString()}</td>
                      <td className="px-4 py-3">
                        <StatusBadge tone={q.status === 'Pending Approval' ? 'warning' : 'info'}>
                          {q.status}
                        </StatusBadge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            onOpenAiWithPrompt(
                              `Draft a concise, polite follow-up message for quotation ${q.quoteNumber} (${q.customerName}, status: ${q.status}, total: $${q.totalAmount.toLocaleString()}).`,
                              { activeCustomerId: q.customerId, label: 'Quotation Follow-up' },
                            )
                          }
                          className="rounded-md bg-[#0ca678] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#098c65]"
                        >
                          Draft Follow-up
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {!showBuilder && (listTab === 'all' || listTab === 'drafts') && (
        <div className="space-y-6">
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
          <div className="rounded-xl border border-[#d6e2f2] bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#102a4e]">
                  Quick-Prepared Quotation Drafts ({savedDrafts.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Drafts saved from the Prepare Quotation form with server price checks. Not official Odoo quotations.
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
              <p className="rounded-lg border border-dashed border-[#d6e2f2] bg-[#f8fbff] px-3 py-3 text-xs text-slate-500">
                No quick-prepared quotation drafts in the current branch scope. Click Prepare Quotation to create one.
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
                          <StatusBadge tone="warning">{TERMS.quotationDraft} — Not Official</StatusBadge>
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
        </div>
      )}

      {!showBuilder && (listTab === 'all' || listTab === 'official') && (
        <div className="space-y-6">


          <div className="overflow-hidden rounded-xl border border-[#d6e2f2] bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e3ebf6] bg-[#f8fbff] px-4 py-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[#102a4e]">Official Odoo Quotations (Read-only)</span>
                <ProvenanceLabel kind={isSyntheticData ? 'demo-data' : 'odoo-data'} />
              </div>
              <span className="text-slate-500">Approvals, taxes, and order conversion happen in Odoo 18</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#e3ebf6] bg-[#f8fbff] text-slate-600">
                    <th className="py-3 px-4 font-semibold">Odoo Ref</th>
                    <th className="py-3 px-3 font-semibold">Customer</th>
                    <th className="py-3 px-3 font-semibold">Products</th>
                    <th className="py-3 px-3 font-semibold text-right">Discount</th>
                    <th className="py-3 px-3 font-semibold text-right">Total</th>
                    <th className="py-3 px-3 font-semibold">Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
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
                            {ACTIONS.downloadQuotationPdf}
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

      {activeSection === 'prepare' && (
        <div className="space-y-4">
          {!perms.createQuotations && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              Read-only access: Your role ({role}) can review catalog prices and totals, while saving quotation drafts requires quotation creation permission.
            </div>
          )}

          <div className="rounded-lg border border-[#d6e2f2] bg-[#f8fbff] px-4 py-2.5 text-xs text-[#2b4263]">
            <strong className="text-[#102a4e]">AMU draft quotation only.</strong> Saving here does{' '}
            <strong>not</strong> create an official quotation in Odoo. Fields marked <em>Confirm in Odoo</em> or{' '}
            <em>Pending Odoo mapping</em> are shown for alignment with Odoo quotations and are finalized inside Odoo 18.
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="lg:col-span-2 rounded-xl border border-[#d6e2f2] bg-white p-5 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e3ebf6] pb-3">
                <div>
                  <h2 className="text-base font-semibold text-[#102a4e]">
                    {editingDraftNumber
                      ? `Edit Quotation Draft · ${editingDraftNumber}`
                      : 'Quotation Draft Details'}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Structured with Odoo quotation field names for smooth handoff later.
                  </p>
                </div>
                {onOpenProductCatalog && (
                  <button
                    type="button"
                    onClick={onOpenProductCatalog}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#163a70] hover:underline"
                  >
                    Browse Product Catalogue
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Customer & Addresses */}
              <div className="grid grid-cols-1 gap-4 text-xs md:grid-cols-2">
                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="font-semibold text-[#102a4e]">Customer</label>
                    <ProvenanceLabel kind={isSyntheticData ? 'demo-data' : 'odoo-data'} />
                  </div>
                  <select
                    value={effectiveCustomerId}
                    onChange={(e) => setCustomerId(e.target.value)}
                    className="w-full rounded-md border border-[#c5d6ea] bg-white px-3 py-2 text-sm text-[#102a4e] focus:border-[#163a70] focus:outline-none"
                  >
                    {data.customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.segment})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="font-semibold text-[#102a4e]">Delivery Branch</label>
                    <ProvenanceLabel kind="user-input" />
                  </div>
                  <select
                    value={effectiveBranchId}
                    onChange={(e) => setQuoteBranchId(e.target.value)}
                    className="w-full rounded-md border border-[#c5d6ea] bg-white px-3 py-2 text-sm text-[#102a4e] focus:border-[#163a70] focus:outline-none"
                  >
                    {data.branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="rounded-lg border border-[#e3ebf6] bg-[#f8fbff] px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#102a4e]">Invoice Address</span>
                    <ProvenanceLabel kind="needs-review" detail="Pending Odoo mapping" />
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    {selectedCustomer
                      ? `${selectedCustomer.name} — Billing address confirmed in Odoo customer record.`
                      : 'Select a customer to reference their billing address in Odoo.'}
                  </p>
                </div>

                <div className="rounded-lg border border-[#e3ebf6] bg-[#f8fbff] px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#102a4e]">Delivery Address</span>
                    <ProvenanceLabel kind="needs-review" detail="Pending Odoo mapping" />
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    {selectedBranch
                      ? `Dispatched via ${selectedBranch.name}. Final site address confirmed in Odoo.`
                      : 'Confirmed when creating the official Odoo quotation.'}
                  </p>
                </div>
              </div>

              {/* Quotation Dates, Pricelist & Payment Terms */}
              <div className="grid grid-cols-1 gap-4 border-t border-[#e3ebf6] pt-4 text-xs sm:grid-cols-2 md:grid-cols-4">
                <div>
                  <div className="mb-1 flex items-center gap-1.5">
                    <span className="font-semibold text-[#102a4e]">Quotation Date</span>
                  </div>
                  <div className="rounded-md border border-[#e3ebf6] bg-[#f8fbff] px-3 py-2 text-xs text-slate-700 tabular-nums">
                    {todayDisplay}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">Draft date (not yet submitted)</p>
                </div>

                <div>
                  <div className="mb-1 flex items-center gap-1.5">
                    <span className="font-semibold text-[#102a4e]">Expiration Date</span>
                  </div>
                  <div className="rounded-md border border-[#e3ebf6] bg-[#f8fbff] px-3 py-2 text-xs text-slate-500">
                    Set in Odoo
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">Pending Odoo mapping</p>
                </div>

                <div>
                  <div className="mb-1 flex items-center gap-1.5">
                    <span className="font-semibold text-[#102a4e]">Pricelist</span>
                  </div>
                  <div className="rounded-md border border-[#e3ebf6] bg-[#f8fbff] px-3 py-2 text-xs text-slate-700">
                    Standard catalog
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">Pending Odoo mapping</p>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between gap-1">
                    <label className="font-semibold text-[#102a4e]">Payment Terms</label>
                    <ProvenanceLabel kind="user-input" detail="Editable" />
                  </div>
                  <input
                    type="text"
                    value={paymentTerms}
                    onChange={(e) => setPaymentTerms(e.target.value)}
                    className="w-full rounded-md border border-[#c5d6ea] bg-white px-3 py-1.5 text-sm text-[#102a4e] focus:border-[#163a70] focus:outline-none"
                  />
                </div>
              </div>

              {/* Products Table */}
              <div className="space-y-3 border-t border-[#e3ebf6] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#102a4e]">Products</h3>
                    <p className="text-[11px] text-slate-500">
                      Unit of Measure defaults to Unit until confirmed in Odoo. Taxes shown are an estimated 15% VAT calculation.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => addLineItem()}
                    className="inline-flex items-center gap-1 rounded-md border border-[#c5d6ea] bg-white px-3 py-1.5 text-xs font-semibold text-[#163a70] hover:bg-[#f0f5fc]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Product
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#d6e2f2] text-slate-600">
                        <th className="py-2 pr-3 font-semibold">Products</th>
                        <th className="py-2 px-2 font-semibold text-right w-20">Quantity</th>
                        <th className="py-2 px-2 font-semibold whitespace-nowrap">Unit of Measure</th>
                        <th className="py-2 px-2 font-semibold text-right whitespace-nowrap">Unit Price</th>
                        <th className="py-2 px-2 font-semibold whitespace-nowrap">Taxes</th>
                        <th className="py-2 pl-2 font-semibold text-right whitespace-nowrap">Subtotal</th>
                        <th className="py-2 pl-2 w-8" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#e3ebf6]">
                      {lineItems.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-6 text-center text-xs text-slate-500">
                            No products added yet. Click Add Product to build this quotation draft.
                          </td>
                        </tr>
                      ) : (
                        lineItems.map((line, idx) => {
                          const prod = data.products.find((p) => p.id === line.productId);
                          const unitPrice = prod?.sellingPrice ?? 0;
                          const lineSubtotal = unitPrice * line.quantity;
                          return (
                            <tr key={idx}>
                              <td className="py-2.5 pr-3 min-w-[220px]">
                                <select
                                  value={line.productId}
                                  onChange={(e) =>
                                    setLineItems((prev) =>
                                      prev.map((l, i) => (i === idx ? { ...l, productId: e.target.value } : l)),
                                    )
                                  }
                                  className="w-full rounded-md border border-[#c5d6ea] bg-white px-2.5 py-1.5 text-xs text-[#102a4e] focus:border-[#163a70] focus:outline-none"
                                >
                                  {data.products.map((p) => (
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
                                  className="w-18 rounded-md border border-[#c5d6ea] bg-white px-2 py-1.5 text-right font-mono text-xs tabular-nums text-[#102a4e]"
                                />
                              </td>
                              <td className="py-2.5 px-2 text-slate-600 whitespace-nowrap">
                                Unit
                                <span className="ml-1 text-[10px] text-slate-400">(default)</span>
                              </td>
                              <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#102a4e] whitespace-nowrap">
                                ${unitPrice.toLocaleString()}
                              </td>
                              <td className="py-2.5 px-2 text-slate-600 whitespace-nowrap">
                                Est. 15% VAT
                              </td>
                              <td className="py-2.5 pl-2 text-right font-mono font-semibold tabular-nums text-[#102a4e] whitespace-nowrap">
                                ${lineSubtotal.toLocaleString()}
                              </td>
                              <td className="py-2.5 pl-2 text-right">
                                <button
                                  type="button"
                                  onClick={() => setLineItems((prev) => prev.filter((_, i) => i !== idx))}
                                  className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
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

              {/* Adjustments & Notes */}
              <div className="grid grid-cols-1 gap-4 border-t border-[#e3ebf6] pt-4 text-xs md:grid-cols-2">
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="font-semibold text-[#102a4e]">Discount (%)</label>
                    <ProvenanceLabel kind="user-input" detail="Editable" />
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step={0.5}
                    value={discountPct}
                    onChange={(e) => setDiscountPct(Number(e.target.value) || 0)}
                    className="w-full rounded-md border border-[#c5d6ea] bg-white px-3 py-2 font-mono text-sm tabular-nums text-[#102a4e]"
                  />
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="font-semibold text-[#102a4e]">Delivery Fee ($)</label>
                    <ProvenanceLabel kind="user-input" detail="Estimate" />
                  </div>
                  <input
                    type="number"
                    min={0}
                    value={deliveryFee}
                    onChange={(e) => setDeliveryFee(Number(e.target.value) || 0)}
                    className="w-full rounded-md border border-[#c5d6ea] bg-white px-3 py-2 font-mono text-sm tabular-nums text-[#102a4e]"
                  />
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-semibold text-[#102a4e]">Notes &amp; Warranty Conditions</label>
                  <ProvenanceLabel kind="user-input" detail="Internal & proposal" />
                </div>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Include delivery schedule, installation scope, warranty terms, or reminders for Odoo entry..."
                  className="w-full rounded-md border border-[#c5d6ea] bg-white px-3 py-2 text-sm text-[#102a4e] focus:border-[#163a70] focus:outline-none"
                />
              </div>
            </div>

            {/* Summary & Policy Check Sidebar */}
            <aside className="self-start rounded-xl border border-[#d6e2f2] bg-white p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-[#e3ebf6] pb-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#102a4e]">
                  <FileText className="h-4 w-4 text-[#163a70]" />
                  Quotation Summary
                </div>
                <ProvenanceLabel kind={isSyntheticData ? 'demo-data' : 'verified'} detail={isSyntheticData ? 'Sample pricing' : 'Catalog pricing'} />
              </div>

              <div className="space-y-2 text-sm tabular-nums">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span className="font-mono text-[#102a4e]">${calc.subtotal.toLocaleString()}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Discount ({calc.discountPct}%)</span>
                  <span className="font-mono text-red-700">-${calc.discountAmount.toLocaleString()}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Taxes (Est. 15% VAT)</span>
                  <span className="font-mono text-[#102a4e]">${calc.taxAmount.toLocaleString()}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Delivery</span>
                  <span className="font-mono text-[#102a4e]">${calc.deliveryFee.toLocaleString()}</span>
                </div>
                <div className="flex justify-between border-t border-[#d6e2f2] pt-2.5 text-base font-bold text-[#102a4e]">
                  <span>Total (Estimated)</span>
                  <span className="font-mono">${calc.totalAmount.toLocaleString()}</span>
                </div>
                {perms.viewCostsAndMargins && calc.estimatedMarginPct !== undefined && (
                  <div className="flex justify-between pt-1 text-xs text-slate-500">
                    <span>Estimated Gross Margin</span>
                    <span className="font-mono">{calc.estimatedMarginPct}%</span>
                  </div>
                )}
              </div>

              {(serverDraftWarnings?.stockWarnings ?? calc.stockWarnings).length > 0 && (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
                  <div className="font-semibold">Stock check notes</div>
                  {(serverDraftWarnings?.stockWarnings ?? calc.stockWarnings).map((w, i) => (
                    <div key={i}>{w}</div>
                  ))}
                </div>
              )}

              {(serverDraftWarnings?.requiresApproval ?? calc.requiresApproval) && (
                <div className="rounded-md border border-[#c5d6ea] bg-[#f8fbff] p-3 text-xs text-[#2b4263] space-y-1">
                  <div className="font-semibold text-[#102a4e]">Approval needed in Odoo 18:</div>
                  {(serverDraftWarnings?.approvalReasons ?? calc.approvalReasons).map((r, i) => (
                    <div key={i}>· {r}</div>
                  ))}
                </div>
              )}

              <div className="space-y-2 border-t border-[#e3ebf6] pt-3">
                <button
                  type="button"
                  disabled={!perms.createQuotations || calc.items.length === 0 || savingDraft}
                  onClick={() => void handleSaveServerValidatedDraft()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-[#163a70] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#102c56] disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingDraft
                    ? 'Checking & Saving Draft…'
                    : editingDraftId
                      ? 'Check & Update Quotation Draft'
                      : ACTIONS.checkAndSaveQuotationDraft}
                </button>
                <button
                  type="button"
                  disabled={!perms.createQuotations || calc.items.length === 0 || serverPolicyState.loading}
                  onClick={() => void handleVerifyPricingOnServer()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-[#c5d6ea] bg-white px-4 py-2 text-xs font-semibold text-[#163a70] hover:bg-[#f0f5fc] disabled:opacity-50"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {serverPolicyState.loading ? 'Checking Rules...' : ACTIONS.checkPricingApprovalRules}
                </button>
                <p className="text-[11px] text-slate-500">
                  {ACTION_HINTS.checkPricingApprovalRules}
                </p>
                {serverPolicyState.message && (
                  <SystemNotice tone={serverPolicyState.ok ? 'success' : 'error'}>
                    {serverPolicyState.message}
                  </SystemNotice>
                )}
                <button
                  type="button"
                  disabled={!perms.createQuotations || calc.items.length === 0}
                  onClick={handleDownloadCurrentDraftPdf}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-[#d6e2f2] bg-[#f8fbff] px-4 py-2 text-xs font-medium text-[#102a4e] hover:bg-[#eef4fc] disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export Draft PDF
                </button>
                <p className="text-[11px] leading-relaxed text-slate-500">
                  {serverDraftWarnings?.disclaimer ||
                    'This draft is for internal preparation only. Official quotations, taxes, and sales orders are issued in Odoo 18.'}
                </p>
              </div>
            </aside>
          </div>
        </div>
      )}
    </div>
  );
};
