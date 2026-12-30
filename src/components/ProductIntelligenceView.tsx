import { PackageSearch } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ClipboardCopy,
  Download,
  ExternalLink,
  Eye,
  Filter,
  FolderOpen,
  HelpCircle,
  Layers,
  Package,
  Pencil,
  Plus,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import { ACTIONS, TERMS } from '../lib/terminology.ts';
import {
  compareProductsDeterministic,
  computeSolutionConfigFingerprint,
  findAlternativeProducts,
  findRelatedProducts,
  findSupportingKnowledgeDocs,
  formatAdvisorySolutionMarkdown,
  generateContextualClarifyingQuestions,
  getProductStockSummary,
  normalizeCatalogProduct,
  searchAndFilterProducts,
  validateSolutionCompatibility,
  type CompatibilityOverallStatus,
  type DependencyClassification,
  type SolutionDraft,
  type SolutionItemInput,
  type SolutionRequirementEntry,
} from '../engines/productIntelligence.ts';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import {
  deleteAdvisoryDraft,
  listAdvisoryDrafts,
  saveAdvisoryDraft,
  type WorkspaceDataset,
} from '../services/enterpriseData.ts';
import { listCustomerIntakesApi } from '../services/salesWorkflowApi.ts';
import {
  EnterpriseRole,
  PRODUCT_CATEGORIES,
  ROLE_PERMISSIONS,
  type AdvisoryDraftRecord,
  type AuthContext,
  type CustomerIntakeRecord,
  type FilteredProduct,
  type ProductCategory,
  type ProductLifecycleStatus,
  type ProductType,
  type RolePermissions,
  type RetentionPolicyConfig,
  type SavedOpportunityRecord,
  type SolutionComplianceAssessment,
  type SolutionQuotationHandoff,
} from '../types/enterprise.ts';
import { normalizeDepartmentId } from '../lib/departments.ts';
import { recordRecentlyViewed } from '../lib/recentlyViewed.ts';
import { MultiProductCompliancePanel } from './MultiProductCompliancePanel.tsx';
import { SavedSolutionsList, type SavedSolutionTargetStage } from './SavedSolutionsList.tsx';
import {
  BUSINESS_GROUP_PRESETS,
  SolutionWorkspacePanel,
  type SolutionWorkflowStep,
} from './SolutionWorkspacePanel.tsx';
import type { SolutionPrefillPayload } from './RequirementsSolutionsWorkspace.tsx';
import type { KnowledgeDoc } from '../types/enterprise.ts';
import {
  EmptyState,
  FilterSelect,
  PageHeader,
  PaginationControls,
  SearchField,
  StatusBadge,
  ViewTabs,
} from './ui/WorkspacePrimitives.tsx';

interface Props {
  mode: 'catalog' | 'solutions';
  solutionMode?: 'rfp' | 'tender' | 'rfq';
  hideHeader?: boolean;
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions?: RolePermissions;
  authUid?: string;
  authContext?: AuthContext;
  branchFilter: string;
  focusedProductId?: string;
  onClearFocusedProduct?: () => void;
  solutionPrefill?: SolutionPrefillPayload | null;
  onClearSolutionPrefill?: () => void;
  onOpenDocument?: (doc: KnowledgeDoc, page?: number) => void;
  onOpenOpportunities?: () => void;
  onManageDocumentsForProduct?: (product: FilteredProduct) => void;
  onStartSolutionWithProduct?: (product: FilteredProduct) => void;
  onStartSolutionWithProducts?: (items: Array<{ productId: string; quantity: number }>) => void;
  solutionCartItems?: Array<{ productId: string; quantity: number }>;
  onToggleCartProduct?: (productId: string) => void;
  onClearCart?: () => void;
  onSendSolutionToQuotation?: (handoff: SolutionQuotationHandoff) => void;
  onOpenAiWithPrompt: (prompt: string) => void;
}

const DEFAULT_GROUPS = [
  'Compute & Storage',
  'Networking & Wi-Fi',
  'Power & Rack Infrastructure',
  'Printing & Consumables',
  'Workstations & Peripherals',
  'Software & Licensing',
];

function makeStableSolutionId(): string {
  return `sol_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function createEmptyDraft(
  targetBranchId: string,
  ownerName?: string,
  solutionMode?: 'rfp' | 'tender' | 'rfq',
): SolutionDraft {
  const now = new Date().toISOString();
  const workflowSourceType =
    solutionMode === 'rfp'
      ? 'rfp'
      : solutionMode === 'tender'
        ? 'tender'
        : solutionMode === 'rfq'
          ? 'text-request'
          : undefined;
  const allowQuotation = solutionMode === 'rfp' || solutionMode === 'tender' ? false : true;
  return {
    id: makeStableSolutionId(),
    title: '',
    customerName: '',
    customerContext: '',
    targetBranchId: targetBranchId === 'ALL' ? '' : targetBranchId,
    groups: [...BUSINESS_GROUP_PRESETS],
    useProductGroups: false,
    groupOrigins: {},
    items: [],
    requirements: [],
    requirementsNotes: '',
    workflowSourceType,
    allowQuotation,
    createdAt: now,
    updatedAt: now,
    ownerName: ownerName || undefined,
    requireBackupPower: true,
    requireRackEnclosure: false,
    lifecycleState: 'active',
    advisoryOnly: true,
  };
}

function formatDependencyLabel(cls: DependencyClassification): { label: string; tone: string } {
  switch (cls) {
    case 'mandatory-component':
      return { label: 'Mandatory component', tone: 'bg-danger-soft text-danger border-danger/25' };
    case 'required-accessory':
      return { label: 'Required accessory', tone: 'bg-warning-soft text-warning border-warning/25' };
    case 'recommended-accessory':
      return { label: 'Recommended accessory', tone: 'bg-brand-soft text-brand-dark border-brand/25' };
    case 'consumable':
      return { label: 'Recurring consumable', tone: 'bg-brand-soft text-brand-dark border-brand/25' };
    case 'optional-spare':
      return { label: 'Optional spare', tone: 'bg-slate-100 text-slate-700 border-slate-200' };
    case 'maintenance-component':
      return { label: 'Maintenance kit', tone: 'bg-success-soft text-success-dark border-success/25' };
    default:
      return { label: cls, tone: 'bg-slate-100 text-slate-700 border-slate-200' };
  }
}

function getCompatibilityBadgeStyle(status: CompatibilityOverallStatus): {
  bg: string;
  text: string;
  border: string;
  icon: React.ReactNode;
} {
  switch (status) {
    case 'Compatible':
      return {
        bg: 'bg-success-soft',
        text: 'text-success-dark',
        border: 'border-success/25',
        icon: <CheckCircle2 className="w-4 h-4 text-success-dark" />,
      };
    case 'Incompatible':
      return {
        bg: 'bg-danger-soft',
        text: 'text-danger',
        border: 'border-danger/25',
        icon: <ShieldAlert className="w-4 h-4 text-danger" />,
      };
    case 'Incomplete Information':
      return {
        bg: 'bg-warning-soft',
        text: 'text-warning',
        border: 'border-warning/25',
        icon: <HelpCircle className="w-4 h-4 text-warning" />,
      };
    case 'Requires Manual Verification':
    default:
      return {
        bg: 'bg-brand-soft',
        text: 'text-brand-dark',
        border: 'border-edge',
        icon: <AlertTriangle className="w-4 h-4 text-brand" />,
      };
  }
}

function getLifecycleBadgeClass(status: ProductLifecycleStatus): string {
  switch (status) {
    case 'Active':
      return 'bg-success-soft text-success-dark border-success/25';
    case 'End of Sale':
      return 'bg-warning-soft text-warning border-warning/25';
    case 'End of Support':
    case 'Deprecated':
      return 'bg-danger-soft text-danger border-danger/25';
    default:
      return 'bg-brand-soft text-slate-600 border-edge';
  }
}

export const ProductIntelligenceView: React.FC<Props> = ({
  mode,
  solutionMode,
  hideHeader = false,
  data,
  role,
  permissions,
  authUid,
  authContext,
  branchFilter,
  focusedProductId,
  onClearFocusedProduct,
  solutionPrefill,
  onClearSolutionPrefill,
  onOpenDocument,
  onOpenOpportunities,
  onManageDocumentsForProduct,
  onStartSolutionWithProduct,
  onStartSolutionWithProducts,
  solutionCartItems,
  onToggleCartProduct,
  onClearCart,
  onSendSolutionToQuotation,
  onOpenAiWithPrompt,
}) => {
  const perms = permissions ?? ROLE_PERMISSIONS[role];
  const effectiveUid = authUid || authContext?.uid || '';
  const [activeTab, setActiveTab] = useState<'catalog' | 'solutions'>(mode);

  useEffect(() => {
    setActiveTab(mode);
  }, [mode]);

  // Catalog search & filter state
  const [query, setQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<ProductCategory | 'ALL'>('ALL');
  const [brandFilter, setBrandFilter] = useState<string>('ALL');
  const [lifecycleFilter, setLifecycleFilter] = useState<ProductLifecycleStatus | 'ALL'>('ALL');
  const [productTypeFilter, setProductTypeFilter] = useState<ProductType | 'ALL'>('ALL');
  const [inStockOnly, setInStockOnly] = useState(false);

  // Dedicated Product Detail view & comparison tray state
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailTab, setDetailTab] = useState<'overview' | 'specs' | 'documents' | 'related'>('overview');
  const [selectedProductId, setSelectedProductId] = useState<string>(
    data.products[0]?.id ?? '',
  );
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [showComparisonTable, setShowComparisonTable] = useState(false);
  const [productHistoryStack, setProductHistoryStack] = useState<string[]>([]);
  const [localCollectedItems, setLocalCollectedItems] = useState<
    Array<{ product: FilteredProduct; quantity: number }>
  >([]);
  const usingGlobalCart = Boolean(solutionCartItems && onToggleCartProduct);
  const collectedSolutionItems = useMemo(() => {
    if (usingGlobalCart && solutionCartItems) {
      return solutionCartItems
        .map((item) => {
          const product = data.products.find((p) => p.id === item.productId);
          return product ? { product, quantity: item.quantity } : null;
        })
        .filter((entry): entry is { product: FilteredProduct; quantity: number } => Boolean(entry));
    }
    return localCollectedItems;
  }, [usingGlobalCart, solutionCartItems, data.products, localCollectedItems]);

  function closeProductModal() {
    setDetailOpen(false);
    setProductHistoryStack([]);
  }

  function openRelatedProduct(nextId: string) {
    if (selectedProductId && selectedProductId !== nextId) {
      setProductHistoryStack((prev) => [...prev, selectedProductId]);
    }
    setSelectedProductId(nextId);
    setDetailTab('overview');
  }

  function goBackToPreviousProduct() {
    setProductHistoryStack((prev) => {
      if (prev.length === 0) return prev;
      const previousId = prev[prev.length - 1];
      setSelectedProductId(previousId);
      setDetailTab('overview');
      return prev.slice(0, -1);
    });
  }

  function isProductCollected(productId: string) {
    return collectedSolutionItems.some((item) => item.product.id === productId);
  }

  function toggleCollectProduct(product: FilteredProduct) {
    if (usingGlobalCart && onToggleCartProduct) {
      onToggleCartProduct(product.id);
      return;
    }
    setLocalCollectedItems((prev) =>
      prev.some((item) => item.product.id === product.id)
        ? prev.filter((item) => item.product.id !== product.id)
        : [...prev, { product, quantity: 1 }],
    );
  }

  function clearCollectedProducts() {
    if (usingGlobalCart && onClearCart) {
      onClearCart();
      return;
    }
    setLocalCollectedItems([]);
  }

  function openComparisonTray() {
    setShowComparisonTable(true);
    closeProductModal();
    window.setTimeout(() => {
      document.getElementById('product-comparison-tray')?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }, 60);
  }

  function launchCollectedSolution() {
    if (collectedSolutionItems.length === 0) return;
    if (onStartSolutionWithProducts) {
      onStartSolutionWithProducts(
        collectedSolutionItems.map((i) => ({ productId: i.product.id, quantity: i.quantity })),
      );
    } else if (collectedSolutionItems.length === 1 && onStartSolutionWithProduct) {
      onStartSolutionWithProduct(collectedSolutionItems[0].product);
    } else {
      collectedSolutionItems.forEach((i) => addProductToSolution(i.product, i.quantity));
      setActiveTab('solutions');
    }
    clearCollectedProducts();
    closeProductModal();
  }

  useEffect(() => {
    if (!detailOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeProductModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [detailOpen]);

  // Solution Builder persisted draft state (AdvisoryDraftRepository — never written to Odoo)
  const currentUserLabel = authContext?.displayName || authContext?.email || 'Current user';
  const [draft, setDraft] = useState<SolutionDraft>(() =>
    createEmptyDraft(branchFilter, currentUserLabel, solutionMode),
  );
  const [linkedCustomerId, setLinkedCustomerId] = useState<string>('');
  const [linkedIntakeId, setLinkedIntakeId] = useState<string>('');
  const [availableIntakes, setAvailableIntakes] = useState<CustomerIntakeRecord[]>([]);
  useEffect(() => {
    let active = true;
    listCustomerIntakesApi(branchFilter)
      .then((res) => {
        if (active) setAvailableIntakes(res.intakes ?? []);
      })
      .catch(() => {
        if (active) setAvailableIntakes([]);
      });
    return () => {
      active = false;
    };
  }, [branchFilter]);
  const [savedSolutions, setSavedSolutions] = useState<AdvisoryDraftRecord[]>([]);
  const [showSavedSolutions, setShowSavedSolutions] = useState<boolean>(
    Boolean(solutionMode && !solutionPrefill),
  );
  const [solutionStage, setSolutionStage] = useState<SolutionWorkflowStep>('start');

  // When switching between the dedicated RFP / Tender / RFQ menus without a prefill,
  // land cleanly on that menu's saved list.
  useEffect(() => {
    if (solutionMode && !solutionPrefill) {
      setShowSavedSolutions(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [solutionMode]);
  const [inactivityThresholdDays, setInactivityThresholdDays] = useState<number>(90);
  const [editingGroupName, setEditingGroupName] = useState<string | null>(null);
  const [editingGroupDraft, setEditingGroupDraft] = useState<string>('');
  const [solutionDraftError, setSolutionDraftError] = useState<string>('');
  const [solutionDraftNotice, setSolutionDraftNotice] = useState<string>('');
  const [savingSolution, setSavingSolution] = useState(false);
  const [aiPreparing, setAiPreparing] = useState(false);
  const [savingToTender, setSavingToTender] = useState(false);
  const [requireBackupPower, setRequireBackupPower] = useState(true);
  const [requireRackEnclosure, setRequireRackEnclosure] = useState(false);
  const [quickAddProductId, setQuickAddProductId] = useState<string>(
    data.products[0]?.id ?? '',
  );
  const [quickAddQty, setQuickAddQty] = useState<number>(1);
  const [quickAddGroup, setQuickAddGroup] = useState<string>(DEFAULT_GROUPS[0]);
  const [newGroupName, setNewGroupName] = useState('');
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [showMarkdownPreview, setShowMarkdownPreview] = useState(false);

  useEffect(() => {
    let active = true;
    void apiRequestJson<{ policy: RetentionPolicyConfig }>('/api/admin/retention-policy', {
      method: 'GET',
    })
      .then((res) => {
        if (active && res?.policy?.draftInactivityDays) {
          setInactivityThresholdDays(res.policy.draftInactivityDays);
        }
      })
      .catch(() => {
        // Fallback default already set
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (!effectiveUid) {
      setSavedSolutions([]);
      return;
    }
    setSolutionDraftError('');
    void Promise.all([
      listAdvisoryDrafts(effectiveUid, 'solution'),
      solutionMode === 'tender' || !solutionMode
        ? apiRequestJson<{ opportunities?: SavedOpportunityRecord[] }>('/api/opportunities/saved', {
            method: 'GET',
          })
            .then((r) => (Array.isArray(r.opportunities) ? r.opportunities : []))
            .catch(() => [] as SavedOpportunityRecord[])
        : Promise.resolve([] as SavedOpportunityRecord[]),
    ])
      .then(([records, savedOpps]) => {
        if (!active) return;
        const allowAll = authContext?.allowAllBranches ?? true;
        const allowed = new Set(
          (authContext?.allowedBranchIds ?? []).map((id) => normalizeDepartmentId(id)),
        );
        const normFilter =
          branchFilter && branchFilter !== 'ALL' && branchFilter !== 'all'
            ? normalizeDepartmentId(branchFilter)
            : '';

        const filteredDrafts = records
          .filter((r) => allowAll || allowed.has(normalizeDepartmentId(r.branchId)))
          .filter((r) => !normFilter || normalizeDepartmentId(r.branchId) === normFilter);

        const linkedOppIds = new Set<string>();
        for (const rec of records) {
          try {
            const p = JSON.parse(rec.payloadJson) as Partial<SolutionDraft>;
            if (p.linkedOpportunityId) linkedOppIds.add(p.linkedOpportunityId);
          } catch {
            // ignore malformed payload
          }
        }

        const tenderRecords: AdvisoryDraftRecord[] = savedOpps
          .filter((opp) => Boolean(opp.aiAssessment?.attachedSolution))
          .filter((opp) => !linkedOppIds.has(opp.id))
          .filter((opp) => allowAll || allowed.has(normalizeDepartmentId(opp.branchId)))
          .filter((opp) => !normFilter || normalizeDepartmentId(opp.branchId) === normFilter)
          .map((opp) => {
            const attached = opp.aiAssessment!.attachedSolution!;
            const draftPayload: SolutionDraft = {
              id: `tender_opp_${opp.id}`,
              title: opp.title,
              customerName: opp.procuringOrganization,
              customerContext: opp.description || '',
              targetBranchId: normalizeDepartmentId(opp.branchId),
              groups: ['Main Equipment'],
              items: (attached.recommendedItems ?? []).map((it) => ({
                productId: it.productId,
                quantity: Math.max(1, Number(it.quantity) || 1),
                groupName: 'Main Equipment',
                origin: 'ai-suggestion',
                recommendationReason: it.reason,
              })),
              requirements: (attached.requirements ?? []).map((req, idx) => ({
                id: req.code || `REQ-${idx + 1}`,
                requirementCode: req.code || `REQ-${idx + 1}`,
                title: req.title,
                specification: req.specification,
                category: 'general',
                mandatory: req.mandatory,
                source: 'ai-suggestion',
                reviewStatus: 'needs-review',
              })),
              requirementsNotes: opp.followUpNotes || '',
              linkedOpportunityId: opp.id,
              linkedOpportunityRef: opp.referenceNumber || opp.id,
              workflowSourceType: 'tender',
              allowQuotation: false,
              approvalStatus: attached.approvalStatus,
              approvedAt: attached.approvedAt,
              approvedByName: attached.approvedByName,
              aiPreparationSummary: attached.summary,
              aiPreparationMode: attached.analysisMode,
              aiMissingInfo: attached.missingInfo,
              ownerName: opp.assignedOwnerName || currentUserLabel,
              lifecycleState: 'active',
              createdAt: attached.preparedAt || opp.createdAt,
              updatedAt: attached.updatedAt || opp.updatedAt,
              advisoryOnly: true,
            };
            return {
              id: draftPayload.id,
              ownerUid: effectiveUid,
              branchId: draftPayload.targetBranchId,
              draftType: 'solution',
              title: opp.title,
              status: 'Draft',
              payloadJson: JSON.stringify(draftPayload),
              createdAt: draftPayload.createdAt,
              updatedAt: draftPayload.updatedAt,
            };
          });

        setSavedSolutions([...filteredDrafts, ...tenderRecords]);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setSolutionDraftError(
          err instanceof Error
            ? `Unable to load saved solution drafts: ${err.message}`
            : 'Unable to load saved solution drafts.',
        );
      });
    return () => {
      active = false;
    };
  }, [effectiveUid, authContext?.allowAllBranches, authContext?.allowedBranchIds, branchFilter, solutionMode, currentUserLabel]);

  const [latestCompliance, setLatestCompliance] = useState<SolutionComplianceAssessment | null>(null);

  const brands = useMemo(() => {
    const unique = Array.from(new Set(data.products.map((p) => p.brand).filter(Boolean)));
    return unique.sort();
  }, [data.products]);

  const filteredProducts = useMemo(
    () =>
      searchAndFilterProducts(data.products, data.inventory, {
        query,
        category: categoryFilter,
        brand: brandFilter,
        lifecycleStatus: lifecycleFilter,
        productType: productTypeFilter,
        inStockOnly,
        branchId: branchFilter,
      }),
    [
      data.products,
      data.inventory,
      query,
      categoryFilter,
      brandFilter,
      lifecycleFilter,
      productTypeFilter,
      inStockOnly,
      branchFilter,
    ],
  );
  const productPage = usePaginatedItems(filteredProducts, 8);

  const selectedNormalized = useMemo(() => {
    const found =
      data.products.find((p) => p.id === selectedProductId) ??
      filteredProducts[0]?.product ??
      data.products[0];
    return found ? normalizeCatalogProduct(found) : null;
  }, [data.products, filteredProducts, selectedProductId]);

  useEffect(() => {
    if (focusedProductId && data.products.some((p) => p.id === focusedProductId)) {
      setSelectedProductId(focusedProductId);
      setDetailTab('overview');
      setDetailOpen(true);
      setActiveTab('catalog');
      onClearFocusedProduct?.();
    }
  }, [focusedProductId, data.products, onClearFocusedProduct]);

  useEffect(() => {
    if (!solutionPrefill) return;
    setActiveTab('solutions');

    const isFreshContext =
      solutionPrefill.sourceType === 'opportunity' ||
      solutionPrefill.sourceType === 'tender' ||
      solutionPrefill.sourceType === 'rfp' ||
      solutionPrefill.sourceType === 'text-request' ||
      solutionPrefill.sourceType === 'compatibility' ||
      solutionPrefill.sourceType === 'cart';

    const isNoQuoteSource =
      solutionPrefill.sourceType === 'tender' ||
      solutionPrefill.sourceType === 'rfp' ||
      solutionPrefill.allowQuotation === false;
    const workflowSourceType =
      solutionPrefill.sourceType === 'rfp'
        ? 'rfp'
        : solutionPrefill.sourceType === 'tender' || solutionPrefill.sourceType === 'opportunity'
          ? 'tender'
          : solutionPrefill.sourceType === 'text-request'
            ? 'text-request'
            : 'manual';

    // Match customer by explicit ID or organization name
    const matchedCustomer = solutionPrefill.customerId
      ? data.customers.find((c) => c.id === solutionPrefill.customerId)
      : solutionPrefill.organization
        ? data.customers.find(
            (c) => c.name.trim().toLowerCase() === solutionPrefill.organization!.trim().toLowerCase(),
          )
        : undefined;

    if (matchedCustomer) {
      setLinkedCustomerId(matchedCustomer.id);
    } else if (solutionPrefill.customerId) {
      setLinkedCustomerId(solutionPrefill.customerId);
    } else if (isFreshContext) {
      setLinkedCustomerId('');
    }

    // Automatically discover linked RFP / knowledge documents matching sourceDocumentIds or opportunity ref
    const refLower = solutionPrefill.reference?.trim().toLowerCase();
    const explicitDocIds = new Set(solutionPrefill.sourceDocumentIds ?? []);
    const matchedDocs = data.knowledgeDocs.filter((doc) => {
      if (doc.isArchived) return false;
      if (explicitDocIds.has(doc.id)) return true;
      if (refLower && doc.linkedOpportunityRef && doc.linkedOpportunityRef.trim().toLowerCase() === refLower) {
        return true;
      }
      return false;
    });

    // Build deduplicated requirements from explicit prefill + linked RFP docs
    const reqMap = new Map<string, SolutionRequirementEntry>();
    for (const r of solutionPrefill.requirements ?? []) {
      reqMap.set(r.id, r);
    }
    for (const doc of matchedDocs) {
      for (const r of doc.extractedRequirements ?? []) {
        if (!reqMap.has(r.id)) {
          reqMap.set(r.id, {
            id: r.id,
            requirementCode: r.requirementCode,
            title: r.title,
            specification: r.specification,
            category: r.category,
            mandatory: r.mandatory,
            source: 'extracted-document',
            reviewStatus: r.reviewStatus === 'approved' ? 'confirmed' : 'needs-review',
            sourceDocumentId: doc.id,
            sourceDocumentTitle: doc.title,
            sourcePage: r.sourcePage,
          });
        }
      }
    }
    const importedReqs = Array.from(reqMap.values());
    const matchedDocIds = Array.from(
      new Set([...(solutionPrefill.sourceDocumentIds ?? []), ...matchedDocs.map((d) => d.id)]),
    );

    // Resolve single/multi product additions
    const skuProduct = solutionPrefill.productSku
      ? data.products.find((p) => p.sku.toLowerCase() === solutionPrefill.productSku!.toLowerCase())
      : undefined;
    const incomingItems: Array<{ productId: string; quantity: number }> = [
      ...(solutionPrefill.productIds ?? []).map((p) => ({
        productId: p.productId,
        quantity: Math.max(1, p.quantity ?? 1),
      })),
      ...(solutionPrefill.productId ? [{ productId: solutionPrefill.productId, quantity: 1 }] : []),
      ...(skuProduct ? [{ productId: skuProduct.id, quantity: 1 }] : []),
    ];

    setDraft((prev) => {
      const base = isFreshContext ? createEmptyDraft(branchFilter, currentUserLabel) : prev;
      const nextItems = [...base.items];
      for (const inc of incomingItems) {
        if (!data.products.some((p) => p.id === inc.productId)) continue;
        const existingIdx = nextItems.findIndex((item) => item.productId === inc.productId);
        if (existingIdx >= 0) {
          nextItems[existingIdx] = {
            ...nextItems[existingIdx],
            quantity: Math.max(nextItems[existingIdx].quantity, inc.quantity),
          };
        } else {
          nextItems.push({
            productId: inc.productId,
            quantity: inc.quantity,
            groupName: base.groups[0] || DEFAULT_GROUPS[0],
          });
        }
      }

      const existingReqs = new Set((base.requirements ?? []).map((r) => r.id));
      const mergedReqs = [
        ...(base.requirements ?? []),
        ...importedReqs.filter((r) => !existingReqs.has(r.id)),
      ];

      const mergedDocIds = Array.from(
        new Set([...(base.supportingDocIds ?? []), ...matchedDocIds]),
      );

      const contextParts = [
        solutionPrefill.reference ? `Ref: ${solutionPrefill.reference}` : '',
        solutionPrefill.category ? solutionPrefill.category : '',
        solutionPrefill.deadline ? `Due ${solutionPrefill.deadline}` : '',
      ].filter(Boolean);

      return {
        ...base,
        title: solutionPrefill.title || base.title,
        customerName: matchedCustomer?.name || solutionPrefill.organization || base.customerName,
        customerContext: contextParts.join(' · ') || base.customerContext,
        linkedCustomerId: matchedCustomer?.id || solutionPrefill.customerId || base.linkedCustomerId,
        linkedOpportunityId: solutionPrefill.opportunityId || (isFreshContext ? undefined : base.linkedOpportunityId),
        linkedOpportunityRef: solutionPrefill.reference || (isFreshContext ? undefined : base.linkedOpportunityRef),
        workflowSourceType,
        allowQuotation: !isNoQuoteSource,
        approvalStatus: solutionPrefill.attachedSolution?.approvalStatus ?? (isFreshContext ? 'needs-review' : base.approvalStatus),
        approvedAt: solutionPrefill.attachedSolution?.approvedAt,
        approvedByName: solutionPrefill.attachedSolution?.approvedByName,
        aiPreparationSummary: solutionPrefill.attachedSolution?.summary,
        aiPreparationMode: solutionPrefill.attachedSolution?.analysisMode,
        aiMissingInfo: solutionPrefill.attachedSolution?.missingInfo,
        requirementsNotes: solutionPrefill.notes
          ? isFreshContext
            ? solutionPrefill.notes
            : [base.requirementsNotes, solutionPrefill.notes].filter(Boolean).join('\n\n')
          : base.requirementsNotes,
        requirements: mergedReqs,
        supportingDocIds: mergedDocIds.length > 0 ? mergedDocIds : base.supportingDocIds,
        items: nextItems,
        updatedAt: new Date().toISOString(),
      };
    });

    // Always open the editor when launching from a prefill (RFP, Tender, RFQ, Chat, or Cart)
    setShowSavedSolutions(false);
    // Open on Start when editing a tender's attached solution; Requirements when imported; Products for Cart
    if (solutionPrefill.attachedSolution) {
      setSolutionStage('start');
    } else if (importedReqs.length > 0) {
      setSolutionStage('requirements');
    } else if (
      (solutionPrefill.sourceType === 'cart' || solutionPrefill.sourceType === 'compatibility') &&
      incomingItems.length > 0
    ) {
      setSolutionStage('products');
    } else {
      setSolutionStage('start');
    }

    const summaryBits = [
      importedReqs.length > 0
        ? `${importedReqs.length} requirement${importedReqs.length === 1 ? '' : 's'}`
        : '',
      matchedDocIds.length > 0
        ? `${matchedDocIds.length} document${matchedDocIds.length === 1 ? '' : 's'}`
        : '',
      incomingItems.length > 0
        ? `${incomingItems.length} product${incomingItems.length === 1 ? '' : 's'}`
        : '',
    ].filter(Boolean);

    const sourceName =
      solutionPrefill.sourceType === 'rfp'
        ? 'RFP'
        : solutionPrefill.sourceType === 'tender' || solutionPrefill.sourceType === 'opportunity'
          ? 'Tender (Documented Only — No Quotation)'
          : solutionPrefill.sourceType === 'cart'
            ? 'Solution Cart'
            : solutionPrefill.sourceType === 'compatibility'
              ? 'Compatibility Check'
              : 'Source';

    setSolutionDraftNotice(
      solutionPrefill.sourceType === 'cart'
        ? `Loaded ${incomingItems.length} collected product${incomingItems.length === 1 ? '' : 's'} into Groups.`
        : summaryBits.length > 0
          ? `Loaded from ${sourceName}: "${solutionPrefill.title || solutionPrefill.organization || 'Untitled'}" (${summaryBits.join(', ')} included).`
          : `Loaded from ${sourceName}: "${solutionPrefill.title || solutionPrefill.organization || 'Untitled'}".`,
    );

    if (
      solutionPrefill.autoPrepareWithAi &&
      (solutionPrefill.sourceType === 'rfp' ||
        solutionPrefill.sourceType === 'tender' ||
        solutionPrefill.sourceType === 'text-request')
    ) {
      void handlePrepareSolutionWithAi({
        sourceType: solutionPrefill.sourceType,
        requestText: solutionPrefill.notes || solutionPrefill.title || '',
        title: solutionPrefill.title,
        organization: solutionPrefill.organization,
        reference: solutionPrefill.reference,
        deadline: solutionPrefill.deadline,
        opportunityId: solutionPrefill.opportunityId,
        sourceDocumentIds: matchedDocIds,
        stayOnCurrentStage: importedReqs.length > 0,
        requirements: importedReqs.map((r) => ({
          code: r.requirementCode,
          title: r.title,
          specification: r.specification,
          mandatory: r.mandatory,
        })),
      });
    }

    onClearSolutionPrefill?.();
  }, [solutionPrefill, data.customers, data.knowledgeDocs, data.products, branchFilter, currentUserLabel, onClearSolutionPrefill]);

  useEffect(() => {
    if (selectedNormalized?.product && effectiveUid) {
      recordRecentlyViewed(effectiveUid, {
        kind: 'product',
        id: selectedNormalized.product.id,
        title: selectedNormalized.product.name,
        subtitle: selectedNormalized.product.sku,
      });
    }
  }, [selectedNormalized?.product, effectiveUid]);

  const selectedStock = useMemo(
    () =>
      selectedNormalized
        ? getProductStockSummary(selectedNormalized.product, data.inventory, branchFilter)
        : null,
    [selectedNormalized, data.inventory, branchFilter],
  );

  const alternativeProducts = useMemo(
    () =>
      selectedNormalized
        ? findAlternativeProducts(
            selectedNormalized.product,
            data.products,
            data.inventory,
            branchFilter,
            4,
          )
        : [],
    [selectedNormalized, data.products, data.inventory, branchFilter],
  );

  const relatedProducts = useMemo(
    () =>
      selectedNormalized
        ? findRelatedProducts(selectedNormalized.product, data.products, 6)
        : [],
    [selectedNormalized, data.products],
  );

  const comparedProducts = useMemo(
    () =>
      compareIds
        .map((id) => data.products.find((p) => p.id === id))
        .filter((p): p is FilteredProduct => Boolean(p)),
    [compareIds, data.products],
  );

  const comparisonResult = useMemo(
    () => compareProductsDeterministic(comparedProducts, data.inventory, branchFilter),
    [comparedProducts, data.inventory, branchFilter],
  );

  const solutionValidation = useMemo(
    () =>
      validateSolutionCompatibility(draft.items, data.products, {
        customerContext: draft.customerContext,
        targetBranchId: draft.targetBranchId || branchFilter,
        requireBackupPower,
        requireRackEnclosure,
        notes: draft.requirementsNotes,
      }),
    [draft, data.products, branchFilter, requireBackupPower, requireRackEnclosure],
  );

  const currentConfigFingerprint = useMemo(
    () =>
      computeSolutionConfigFingerprint({
        items: draft.items,
        customerName: draft.customerName,
        requirementsNotes: draft.requirementsNotes,
        requireBackupPower,
        requireRackEnclosure,
      }),
    [draft.items, draft.customerName, draft.requirementsNotes, requireBackupPower, requireRackEnclosure],
  );

  const isSavedValidationOutdated = Boolean(
    draft.lastValidationFingerprint && draft.lastValidationFingerprint !== currentConfigFingerprint,
  );
  const isComplianceOutdated = Boolean(
    draft.lastComplianceSummary?.fingerprint &&
      draft.lastComplianceSummary.fingerprint !== currentConfigFingerprint,
  );
  const isSolutionOutdated = isSavedValidationOutdated || isComplianceOutdated;

  const clarifyingQuestions = useMemo(
    () =>
      generateContextualClarifyingQuestions(draft.items, data.products, solutionValidation, {
        customerName: draft.customerName,
        requireBackupPower,
        requireRackEnclosure,
      }),
    [draft.items, data.products, solutionValidation, draft.customerName, requireBackupPower, requireRackEnclosure],
  );

  const branchNameById = useMemo(
    () => new Map(data.branches.map((b) => [b.id, `${b.city} (${b.warehouseCode})`])),
    [data.branches],
  );

  const advisoryMarkdown = useMemo(
    () =>
      formatAdvisorySolutionMarkdown(
        draft,
        data.products,
        solutionValidation,
        true,
      ),
    [draft, data.products, solutionValidation],
  );

  const productById = useMemo(
    () => new Map(data.products.map((p) => [p.id, p])),
    [data.products],
  );

  const selectedSupportingDocs = useMemo(
    () =>
      selectedNormalized
        ? findSupportingKnowledgeDocs([selectedNormalized.product], data.knowledgeDocs)
        : [],
    [selectedNormalized, data.knowledgeDocs],
  );

  const solutionSupportingDocs = useMemo(() => {
    const itemsProducts = draft.items
      .map((i) => productById.get(i.productId))
      .filter((p): p is FilteredProduct => Boolean(p));
    return findSupportingKnowledgeDocs(itemsProducts, data.knowledgeDocs);
  }, [draft.items, productById, data.knowledgeDocs]);

  const catalogProvenance = data.provenance ?? {
    source: 'synthetic-demo' as const,
    isSynthetic: true,
    authoritativeForBusinessOps: false,
    label: 'Synthetic Demo Catalog',
    note: '',
  };

  function toggleCompare(productId: string) {
    setCompareIds((prev) => {
      if (prev.includes(productId)) {
        return prev.filter((id) => id !== productId);
      }
      if (prev.length >= 4) {
        return [...prev.slice(1), productId];
      }
      return [...prev, productId];
    });
  }

  function addProductToSolution(
    product: FilteredProduct,
    quantity = 1,
    groupName?: string,
    extra?: Partial<Pick<SolutionItemInput, 'origin' | 'isOptional' | 'recommendationReason' | 'addressedRequirementCode'>>,
  ) {
    const inferredGroup =
      groupName ??
      (product.category === 'Power Protection & UPS' ||
      product.category === 'Infrastructure Components'
        ? 'Power Protection'
        : product.category === 'Networking Equipment'
          ? 'Networking Components'
          : product.category === 'Toner Cartridge' ||
              product.category === 'Ink & Supplies' ||
              product.category === 'Maintenance Kit' ||
              product.category === 'Accessories & Peripherals'
            ? 'Accessories and Consumables'
            : 'Main Equipment');

    setDraft((prev) => {
      const existingIdx = prev.items.findIndex(
        (item) => item.productId === product.id && item.groupName === inferredGroup,
      );
      const nextGroups = prev.groups.includes(inferredGroup)
        ? prev.groups
        : [...prev.groups, inferredGroup];
      let nextItems: SolutionItemInput[];
      if (existingIdx >= 0) {
        nextItems = prev.items.map((item, idx) =>
          idx === existingIdx
            ? { ...item, quantity: item.quantity + Math.max(1, quantity) }
            : item,
        );
      } else {
        nextItems = [
          ...prev.items,
          {
            productId: product.id,
            quantity: Math.max(1, quantity),
            groupName: inferredGroup,
            origin: extra?.origin ?? 'user',
            isOptional: extra?.isOptional,
            recommendationReason: extra?.recommendationReason,
            addressedRequirementCode: extra?.addressedRequirementCode,
          },
        ];
      }
      return {
        ...prev,
        groups: nextGroups,
        items: nextItems,
        updatedAt: new Date().toISOString(),
      };
    });
  }

  function swapSolutionProduct(oldSku: string, replacement: FilteredProduct) {
    const oldProduct = data.products.find((p) => p.sku === oldSku);
    if (!oldProduct) return;
    setDraft((prev) => ({
      ...prev,
      items: prev.items.map((item) =>
        item.productId === oldProduct.id
          ? { ...item, productId: replacement.id }
          : item,
      ),
      updatedAt: new Date().toISOString(),
    }));
  }

  function handleDownloadAdvisoryMarkdown() {
    const blob = new Blob([advisoryMarkdown], {
      type: 'text/markdown;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(draft.title || 'amu-solution-summary')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleCopyMarkdown() {
    try {
      await navigator.clipboard.writeText(advisoryMarkdown);
      setCopyFeedback('Copied advisory summary to clipboard');
      setTimeout(() => setCopyFeedback(null), 2500);
    } catch {
      setCopyFeedback('Clipboard unavailable — use Download .md or Preview');
      setTimeout(() => setCopyFeedback(null), 3000);
    }
  }

  function handleExplainProductWithAi(p: FilteredProduct) {
    onOpenAiWithPrompt(
      `Advisory request only: Using compare_products and search_products for SKU "${p.sku}" (${p.name}), summarize its technical specifications, list any unavailable fields honestly, explain what dependencies or compatible items exist, and suggest 3 discovery questions I should clarify with the customer. Label all recommendations as Advisory Only and do not quote official discounts or guarantees.`,
    );
  }

  function handleExplainComparisonWithAi() {
    const skus = comparedProducts.map((p) => p.sku).join(', ');
    onOpenAiWithPrompt(
      `Advisory request only: Run compare_products on [${skus}]. Summarize the technical differences, missing specifications, warranty/lifecycle differences, and key questions to ask the customer before selecting an option. Label as Advisory Only.`,
    );
  }

  function handleExplainValidationWithAi() {
    const itemsList = draft.items
      .map((item) => {
        const p = productById.get(item.productId);
        return p ? `{ sku: "${p.sku}", quantity: ${item.quantity} }` : null;
      })
      .filter(Boolean)
      .join(', ');
    const customerPrompt = draft.customerName.trim()
      ? `for customer "${draft.customerName.trim()}"`
      : '(customer context has not been provided)';

    onOpenAiWithPrompt(
      `Advisory request only: Call validate_solution_compatibility with items [${itemsList}], requireBackupPower=${requireBackupPower}, requireRackEnclosure=${requireRackEnclosure}. Explain the deterministic compatibility findings (${solutionValidation.overallStatus}), use real product metadata and power basis without overriding the deterministic result, distinguish Verified Fact / Document Evidence / Deterministic Rule Result / AI Suggestion / Unknown, and suggest 4 clarifying questions ${customerPrompt}. Remember: this is not an official Odoo quotation.`,
    );
  }

  function handleRenameGroup(oldName: string, nextRawName: string) {
    const nextName = nextRawName.trim();
    setEditingGroupName(null);
    setEditingGroupDraft('');
    if (!nextName || nextName === oldName) return;
    setDraft((prev) => ({
      ...prev,
      groups: Array.from(
        new Set(prev.groups.map((g) => (g === oldName ? nextName : g))),
      ),
      items: prev.items.map((item) =>
        (item.groupName || 'Core Infrastructure') === oldName
          ? { ...item, groupName: nextName }
          : item,
      ),
      updatedAt: new Date().toISOString(),
    }));
    if (quickAddGroup === oldName) setQuickAddGroup(nextName);
  }

  function handleMoveItemGroup(itemIndex: number, targetGroup: string) {
    setDraft((prev) => ({
      ...prev,
      groups: prev.groups.includes(targetGroup) ? prev.groups : [...prev.groups, targetGroup],
      items: prev.items.map((it, idx) =>
        idx === itemIndex ? { ...it, groupName: targetGroup } : it,
      ),
      updatedAt: new Date().toISOString(),
    }));
  }

  async function handleSaveSolutionDraft(override?: Partial<SolutionDraft>) {
    setSolutionDraftError('');
    setSolutionDraftNotice('');
    if (!effectiveUid) {
      setSolutionDraftError('Signed-in user ID is unavailable; cannot persist solution draft.');
      return;
    }
    const targetBranch =
      override?.targetBranchId ||
      draft.targetBranchId ||
      (branchFilter && branchFilter !== 'ALL' && branchFilter !== 'all' ? branchFilter : '') ||
      data.branches[0]?.id ||
      'dept_ict';
    const now = new Date().toISOString();
    const payloadToSave: SolutionDraft = {
      ...draft,
      ...override,
      targetBranchId: targetBranch,
      createdAt: override?.createdAt || draft.createdAt || now,
      updatedAt: now,
      ownerName: override?.ownerName || draft.ownerName || currentUserLabel,
      linkedCustomerId: linkedCustomerId || undefined,
      linkedIntakeId: linkedIntakeId || undefined,
      requireBackupPower,
      requireRackEnclosure,
      lifecycleState: override?.lifecycleState || draft.lifecycleState || 'active',
      supportingDocIds: solutionSupportingDocs.map((s) => s.doc.id),
      lastValidation: solutionValidation,
      lastValidationFingerprint: currentConfigFingerprint,
      lastComplianceSummary: override?.lastComplianceSummary ?? draft.lastComplianceSummary,
      advisoryOnly: true,
    };
    setSavingSolution(true);
    try {
      const saved = await saveAdvisoryDraft(effectiveUid, {
        id: payloadToSave.id,
        branchId: targetBranch,
        draftType: 'solution',
        title: payloadToSave.title || 'Untitled Solution Draft',
        payloadJson: JSON.stringify(payloadToSave),
      });
      setDraft(payloadToSave);
      setSavedSolutions((prev) => [saved, ...prev.filter((item) => item.id !== saved.id)]);
      setSolutionDraftNotice(`Saved advisory solution draft "${saved.title}" (branch: ${saved.branchId}).`);
    } catch (err) {
      setSolutionDraftError(
        err instanceof Error ? `Failed to save solution draft: ${err.message}` : 'Failed to save solution draft.',
      );
    } finally {
      setSavingSolution(false);
    }
  }

  function handleLoadSolutionDraft(
    record: AdvisoryDraftRecord,
    targetStage?: SavedSolutionTargetStage,
  ) {
    setSolutionDraftError('');
    setSolutionDraftNotice('');
    try {
      const parsed = JSON.parse(record.payloadJson) as Partial<SolutionDraft>;
      if (!parsed || !Array.isArray(parsed.items)) {
        setSolutionDraftError('Saved solution draft payload could not be parsed.');
        return;
      }
      const isTenderOrRfp =
        parsed.workflowSourceType === 'tender' ||
        parsed.workflowSourceType === 'rfp' ||
        Boolean(parsed.linkedOpportunityId) ||
        parsed.allowQuotation === false;
      const defaultStage: SolutionWorkflowStep =
        parsed.items.length === 0
          ? 'products'
          : isTenderOrRfp
            ? Array.isArray(parsed.submissionDocuments) && parsed.submissionDocuments.length > 0
              ? 'submission-review'
              : 'compliance'
            : 'review';
      const mappedStage: SolutionWorkflowStep = !targetStage
        ? defaultStage
        : targetStage === 'context'
          ? 'start'
          : targetStage === 'compatibility'
            ? 'compliance'
            : targetStage;
      setDraft({
        id: record.id,
        title: parsed.title || record.title,
        customerName: parsed.customerName || '',
        customerContext: parsed.customerContext || '',
        targetBranchId: parsed.targetBranchId || record.branchId,
        groups: Array.isArray(parsed.groups) && parsed.groups.length > 0 ? parsed.groups : [...BUSINESS_GROUP_PRESETS],
        useProductGroups: Boolean(parsed.useProductGroups),
        groupOrigins: parsed.groupOrigins ?? {},
        items: parsed.items,
        requirements: Array.isArray(parsed.requirements) ? parsed.requirements : [],
        requirementsNotes: parsed.requirementsNotes || '',
        submissionDocuments: Array.isArray(parsed.submissionDocuments) ? parsed.submissionDocuments : undefined,
        createdAt:
          parsed.createdAt ||
          (typeof record.createdAt === 'string'
            ? record.createdAt
            : typeof record.updatedAt === 'string'
              ? record.updatedAt
              : record.createdAt instanceof Date
                ? record.createdAt.toISOString()
                : undefined),
        updatedAt:
          parsed.updatedAt ||
          (typeof record.updatedAt === 'string'
            ? record.updatedAt
            : record.updatedAt instanceof Date
              ? record.updatedAt.toISOString()
              : typeof record.createdAt === 'string'
                ? record.createdAt
                : new Date().toISOString()),
        ownerName: parsed.ownerName || currentUserLabel,
        linkedCustomerId: parsed.linkedCustomerId,
        linkedIntakeId: parsed.linkedIntakeId,
        linkedOpportunityId: parsed.linkedOpportunityId,
        linkedOpportunityRef: parsed.linkedOpportunityRef,
        workflowSourceType: parsed.workflowSourceType,
        allowQuotation: parsed.allowQuotation,
        approvalStatus: parsed.approvalStatus,
        approvedAt: parsed.approvedAt,
        approvedByName: parsed.approvedByName,
        aiPreparationSummary: parsed.aiPreparationSummary,
        aiPreparationMode: parsed.aiPreparationMode,
        aiMissingInfo: parsed.aiMissingInfo,
        requireBackupPower: typeof parsed.requireBackupPower === 'boolean' ? parsed.requireBackupPower : true,
        requireRackEnclosure: typeof parsed.requireRackEnclosure === 'boolean' ? parsed.requireRackEnclosure : false,
        lifecycleState: parsed.lifecycleState === 'archived' ? 'archived' : 'active',
        archivedAt: parsed.archivedAt,
        supportingDocIds: parsed.supportingDocIds,
        lastValidation: parsed.lastValidation,
        lastValidationFingerprint: parsed.lastValidationFingerprint,
        lastComplianceSummary: parsed.lastComplianceSummary,
        advisoryOnly: true,
      });
      setLinkedCustomerId(parsed.linkedCustomerId || '');
      setLinkedIntakeId(parsed.linkedIntakeId || '');
      setRequireBackupPower(typeof parsed.requireBackupPower === 'boolean' ? parsed.requireBackupPower : true);
      setRequireRackEnclosure(typeof parsed.requireRackEnclosure === 'boolean' ? parsed.requireRackEnclosure : false);
      setShowSavedSolutions(false);
      setSolutionStage(mappedStage);
      setSolutionDraftNotice(`Opened saved solution "${record.title}".`);
    } catch {
      setSolutionDraftError('Saved solution draft payload is invalid JSON.');
    }
  }

  async function handleDuplicateSolutionDraft(record: AdvisoryDraftRecord) {
    setSolutionDraftError('');
    setSolutionDraftNotice('');
    if (!effectiveUid) return;
    try {
      const parsed = JSON.parse(record.payloadJson) as Partial<SolutionDraft>;
      const now = new Date().toISOString();
      const newId = makeStableSolutionId();
      const copyTitle = `${parsed.title || record.title} (Copy)`;
      const copyPayload: SolutionDraft = {
        id: newId,
        title: copyTitle,
        customerName: parsed.customerName || '',
        customerContext: parsed.customerContext || '',
        targetBranchId: parsed.targetBranchId || record.branchId,
        groups: Array.isArray(parsed.groups) && parsed.groups.length > 0 ? [...parsed.groups] : [...DEFAULT_GROUPS],
        items: Array.isArray(parsed.items) ? parsed.items.map((i) => ({ ...i })) : [],
        requirementsNotes: parsed.requirementsNotes || '',
        createdAt: now,
        updatedAt: now,
        ownerName: currentUserLabel,
        linkedCustomerId: parsed.linkedCustomerId,
        linkedIntakeId: parsed.linkedIntakeId,
        linkedOpportunityId: parsed.linkedOpportunityId,
        linkedOpportunityRef: parsed.linkedOpportunityRef,
        workflowSourceType: parsed.workflowSourceType,
        allowQuotation: parsed.allowQuotation,
        approvalStatus: parsed.approvalStatus,
        approvedAt: parsed.approvedAt,
        approvedByName: parsed.approvedByName,
        aiPreparationSummary: parsed.aiPreparationSummary,
        aiPreparationMode: parsed.aiPreparationMode,
        aiMissingInfo: parsed.aiMissingInfo,
        requireBackupPower: typeof parsed.requireBackupPower === 'boolean' ? parsed.requireBackupPower : true,
        requireRackEnclosure: typeof parsed.requireRackEnclosure === 'boolean' ? parsed.requireRackEnclosure : false,
        lifecycleState: 'active',
        advisoryOnly: true,
      };
      const saved = await saveAdvisoryDraft(effectiveUid, {
        id: newId,
        branchId: copyPayload.targetBranchId || record.branchId,
        draftType: 'solution',
        title: copyTitle,
        payloadJson: JSON.stringify(copyPayload),
      });
      setSavedSolutions((prev) => [saved, ...prev]);
      setSolutionDraftNotice(`Duplicated "${record.title}" into independent draft "${copyTitle}". Original preserved.`);
    } catch (err) {
      setSolutionDraftError(
        err instanceof Error ? `Failed to duplicate solution: ${err.message}` : 'Failed to duplicate solution.',
      );
    }
  }

  async function handleToggleArchiveSolution(record: AdvisoryDraftRecord, targetState: 'active' | 'archived') {
    setSolutionDraftError('');
    setSolutionDraftNotice('');
    if (!effectiveUid) return;
    if (record.id.startsWith('tender_opp_')) {
      setSolutionDraftError('This solution is attached directly to a saved tender. Manage or remove it from Opportunities.');
      return;
    }
    try {
      const parsed = JSON.parse(record.payloadJson) as Partial<SolutionDraft>;
      const now = new Date().toISOString();
      const nextPayload = {
        ...parsed,
        lifecycleState: targetState,
        archivedAt: targetState === 'archived' ? now : undefined,
        updatedAt: now,
      };
      const saved = await saveAdvisoryDraft(effectiveUid, {
        id: record.id,
        branchId: record.branchId,
        draftType: 'solution',
        title: record.title,
        payloadJson: JSON.stringify(nextPayload),
      });
      setSavedSolutions((prev) => prev.map((item) => (item.id === saved.id ? saved : item)));
      if (draft.id === record.id) {
        setDraft((prev) => ({
          ...prev,
          lifecycleState: targetState,
          archivedAt: targetState === 'archived' ? now : undefined,
        }));
      }
      setSolutionDraftNotice(
        targetState === 'archived'
          ? `Archived solution "${record.title}". You can restore it anytime from the Archived tab.`
          : `Restored solution "${record.title}" to active drafts.`,
      );
    } catch (err) {
      setSolutionDraftError(
        err instanceof Error ? `Failed to update archive state: ${err.message}` : 'Failed to update archive state.',
      );
    }
  }

  async function handleDeleteSolutionDraft(record: AdvisoryDraftRecord) {
    setSolutionDraftError('');
    setSolutionDraftNotice('');
    if (!effectiveUid) return;
    if (record.id.startsWith('tender_opp_')) {
      setSolutionDraftError('This solution is attached directly to a saved tender. Manage or remove it from Opportunities.');
      return;
    }
    try {
      const parsed = JSON.parse(record.payloadJson) as Partial<SolutionDraft>;
      if (parsed.lastComplianceSummary?.reviewStatus?.toLowerCase() === 'approved') {
        setSolutionDraftError(
          'Approved technical assessments are protected and cannot be deleted. Archive this solution instead.',
        );
        return;
      }
      await deleteAdvisoryDraft(effectiveUid, record.id);
      setSavedSolutions((prev) => prev.filter((item) => item.id !== record.id));
      setSolutionDraftNotice(`Deleted eligible unapproved draft "${record.title}".`);
    } catch (err) {
      setSolutionDraftError(
        err instanceof Error ? `Failed to delete solution draft: ${err.message}` : 'Failed to delete solution draft.',
      );
    }
  }

  useEffect(() => {
    const docIds = draft.supportingDocIds ?? [];
    if (docIds.length === 0) return;
    const linkedDocs = data.knowledgeDocs.filter((d) => !d.isArchived && docIds.includes(d.id));
    if (linkedDocs.length === 0) return;
    setDraft((prev) => {
      const existingIds = new Set((prev.requirements ?? []).map((r) => r.id));
      const existingSpecs = new Set(
        (prev.requirements ?? []).map((r) => r.specification.trim().toLowerCase()),
      );
      const additions: SolutionRequirementEntry[] = [];
      for (const doc of linkedDocs) {
        for (const r of doc.extractedRequirements ?? []) {
          const specNorm = r.specification.trim().toLowerCase();
          if (existingIds.has(r.id) || (specNorm && existingSpecs.has(specNorm))) continue;
          existingIds.add(r.id);
          if (specNorm) existingSpecs.add(specNorm);
          additions.push({
            id: r.id,
            requirementCode: r.requirementCode,
            title: r.title,
            specification: r.specification,
            category: r.category,
            mandatory: r.mandatory,
            source: 'extracted-document',
            reviewStatus: r.reviewStatus === 'approved' ? 'confirmed' : 'needs-review',
            sourceDocumentId: doc.id,
            sourceDocumentTitle: doc.title,
            sourcePage: r.sourcePage,
          });
        }
      }
      if (additions.length === 0) return prev;
      return {
        ...prev,
        requirements: [...(prev.requirements ?? []), ...additions],
      };
    });
  }, [data.knowledgeDocs, draft.supportingDocIds]);

  async function handlePrepareSolutionWithAi(params: {
    sourceType: 'rfp' | 'tender' | 'text-request';
    requestText: string;
    title?: string;
    organization?: string;
    reference?: string;
    deadline?: string;
    opportunityId?: string;
    sourceDocumentIds?: string[];
    stayOnCurrentStage?: boolean;
    requirements?: Array<{ code: string; title: string; specification: string; mandatory: boolean }>;
  }) {
    const cleanText = params.requestText.trim();
    const hasDocs = Boolean(params.sourceDocumentIds?.length);
    const hasReqs = Boolean(params.requirements?.length);
    if (!cleanText && !hasDocs && !hasReqs) {
      setSolutionDraftError(
        'Please attach or select your uploaded RFP/RFQ document first (or describe exact items and quantities).',
      );
      return;
    }
    const looksLikeUnattachedDocRef =
      !hasDocs &&
      !hasReqs &&
      /\b(?:my|the|this|uploaded|attached)\s+(?:rfp|rfq|doc|document|file|pdf|tender)\b/i.test(cleanText) &&
      cleanText.length < 160;
    if (looksLikeUnattachedDocRef) {
      setSolutionDraftError(
        'No RFP/RFQ document is attached to this solution yet. Select your uploaded document below (or click "Open in Sales Assistant" to attach it and prepare together) so AI uses real requirements instead of guessing.',
      );
      return;
    }
    setAiPreparing(true);
    setSolutionDraftError('');
    setSolutionDraftNotice(
      params.sourceType === 'rfp'
        ? 'AI is preparing a draft solution from your uploaded RFP requirements…'
        : params.sourceType === 'tender'
          ? 'AI is preparing and documenting a tender solution (no quotation)…'
          : 'AI is preparing a recommended solution from your request…',
    );
    try {
      const res = await apiRequestJson<{
        solution: {
          id: string;
          sourceType: 'rfp' | 'tender' | 'text-request';
          title: string;
          summary: string;
          allowQuotation: boolean;
          analysisMode: 'gemini-live' | 'deterministic-fallback';
          preparedAt: string;
          requirements: Array<{ code: string; title: string; specification: string; mandatory: boolean }>;
          recommendedItems: Array<{
            productId: string;
            sku: string;
            productName: string;
            category: string;
            quantity: number;
            groupName: string;
            reason: string;
            stockStatus?: string;
            isOptional?: boolean;
            addressedRequirementCode?: string;
          }>;
          compatibilityNotes: string[];
          missingInfo: string[];
          disclaimer: string;
        };
      }>('/api/solutions/prepare-with-ai', {
        method: 'POST',
        body: JSON.stringify({
          sourceType: params.sourceType,
          requestText: cleanText,
          title: params.title,
          organization: params.organization,
          reference: params.reference,
          deadline: params.deadline,
          opportunityId: params.opportunityId,
          sourceDocumentIds: params.sourceDocumentIds,
          requirements: params.requirements,
          branchId: draft.targetBranchId || (branchFilter && branchFilter !== 'ALL' ? branchFilter : undefined),
        }),
      });

      const sol = res.solution;
      const now = new Date().toISOString();
      setDraft((prev) => ({
        ...prev,
        title: sol.title || prev.title,
        workflowSourceType: sol.sourceType,
        allowQuotation: sol.allowQuotation,
        approvalStatus: 'needs-review',
        approvedAt: undefined,
        approvedByName: undefined,
        aiPreparationSummary: sol.summary,
        aiPreparationMode: sol.analysisMode,
        aiMissingInfo: sol.missingInfo,
        requirementsNotes: params.sourceType === 'text-request' ? cleanText : prev.requirementsNotes || cleanText,
        requirements:
          (prev.requirements ?? []).length > 0
            ? prev.requirements
            : sol.requirements.length > 0
              ? sol.requirements.map((r, idx) => ({
                  id: `req_ai_${idx + 1}_${Date.now().toString(36)}`,
                  requirementCode: r.code,
                  title: r.title,
                  specification: r.specification,
                  category: 'general',
                  mandatory: r.mandatory,
                  source: params.sourceType === 'rfp' ? 'extracted-document' : 'ai-suggestion',
                  reviewStatus: 'needs-review',
                }))
              : prev.requirements,
        items: sol.recommendedItems.map((it) => ({
          productId: it.productId,
          quantity: Math.max(1, it.quantity),
          groupName: it.groupName || prev.groups[0] || DEFAULT_GROUPS[0],
          origin: 'ai-suggestion',
          isOptional: it.isOptional,
          recommendationReason: it.reason,
          addressedRequirementCode: it.addressedRequirementCode,
        })),
        updatedAt: now,
      }));
      if (!params.stayOnCurrentStage) {
        // 'review' does not exist in TENDER_WORKFLOW_TABS (it falls through to submission-review);
        // route RFP/Tender AI solutions to 'requirements' (Checklist) so users review extracted items first.
        setSolutionStage(
          sol.sourceType === 'rfp' || sol.sourceType === 'tender' ? 'requirements' : 'review',
        );
      }
      setSolutionDraftNotice(
        params.stayOnCurrentStage
          ? `AI prepared ${sol.recommendedItems.length} product recommendation(s) in the background (${
              sol.analysisMode === 'gemini-live' ? 'Gemini AI' : 'catalog-grounded matching'
            }). Finish reviewing the Checklist, then open Products, Compliance, or Review when ready.`
          : `AI prepared ${sol.recommendedItems.length} product recommendation(s) via ${
              sol.analysisMode === 'gemini-live' ? 'Gemini AI' : 'catalog-grounded matching'
            }. Review, edit items or quantities, then ${
              sol.allowQuotation
                ? 'approve and continue to quotation.'
                : sol.sourceType === 'rfp'
                  ? 'review the Checklist & compliance for bid document preparation (no quotation).'
                  : 'attach to the tender for bid document preparation (no quotation).'
            }`,
      );
    } catch (err) {
      setSolutionDraftError(err instanceof Error ? err.message : 'Unable to prepare solution with AI.');
    } finally {
      setAiPreparing(false);
    }
  }

  async function handleSaveBackToTender(overrideApproval?: 'approved' | 'needs-review') {
    if (!draft.linkedOpportunityId) return;
    setSavingToTender(true);
    setSolutionDraftError('');
    try {
      const oppRes = await apiRequestJson<{ opportunity: { id: string; aiAssessment?: Record<string, unknown> } }>(
        `/api/opportunities/saved/${encodeURIComponent(draft.linkedOpportunityId)}`,
        { method: 'GET' },
      ).catch(() => null);
      const now = new Date().toISOString();
      const approvalStatus = overrideApproval ?? draft.approvalStatus ?? 'needs-review';
      const attachedSolution = {
        id: draft.id,
        title: draft.title || 'Tender Solution',
        summary: draft.aiPreparationSummary || solutionValidation.summary,
        sourceType: 'tender' as const,
        approvalStatus,
        analysisMode: draft.aiPreparationMode ?? 'deterministic-fallback',
        preparedAt: draft.createdAt || now,
        updatedAt: now,
        preparedByName: currentUserLabel,
        approvedAt: approvalStatus === 'approved' ? draft.approvedAt || now : undefined,
        approvedByName: approvalStatus === 'approved' ? draft.approvedByName || currentUserLabel : undefined,
        requirements: (draft.requirements ?? []).map((r) => ({
          code: r.requirementCode,
          title: r.title,
          specification: r.specification,
          mandatory: r.mandatory,
        })),
        recommendedItems: draft.items
          .map((it) => {
            const p = productById.get(it.productId);
            if (!p) return null;
            return {
              productId: p.id,
              sku: p.sku,
              productName: p.name,
              category: p.category,
              quantity: it.quantity,
              groupName: it.groupName || 'Main Equipment',
              reason: it.recommendationReason || 'Selected in Solution Builder',
              stockStatus: getProductStockSummary(p, data.inventory, draft.targetBranchId || branchFilter).stockStatus,
              isOptional: it.isOptional,
            };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x)),
        compatibilityNotes: [
          `Deterministic check: ${solutionValidation.overallStatus}`,
          ...solutionValidation.missingComponents.slice(0, 4).map((m) => `Consider adding ${m.name}: ${m.reason}`),
        ],
        missingInfo: draft.aiMissingInfo ?? [],
        noQuotation: true as const,
      };
      const baseAssessment = oppRes?.opportunity?.aiAssessment ?? {
        summary: attachedSolution.summary,
        extractedRequirements: attachedSolution.requirements.map((r) => `${r.code}: ${r.specification}`),
        requestedProductsAndServices: attachedSolution.recommendedItems.map((i) => `${i.productName} (${i.sku})`),
        productMatches: [],
        complementarySolutions: [],
        eligibilityRequirements: [],
        requiredDocuments: [],
        statedDeadline: null,
        technicalFitSummary: solutionValidation.summary,
        missingProductInfo: attachedSolution.missingInfo,
        advisoryRelevance: 'Moderate Relevance',
        advisoryExplanation: attachedSolution.summary,
        evidenceSnippets: [],
        analysisMode: attachedSolution.analysisMode,
        analyzedAt: now,
        disclaimer: 'Tender solution draft — documented only. No quotation is generated.',
      };
      await apiRequestJson(`/api/opportunities/saved/${encodeURIComponent(draft.linkedOpportunityId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          aiAssessment: {
            ...baseAssessment,
            attachedSolution,
          },
        }),
      });
      setSolutionDraftNotice('Saved solution back to the tender record in Opportunities (no quotation created).');
    } catch (err) {
      setSolutionDraftError(err instanceof Error ? err.message : 'Could not save solution back to tender.');
    } finally {
      setSavingToTender(false);
    }
  }

  async function handleApproveSolution() {
    const now = new Date().toISOString();
    setDraft((prev) => ({
      ...prev,
      approvalStatus: 'approved',
      approvedAt: now,
      approvedByName: currentUserLabel,
      updatedAt: now,
    }));
    if (draft.workflowSourceType === 'tender' && draft.linkedOpportunityId) {
      await handleSaveBackToTender('approved');
    } else {
      setSolutionDraftNotice(
        draft.allowQuotation === false
          ? 'Solution approved (documented only — no quotation created).'
          : 'Solution approved! You can now continue to prepare a quotation draft.',
      );
    }
  }

  function handleHandoffToQuotation() {
    if (!onSendSolutionToQuotation || draft.items.length === 0) return;
    if (
      draft.workflowSourceType === 'tender' ||
      draft.workflowSourceType === 'rfp' ||
      draft.allowQuotation === false
    ) {
      setSolutionDraftError(
        'RFP and tender solutions follow the bid document & checklist workflow and do not generate a quotation draft.',
      );
      return;
    }
    const mappedItems = draft.items
      .map((entry) => {
        const product = productById.get(entry.productId);
        return product
          ? { productId: product.id, sku: product.sku, quantity: Math.max(1, Math.min(500, entry.quantity)) }
          : null;
      })
      .filter((item): item is { productId: string; sku: string; quantity: number } => Boolean(item));
    if (mappedItems.length === 0) {
      setSolutionDraftError('No valid catalog SKUs found to hand off to Quotation Draft.');
      return;
    }
    const complianceNote = latestCompliance
      ? ` · Compliance Matrix: ${latestCompliance.overallStatus} (Review: ${latestCompliance.reviewStatus})`
      : '';
    onSendSolutionToQuotation({
      sourceSolutionId: draft.id,
      solutionTitle: draft.title,
      customerId: linkedCustomerId || undefined,
      intakeId: linkedIntakeId || undefined,
      customerName: draft.customerName || undefined,
      targetBranchId:
        draft.targetBranchId ||
        (branchFilter && branchFilter !== 'ALL' && branchFilter !== 'all' ? branchFilter : undefined),
      compatibilityStatus: solutionValidation.overallStatus,
      compatibilitySummary: `${solutionValidation.summary}${complianceNote}`,
      requirementsNotes: draft.requirementsNotes || undefined,
      items: mappedItems,
    });
  }

  return (
    <div className="space-y-6">
      {/* Header + Sub-Navigation */}
      {!hideHeader && (
        <PageHeader
          icon={<PackageSearch />}
          title={activeTab === 'catalog' ? 'Products & References' : 'Solution Builder'}
          subtitle={
            activeTab === 'catalog'
              ? 'Search the authorized catalog, inspect specifications, compare products, and open linked documentation.'
              : 'Build a grouped technical proposal, validate deterministic compatibility, and export an advisory summary.'
          }
          badge={
            <StatusBadge tone={catalogProvenance.isSynthetic ? 'warning' : 'info'}>
              {catalogProvenance.isSynthetic ? TERMS.demoDataNotice : 'Odoo 18 catalog'}
            </StatusBadge>
          }
          actions={
            <ViewTabs
              label="Product workspaces"
              activeId={activeTab}
              onChange={setActiveTab}
              items={[
                { id: 'catalog', label: <> <Package className="h-4 w-4" /> Catalog ({data.products.length})</> },
                { id: 'solutions', label: <> <Layers className="h-4 w-4" /> Solution ({draft.items.reduce((sum, item) => sum + item.quantity, 0)})</> },
              ]}
            />
          }
        />
      )}

      {activeTab === 'catalog' ? (
        <div className="space-y-4">
          {detailOpen && selectedNormalized && (() => {
            const prevProductId = productHistoryStack[productHistoryStack.length - 1];
            const prevProduct = prevProductId
              ? data.products.find((p) => p.id === prevProductId)
              : undefined;
            const currentCollected = isProductCollected(selectedNormalized.product.id);
            return (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="product-details-modal-title"
              className="amu-overlay fixed inset-0 z-50 flex items-center justify-center p-4"
              onClick={closeProductModal}
            >
              <div
                className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Sticky Modal Header */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line bg-wash px-6 py-4">
                  <div className="min-w-0 space-y-1.5">
                    {prevProduct && (
                      <button
                        type="button"
                        onClick={goBackToPreviousProduct}
                        className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                        Back to {prevProduct.name}
                      </button>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-mist px-2 py-0.5 font-mono text-xs font-semibold text-ink">
                        {selectedNormalized.product.sku}
                      </span>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${getLifecycleBadgeClass(
                          selectedNormalized.lifecycleStatus,
                        )}`}
                      >
                        {selectedNormalized.lifecycleStatus}
                      </span>
                      <StatusBadge tone="neutral">{selectedNormalized.productType}</StatusBadge>
                    </div>
                    <h2 id="product-details-modal-title" className="text-lg font-semibold text-ink">
                      {selectedNormalized.product.name}
                    </h2>
                    <p className="text-xs text-muted">
                      {selectedNormalized.product.brand}
                      {selectedNormalized.product.manufacturer &&
                      selectedNormalized.product.manufacturer !== selectedNormalized.product.brand
                        ? ` (${selectedNormalized.product.manufacturer})`
                        : ''}
                      {' · '}
                      {selectedNormalized.product.category}
                      {(selectedNormalized.product.variant || selectedNormalized.product.model) &&
                        ` · ${selectedNormalized.product.variant || selectedNormalized.product.model}`}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleExplainProductWithAi(selectedNormalized.product)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-copy hover:bg-mist"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-brand" />
                      {ACTIONS.explainProductSpecs}
                    </button>
                    <button
                      type="button"
                      onClick={closeProductModal}
                      aria-label="Close product details"
                      className="rounded-lg p-1.5 text-muted hover:bg-mist hover:text-ink"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Scrollable Body */}
                <div className="flex-1 space-y-4 overflow-y-auto bg-wash p-6">

                {/* 4 Detail Tabs */}
                <ViewTabs
                  label="Product detail tabs"
                  activeId={detailTab}
                  onChange={setDetailTab}
                  items={[
                    { id: 'overview', label: 'Overview' },
                    { id: 'specs', label: 'Specifications' },
                    { id: 'documents', label: 'Documents', badge: selectedSupportingDocs.length },
                    {
                      id: 'related',
                      label: 'Related Products',
                      badge: relatedProducts.length + alternativeProducts.length,
                    },
                  ]}
                />

                {/* Tab 1: Overview */}
                {detailTab === 'overview' && (
                  <div className="space-y-4 pt-1">
                    <div className="rounded-lg border border-line bg-wash p-4">
                      <h3 className="text-xs font-bold text-ink mb-1">Summary</h3>
                      <p className="text-xs leading-relaxed text-copy">
                        {selectedNormalized.product.specsSummary || 'No product description available.'}
                      </p>
                    </div>

                    <div className="grid gap-3 md:grid-cols-2">
                      <div className="rounded-lg border border-edge bg-wash p-4 space-y-2 text-xs">
                        <div className="font-bold text-ink">Price &amp; Availability</div>
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-slate-600">
                            {selectedNormalized.provenance.isSynthetic
                              ? 'Demo Reference Price'
                              : 'Reference Price'}
                          </span>
                          <span className="text-base font-bold text-ink">
                            {selectedNormalized.product.sellingPrice > 0
                              ? `ETB ${selectedNormalized.product.sellingPrice.toLocaleString()}`
                              : 'Not available'}
                          </span>
                        </div>
                        {selectedNormalized.provenance.isSynthetic && selectedNormalized.product.sellingPrice > 0 && (
                          <p className="text-[11px] text-warning">
                            Demo sample price — not a live Odoo quote or binding offer.
                          </p>
                        )}
                        {perms.viewCostsAndMargins &&
                          selectedNormalized.product.costPrice !== undefined && (
                            <div className="flex items-center justify-between gap-2 border-t border-line pt-2 text-[11px] font-semibold text-success-dark">
                              <span>Cost (authorized)</span>
                              <span>
                                ETB {selectedNormalized.product.costPrice.toLocaleString()} · Margin{' '}
                                {selectedNormalized.product.grossMarginPct ?? 0}%
                              </span>
                            </div>
                          )}

                        <div className="border-t border-line pt-2 space-y-1.5">
                          <div className="font-semibold text-copy">Stock Breakdown</div>
                          {selectedStock && selectedStock.stockStatus !== 'No Inventory Record' ? (
                            <div className="grid grid-cols-3 gap-2 text-center">
                              <div className="rounded-md border border-line bg-surface p-2">
                                <div className="text-[10px] text-slate-500">Available</div>
                                <div className={`text-sm font-bold tabular-nums ${selectedStock.netAvailableQty > 0 ? 'text-success-dark' : 'text-slate-600'}`}>
                                  {selectedStock.netAvailableQty}
                                </div>
                              </div>
                              <div className="rounded-md border border-line bg-surface p-2">
                                <div className="text-[10px] text-slate-500">Committed</div>
                                <div className="text-sm font-bold tabular-nums text-ink">
                                  {selectedStock.committedQty}
                                </div>
                              </div>
                              <div className="rounded-md border border-line bg-surface p-2">
                                <div className="text-[10px] text-slate-500">On-Order</div>
                                <div className="text-sm font-bold tabular-nums text-brand-dark">
                                  {selectedStock.onOrderQty}
                                </div>
                              </div>
                            </div>
                          ) : (
                            <p className="text-[11px] text-slate-500">
                              No stock record available for the selected branch.
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="rounded-lg border border-edge bg-wash p-4 space-y-2 text-xs">
                        <div className="font-bold text-ink">Data Source</div>
                        <dl className="space-y-1.5">
                          <div className="flex justify-between gap-3">
                            <dt className="text-slate-500">Source</dt>
                            <dd className="font-semibold text-ink">
                              {selectedNormalized.product.localBranchId ? 'Department catalogue' : selectedNormalized.provenance.isSynthetic
                                ? 'Demo Catalogue (Sample Data)'
                                : 'Live Odoo Catalogue'}
                            </dd>
                          </div>
                          <div className="flex justify-between gap-3">
                            <dt className="text-slate-500">Status</dt>
                            <dd className="font-medium text-ink">
                              {selectedNormalized.product.localBranchId ? 'Local record' : selectedNormalized.provenance.authoritativeForBusinessOps
                                ? 'Authoritative business record'
                                : 'Sample reference only'}
                            </dd>
                          </div>
                          <div className="flex justify-between gap-3">
                            <dt className="text-slate-500">Product Code</dt>
                            <dd className="font-mono font-semibold text-ink">
                              {selectedNormalized.product.sku}
                            </dd>
                          </div>
                          <div className="flex justify-between gap-3">
                            <dt className="text-slate-500">Category</dt>
                            <dd className="font-medium text-ink">
                              {selectedNormalized.product.category}
                            </dd>
                          </div>
                          <div className="flex justify-between gap-3">
                            <dt className="text-slate-500">Supplier</dt>
                            <dd className="font-medium text-ink">
                              {selectedNormalized.product.supplierName || 'Not available'}
                            </dd>
                          </div>
                        </dl>
                      </div>
                    </div>
                  </div>
                )}

                {/* Tab 2: Specifications */}
                {detailTab === 'specs' && (
                  <div className="space-y-3 pt-1">
                    {!selectedNormalized.hasStructuredSpecs && (
                      <div className="rounded-lg border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-xs text-warning">
                        Some structured specifications are missing for this product. Please check linked datasheets or verify with a technical reviewer.
                      </div>
                    )}
                    {(() => {
                      const sp = selectedNormalized.product.specifications;
                      const groups: Array<{ title: string; rows: Array<[string, string | undefined]> }> = [
                        {
                          title: 'General Information',
                          rows: [
                            ['Form Factor', sp?.formFactor || undefined],
                            ['Rack Size', sp?.rackUnits !== undefined ? `${sp.rackUnits}U` : undefined],
                            ['Product Type', selectedNormalized.productType || undefined],
                            ['Model / Variant', selectedNormalized.product.variant || selectedNormalized.product.model || undefined],
                            ['Supplier', selectedNormalized.product.supplierName || undefined],
                          ],
                        },
                        {
                          title: 'Performance & Capacity',
                          rows: [
                            [
                              'Capacity & Workload',
                              sp?.capacity ||
                                (selectedNormalized.product.monthlyDutyCycle
                                  ? `${selectedNormalized.product.monthlyDutyCycle.toLocaleString()} pages/mo`
                                  : undefined) ||
                                (selectedNormalized.product.yieldPages
                                  ? `${selectedNormalized.product.yieldPages.toLocaleString()} pages yield`
                                  : undefined),
                            ],
                          ],
                        },
                        {
                          title: 'Connectivity & Interfaces',
                          rows: [
                            ['Interfaces', sp?.interfaces?.length ? sp.interfaces.join(', ') : undefined],
                            ['Connectivity', sp?.connectivity?.length ? sp.connectivity.join(', ') : undefined],
                            [
                              'Ports',
                              sp?.ports && Object.keys(sp.ports).length > 0
                                ? Object.entries(sp.ports)
                                    .map(([k, v]) => `${v}× ${k}`)
                                    .join(' · ')
                                : undefined,
                            ],
                          ],
                        },
                        {
                          title: 'Power Requirements',
                          rows: [
                            [
                              'Power',
                              sp?.powerOutputWatts !== undefined
                                ? `${sp.powerOutputWatts}W output (${sp.voltage ?? 'voltage not specified'})`
                                : sp?.powerRequirementWatts !== undefined
                                  ? `${sp.powerRequirementWatts}W requirement`
                                  : undefined,
                            ],
                          ],
                        },
                        {
                          title: 'Standards & Compatibility',
                          rows: [
                            [
                              'Supported Standards',
                              sp?.supportedStandards?.length ? sp.supportedStandards.join(', ') : undefined,
                            ],
                            [
                              'Software Dependencies',
                              sp?.softwareDependencies?.length ? sp.softwareDependencies.join(', ') : undefined,
                            ],
                          ],
                        },
                        {
                          title: 'Warranty',
                          rows: [
                            [
                              'Manufacturer Warranty',
                              (selectedNormalized.product.manufacturerWarrantyMonths ?? selectedNormalized.product.warrantyMonths) > 0
                                ? `${selectedNormalized.product.manufacturerWarrantyMonths ?? selectedNormalized.product.warrantyMonths} months`
                                : undefined,
                            ],
                            [
                              'Company Warranty (optional)',
                              (selectedNormalized.product.companyWarrantyMonths ?? 0) > 0
                                ? `${selectedNormalized.product.companyWarrantyMonths} months`
                                : 'Not included',
                            ],
                          ],
                        },
                      ];
                      return (
                        <div className="grid gap-3 md:grid-cols-2">
                          {groups.map((group) => {
                            const hasAnyValue = group.rows.some(([, val]) => Boolean(val));
                            return (
                              <div
                                key={group.title}
                                className="overflow-hidden rounded-lg border border-edge bg-surface"
                              >
                                <div className="border-b border-line bg-mist px-3.5 py-2 text-xs font-bold text-ink">
                                  {group.title}
                                </div>
                                {hasAnyValue ? (
                                  <dl className="divide-y divide-line text-xs">
                                    {group.rows.map(([label, val]) => (
                                      <div key={label} className="flex justify-between gap-4 px-3.5 py-2">
                                        <dt className="shrink-0 text-slate-500">{label}</dt>
                                        <dd
                                          className={`text-right font-medium ${
                                            val ? 'text-ink' : 'italic text-slate-400'
                                          }`}
                                        >
                                          {val ?? 'Not available'}
                                        </dd>
                                      </div>
                                    ))}
                                  </dl>
                                ) : (
                                  <p className="px-3.5 py-2.5 text-xs italic text-slate-400">
                                    Not available for this product.
                                  </p>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* Tab 3: Documents */}
                {detailTab === 'documents' && (
                  <div className="space-y-4 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-muted">
                        {selectedSupportingDocs.length === 0
                          ? 'No documents linked to this product yet.'
                          : `${selectedSupportingDocs.length} ${selectedSupportingDocs.length === 1 ? 'document' : 'documents'} available for this product.`}
                      </span>
                      {onManageDocumentsForProduct && (
                        <button
                          type="button"
                          onClick={() => {
                            closeProductModal();
                            onManageDocumentsForProduct(selectedNormalized.product);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          {ACTIONS.uploadOrLinkDocument}
                        </button>
                      )}
                    </div>

                    {selectedSupportingDocs.length === 0 ? (
                      <EmptyState
                        title="No documents linked yet"
                        description="Upload a datasheet, manual, or warranty document to link it to this product."
                      />
                    ) : (
                      <div className="space-y-4">
                        {[
                          {
                            sectionTitle: 'Linked to this product',
                            sectionNote: '',
                            entries: selectedSupportingDocs.filter((e) => e.matchScope === 'verified-product'),
                          },
                          {
                            sectionTitle: 'Related references',
                            sectionNote: '',
                            entries: selectedSupportingDocs.filter((e) => e.matchScope !== 'verified-product'),
                          },
                        ].map((sec) => {
                          if (sec.entries.length === 0) return null;
                          return (
                            <div key={sec.sectionTitle} className="space-y-2.5">
                              <div className="border-b border-line pb-1.5">
                                <div className="text-xs font-semibold text-ink">
                                  {sec.sectionTitle} ({sec.entries.length})
                                </div>
                              </div>
                              {[
                                { label: 'Datasheets', cats: ['Product Datasheet'] },
                                { label: 'Brochures & Catalogues', cats: ['Product Catalogue'] },
                                { label: 'Manuals & Guides', cats: ['Product Manual', 'Installation Guide'] },
                                { label: 'Troubleshooting', cats: ['Troubleshooting Guide'] },
                                { label: 'Warranties', cats: ['Warranty Policy'] },
                                {
                                  label: 'Certificates & References',
                                  cats: ['Technical Certificate', 'Technical Standard', 'General Reference', 'Other'],
                                },
                              ].map((group) => {
                                const groupDocs = sec.entries.filter((entry) =>
                                  group.cats.includes(entry.doc.category),
                                );
                                if (groupDocs.length === 0) return null;
                                return (
                                  <div key={group.label} className="space-y-1.5">
                                    <div className="text-[11px] font-medium text-muted">
                                      {group.label}
                                    </div>
                                    {groupDocs.map(({ doc, matchScope, needsReviewNotice }) => (
                                      <div
                                        key={doc.id}
                                        className="space-y-2 rounded-lg border border-line bg-wash p-3 text-xs"
                                      >
                                        <div className="flex flex-wrap items-start justify-between gap-2">
                                          <div className="min-w-0">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                              <span className="font-semibold text-ink">{doc.title}</span>
                                              <StatusBadge tone={matchScope === 'verified-product' ? 'success' : 'warning'}>
                                                {matchScope === 'verified-product'
                                                  ? 'Verified'
                                                  : matchScope === 'category-reference'
                                                    ? 'Category ref'
                                                    : matchScope === 'supplier-reference'
                                                      ? 'Supplier ref'
                                                      : 'General ref'}
                                              </StatusBadge>
                                            </div>
                                            <div className="mt-0.5 text-[11px] text-muted">
                                              {doc.category}
                                              {doc.version && doc.version !== 'odoo-sync' ? ` · Version ${doc.version}` : ''}
                                              {doc.pageCount ? ` · ${doc.pageCount} pages` : ''}
                                            </div>
                                          </div>
                                          {onOpenDocument && (
                                            <button
                                              type="button"
                                              onClick={() => onOpenDocument(doc)}
                                              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink hover:bg-mist"
                                            >
                                              <BookOpen className="h-3.5 w-3.5" />
                                              {ACTIONS.openDocument}
                                            </button>
                                          )}
                                        </div>
                                        {needsReviewNotice && (
                                          <div className="text-[11px] text-warning">{needsReviewNotice}</div>
                                        )}
                                        {doc.extractedSpecs && doc.extractedSpecs.length > 0 && (
                                          <div className="grid gap-1 border-t border-line pt-2 sm:grid-cols-2">
                                            {doc.extractedSpecs.slice(0, 6).map((spec, sIdx) => (
                                              <div
                                                key={sIdx}
                                                className="flex items-baseline justify-between gap-2 rounded bg-surface px-2 py-1 text-[11px] text-copy"
                                              >
                                                <span className="min-w-0 truncate">
                                                  <span className="font-semibold">{spec.key}:</span> {spec.value}
                                                </span>
                                                <button
                                                  type="button"
                                                  onClick={() => onOpenDocument?.(doc, spec.pageNumber)}
                                                  className="shrink-0 font-semibold tabular-nums text-brand hover:underline"
                                                >
                                                  p.{spec.pageNumber}
                                                </button>
                                              </div>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Tab 4: Related Products */}
                {detailTab === 'related' && (() => {
                  const reqAccessorySkus = new Set(
                    selectedNormalized.product.specifications?.requiredAccessories ?? [],
                  );
                  const requiredAccessories = relatedProducts.filter((r) => reqAccessorySkus.has(r.sku));
                  const consumables = relatedProducts.filter(
                    (r) =>
                      !reqAccessorySkus.has(r.sku) &&
                      normalizeCatalogProduct(r).productType === 'Consumable',
                  );
                  const compatibleItems = relatedProducts.filter(
                    (r) =>
                      !reqAccessorySkus.has(r.sku) &&
                      normalizeCatalogProduct(r).productType !== 'Consumable',
                  );
                  const groups: Array<{
                    title: string;
                    items: FilteredProduct[];
                    reasonFor: (item: FilteredProduct) => string;
                    note?: string;
                    emptyText: string;
                  }> = [
                    {
                      title: 'Compatible Products',
                      items: compatibleItems,
                      reasonFor: () => 'Listed as compatible in catalogue links',
                      emptyText: 'No confirmed compatible products recorded yet. Compatibility should be verified manually.',
                    },
                    {
                      title: 'Required Accessories',
                      items: requiredAccessories,
                      reasonFor: () => 'Marked as a required accessory for this product',
                      emptyText: 'No required accessories listed.',
                    },
                    {
                      title: 'Consumables',
                      items: consumables,
                      reasonFor: () => 'Compatible consumable supply',
                      emptyText: 'No consumables linked to this product.',
                    },
                    {
                      title: 'Alternatives',
                      items: alternativeProducts,
                      reasonFor: (alt) => `Same category (${alt.category}) — verify exact specs before substituting`,
                      note: 'Alternatives are grouped by category and lifecycle. Confirm compatibility before quoting as a replacement.',
                      emptyText: 'No alternatives found in the current catalogue.',
                    },
                  ];
                  return (
                    <div className="space-y-4 pt-1">
                      {groups.map((group) => (
                        <div key={group.title} className="space-y-2">
                          <div>
                            <h3 className="text-xs font-semibold text-ink">
                              {group.title} ({group.items.length})
                            </h3>
                            {group.note && (
                              <p className="text-[11px] text-muted">{group.note}</p>
                            )}
                          </div>
                          {group.items.length === 0 ? (
                            <p className="rounded-lg border border-dashed border-edge bg-surface px-3 py-2.5 text-xs italic text-muted">
                              {group.emptyText}
                            </p>
                          ) : (
                            <div className="grid gap-2 md:grid-cols-2">
                              {group.items.map((rel) => {
                                const isCompared = compareIds.includes(rel.id);
                                const relCollected = isProductCollected(rel.id);
                                return (
                                  <div
                                    key={rel.id}
                                    className="flex flex-col justify-between gap-2 rounded-lg border border-line bg-surface p-3 text-xs"
                                  >
                                    <div>
                                      <div className="font-mono text-[11px] font-medium text-muted">
                                        {rel.sku}
                                      </div>
                                      <div className="font-semibold text-ink">{rel.name}</div>
                                      <div className="mt-0.5 text-[11px] text-muted">
                                        {group.reasonFor(rel)}
                                      </div>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5 border-t border-mist pt-2">
                                      <button
                                        type="button"
                                        onClick={() => openRelatedProduct(rel.id)}
                                        className="rounded-md border border-edge bg-surface px-2.5 py-1 text-[11px] font-medium text-copy hover:bg-mist"
                                      >
                                        {ACTIONS.viewProduct}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => toggleCollectProduct(rel)}
                                        className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                                          relCollected
                                            ? 'border border-brand bg-brand-soft text-brand'
                                            : 'bg-brand text-white hover:bg-brand-dark'
                                        }`}
                                      >
                                        {relCollected ? 'Collected ✓' : '+ Collect'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => toggleCompare(rel.id)}
                                        className={`rounded-md border px-2.5 py-1 text-[11px] font-medium ${
                                          isCompared
                                            ? 'border-brand bg-brand-soft text-brand'
                                            : 'border-edge bg-surface text-copy hover:bg-mist'
                                        }`}
                                      >
                                        {isCompared ? 'Compared ✓' : 'Compare'}
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  );
                })()}
                </div>
                {/* Sticky Modal Footer */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-mist bg-surface px-6 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleCompare(selectedNormalized.product.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                        compareIds.includes(selectedNormalized.product.id)
                          ? 'border-brand bg-brand-soft text-brand'
                          : 'border-edge bg-surface text-copy hover:bg-mist'
                      }`}
                    >
                      <ArrowLeftRight className="h-3.5 w-3.5" />
                      {compareIds.includes(selectedNormalized.product.id)
                        ? 'In Comparison ✓'
                        : ACTIONS.compareProduct}
                    </button>
                    {comparedProducts.length >= 2 && (
                      <button
                        type="button"
                        onClick={openComparisonTray}
                        className="inline-flex items-center gap-1 rounded-lg bg-ink px-3 py-1.5 text-xs font-medium text-white hover:bg-ink"
                      >
                        View Comparison ({comparedProducts.length})
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={closeProductModal}
                      className="rounded-lg border border-edge bg-surface px-3.5 py-1.5 text-xs font-medium text-copy hover:bg-mist"
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleCollectProduct(selectedNormalized.product)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                        currentCollected
                          ? 'border border-brand bg-brand-soft text-brand'
                          : 'bg-brand text-white hover:bg-brand-dark'
                      }`}
                    >
                      {currentCollected ? (
                        <>Collected ✓</>
                      ) : (
                        <>
                          <Plus className="h-3.5 w-3.5" />
                          Collect
                        </>
                      )}
                    </button>
                    {collectedSolutionItems.length > 0 && (
                      <button
                        type="button"
                        onClick={launchCollectedSolution}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-ink"
                      >
                        Build Solution ({collectedSolutionItems.length})
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
            );
          })()}

          {/* Simplified Main Product Catalogue View */}
          <>
              {/* Search Bar + Collapsible Filters */}
              {(() => {
                const activeChips: Array<{ key: string; label: string; clear: () => void }> = [];
                if (categoryFilter !== 'ALL') {
                  activeChips.push({
                    key: 'category',
                    label: `Category: ${categoryFilter}`,
                    clear: () => setCategoryFilter('ALL'),
                  });
                }
                if (brandFilter !== 'ALL') {
                  activeChips.push({
                    key: 'brand',
                    label: `Brand: ${brandFilter}`,
                    clear: () => setBrandFilter('ALL'),
                  });
                }
                if (lifecycleFilter !== 'ALL') {
                  activeChips.push({
                    key: 'status',
                    label: `Product Status: ${lifecycleFilter}`,
                    clear: () => setLifecycleFilter('ALL'),
                  });
                }
                if (productTypeFilter !== 'ALL') {
                  activeChips.push({
                    key: 'type',
                    label: `Product Type: ${productTypeFilter}`,
                    clear: () => setProductTypeFilter('ALL'),
                  });
                }
                if (inStockOnly) {
                  activeChips.push({
                    key: 'stock',
                    label: 'In stock only',
                    clear: () => setInStockOnly(false),
                  });
                }
                const clearAllFilters = () => {
                  setQuery('');
                  setCategoryFilter('ALL');
                  setBrandFilter('ALL');
                  setLifecycleFilter('ALL');
                  setProductTypeFilter('ALL');
                  setInStockOnly(false);
                };

                return (
                  <div className="rounded-xl border border-edge bg-surface p-3.5 space-y-3 shadow-xs">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <SearchField
                        label="Search products"
                        value={query}
                        onChange={setQuery}
                        placeholder="Search by product name, product code or brand..."
                        className="flex-1"
                      />
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setShowFilters((v) => !v)}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                            showFilters || activeChips.length > 0
                              ? 'border-brand-dark bg-wash text-brand-dark'
                              : 'border-edge bg-wash text-copy hover:bg-mist'
                          }`}
                        >
                          <Filter className="h-3.5 w-3.5" />
                          Filters{activeChips.length > 0 ? ` (${activeChips.length})` : ''}
                        </button>
                      </div>
                    </div>

                    {showFilters && (
                      <div className="grid grid-cols-1 gap-3 border-t border-line pt-3 sm:grid-cols-2 lg:grid-cols-5">
                        <label className="space-y-1 text-[11px] font-semibold text-copy">
                          Category
                          <FilterSelect
                            label="Category"
                            value={categoryFilter}
                            onChange={(value) => setCategoryFilter(value as ProductCategory | 'ALL')}
                            options={[
                              { value: 'ALL', label: 'All Categories' },
                              ...PRODUCT_CATEGORIES.map((category) => ({ value: category, label: category })),
                            ]}
                          />
                        </label>
                        <label className="space-y-1 text-[11px] font-semibold text-copy">
                          Brand
                          <FilterSelect
                            label="Brand"
                            value={brandFilter}
                            onChange={setBrandFilter}
                            options={[
                              { value: 'ALL', label: 'All Brands' },
                              ...brands.map((brand) => ({ value: brand, label: brand })),
                            ]}
                          />
                        </label>
                        <label className="space-y-1 text-[11px] font-semibold text-copy">
                          Product Status
                          <FilterSelect
                            label="Product Status"
                            value={lifecycleFilter}
                            onChange={(value) => setLifecycleFilter(value as ProductLifecycleStatus | 'ALL')}
                            options={[
                              { value: 'ALL', label: 'All Statuses' },
                              ...(['Active', 'End of Sale', 'End of Support', 'Deprecated'] as const).map((status) => ({ value: status, label: status })),
                            ]}
                          />
                        </label>
                        <label className="space-y-1 text-[11px] font-semibold text-copy">
                          Product Type
                          <FilterSelect
                            label="Product Type"
                            value={productTypeFilter}
                            onChange={(value) => setProductTypeFilter(value as ProductType | 'ALL')}
                            options={[
                              { value: 'ALL', label: 'All Product Types' },
                              ...(['Hardware', 'Infrastructure', 'Accessory', 'Consumable', 'Software'] as const).map((type) => ({ value: type, label: type })),
                            ]}
                          />
                        </label>
                        <div className="space-y-1 text-[11px] font-semibold text-copy">
                          <span>Stock Availability</span>
                          <label className="flex h-[34px] cursor-pointer items-center gap-2 rounded-lg border border-edge bg-wash px-2.5 text-xs font-medium text-ink">
                            <input
                              type="checkbox"
                              checked={inStockOnly}
                              onChange={(e) => setInStockOnly(e.target.checked)}
                              className="rounded border-edge text-success-dark"
                            />
                            In stock only
                          </label>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-copy tabular-nums">
                          {filteredProducts.length} of {data.products.length} products
                        </span>
                        {activeChips.map((chip) => (
                          <button
                            key={chip.key}
                            type="button"
                            onClick={chip.clear}
                            className="inline-flex items-center gap-1 rounded-full border border-edge bg-wash px-2.5 py-0.5 text-[11px] font-semibold text-brand-dark hover:bg-brand-soft"
                          >
                            {chip.label}
                            <X className="h-3 w-3" />
                          </button>
                        ))}
                        {(activeChips.length > 0 || query.trim()) && (
                          <button
                            type="button"
                            onClick={clearAllFilters}
                            className="ml-1 text-[11px] font-semibold text-brand-dark hover:underline"
                          >
                            Clear all
                          </button>
                        )}
                      </div>
                      {catalogProvenance.isSynthetic && (
                        <span className="text-[11px] font-medium text-warning">
                          Demo Catalogue — sample prices and stock shown
                        </span>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Clean Compact Product Table */}
              <div className="overflow-hidden rounded-xl border border-edge bg-surface shadow-xs">
                {filteredProducts.length === 0 ? (
                  <div className="p-6">
                    <EmptyState
                      title="No products found"
                      description="No products match your search or selected filters."
                      action={
                        <button
                          type="button"
                          onClick={() => {
                            setQuery('');
                            setCategoryFilter('ALL');
                            setBrandFilter('ALL');
                            setLifecycleFilter('ALL');
                            setProductTypeFilter('ALL');
                            setInStockOnly(false);
                          }}
                          className="rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-semibold text-brand-dark hover:bg-mist"
                        >
                          Clear Filters
                        </button>
                      }
                    />
                  </div>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[780px] text-left text-xs">
                        <thead className="border-b border-edge bg-mist text-copy">
                          <tr>
                            <th className="px-4 py-3 font-bold">Product</th>
                            <th className="px-3 py-3 font-bold whitespace-nowrap">Product Code</th>
                            <th className="px-3 py-3 font-bold">Category</th>
                            <th className="px-3 py-3 font-bold">Brand</th>
                            <th className="px-3 py-3 font-bold">Availability</th>
                            <th className="px-4 py-3 text-right font-bold">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {productPage.pageItems.map((item) => {
                            const p = item.product;
                            const stock = getProductStockSummary(p, data.inventory, branchFilter);
                            const isCompared = compareIds.includes(p.id);
                            return (
                              <tr
                                key={p.id}
                                className="transition-colors hover:bg-wash"
                              >
                                <td className="px-4 py-3">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSelectedProductId(p.id);
                                        setDetailTab('overview');
                                        setDetailOpen(true);
                                      }}
                                      className="text-left text-sm font-semibold text-ink hover:text-brand-dark hover:underline"
                                    >
                                      {p.name}
                                    </button>
                                    {item.lifecycleStatus !== 'Active' && (
                                      <span
                                        className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${getLifecycleBadgeClass(
                                          item.lifecycleStatus,
                                        )}`}
                                      >
                                        {item.lifecycleStatus}
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-0.5 line-clamp-1 max-w-md text-[11px] text-slate-500">
                                    {p.specsSummary || 'No summary available.'}
                                  </p>
                                </td>
                                <td className="px-3 py-3 font-mono text-[11px] font-semibold text-brand-dark whitespace-nowrap">
                                  {p.sku}
                                </td>
                                <td className="px-3 py-3 text-slate-700">{p.category}</td>
                                <td className="px-3 py-3 text-slate-700">{p.brand}</td>
                                <td className="px-3 py-3">
                                  {stock.stockStatus === 'No Inventory Record' ? (
                                    <span className="text-slate-400">Not available</span>
                                  ) : (
                                    <div className="space-y-0.5">
                                      <div
                                        className={`font-semibold tabular-nums ${
                                          stock.netAvailableQty > 0
                                            ? 'text-success-dark'
                                            : 'text-warning'
                                        }`}
                                      >
                                        {stock.netAvailableQty > 0
                                          ? `${stock.netAvailableQty} available`
                                          : 'Out of stock'}
                                      </div>
                                      {(stock.committedQty > 0 || stock.onOrderQty > 0) && (
                                        <div className="text-[10px] text-slate-500 tabular-nums">
                                          {stock.committedQty > 0 ? `${stock.committedQty} committed` : ''}
                                          {stock.committedQty > 0 && stock.onOrderQty > 0 ? ' · ' : ''}
                                          {stock.onOrderQty > 0 ? `${stock.onOrderQty} on order` : ''}
                                        </div>
                                      )}
                                      {p.sellingPrice > 0 && (
                                        <div className="text-[10px] font-medium text-ink tabular-nums">
                                          ETB {p.sellingPrice.toLocaleString()}
                                          {item.provenance.isSynthetic ? ' ref.' : ''}
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      title={isProductCollected(p.id) ? 'Remove from Solution Cart' : 'Collect for solution'}
                                      onClick={() => toggleCollectProduct(p)}
                                      className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                                        isProductCollected(p.id)
                                          ? 'border-brand bg-brand-soft text-brand'
                                          : 'border-edge bg-surface text-copy hover:bg-mist'
                                      }`}
                                    >
                                      {isProductCollected(p.id) ? 'Collected ✓' : '+ Collect'}
                                    </button>
                                    <button
                                      type="button"
                                      title={isCompared ? 'Remove from comparison' : 'Add to comparison'}
                                      onClick={() => toggleCompare(p.id)}
                                      className={`rounded-md border p-1.5 transition-colors ${
                                        isCompared
                                          ? 'border-brand bg-brand-soft text-brand'
                                          : 'border-edge bg-surface text-muted hover:bg-mist hover:text-ink'
                                      }`}
                                    >
                                      <ArrowLeftRight className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      title="View product"
                                      aria-label={`View ${p.name}`}
                                      onClick={() => {
                                        setProductHistoryStack([]);
                                        setSelectedProductId(p.id);
                                        setDetailTab('overview');
                                        setDetailOpen(true);
                                      }}
                                      className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-edge bg-surface text-muted hover:bg-mist hover:text-ink"
                                    >
                                      <Eye className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <PaginationControls
                      page={productPage.page}
                      pageCount={productPage.pageCount}
                      pageSize={productPage.pageSize}
                      totalItems={productPage.totalItems}
                      onPageChange={productPage.setPage}
                      label="products"
                    />
                  </>
                )}
              </div>
            </>

          {/* Compact Comparison Tray (only shown when 1+ products added) */}
          {comparedProducts.length > 0 && (
            <div
              id="product-comparison-tray"
              className="space-y-3 rounded-xl border border-line bg-surface p-4 shadow-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <ArrowLeftRight className="h-4 w-4 text-brand" />
                    Compare Products ({comparedProducts.length}/4)
                  </span>
                  {comparedProducts.map((cp) => (
                    <span
                      key={cp.id}
                      className="inline-flex items-center gap-1 rounded-full border border-edge bg-surface px-2.5 py-0.5 text-[11px] font-medium text-ink"
                    >
                      <span className="font-mono text-brand-dark">{cp.sku}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${cp.name} from comparison`}
                        onClick={() => toggleCompare(cp.id)}
                        className="rounded-full p-0.5 text-slate-400 hover:bg-danger-soft hover:text-danger"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowComparisonTable((v) => !v)}
                    className="rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
                  >
                    {showComparisonTable ? 'Hide Differences' : 'View Differences'}
                  </button>
                  <button
                    type="button"
                    onClick={handleExplainComparisonWithAi}
                    className="inline-flex items-center gap-1 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-semibold text-brand-dark hover:bg-brand-soft"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {ACTIONS.compareProducts}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCompareIds([]);
                      setShowComparisonTable(false);
                    }}
                    className="rounded-lg border border-danger/25 bg-surface px-2.5 py-1.5 text-xs font-semibold text-danger hover:bg-danger-soft"
                  >
                    Clear Comparison
                  </button>
                </div>
              </div>

              {showComparisonTable && (
                <div className="space-y-2 rounded-lg border border-edge bg-surface p-3">
                  <p className="text-[11px] text-slate-600">
                    Shared interfaces:{' '}
                    {comparisonResult.sharedInterfaces.length > 0
                      ? comparisonResult.sharedInterfaces.join(', ')
                      : 'None confirmed'}{' '}
                    · Shared standards:{' '}
                    {comparisonResult.sharedStandards.length > 0
                      ? comparisonResult.sharedStandards.join(', ')
                      : 'None confirmed'}
                  </p>
                  {comparisonResult.unavailableNotice && (
                    <div className="rounded-lg border border-warning/25 bg-warning-soft px-3 py-2 text-xs text-warning">
                      {comparisonResult.unavailableNotice}
                    </div>
                  )}
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-edge text-slate-500">
                          <th className="py-2 pr-4 font-semibold">Specification</th>
                          {comparisonResult.products.map((item) => (
                            <th key={item.product.id} className="px-3 py-2 font-bold text-ink">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <div>{item.product.name}</div>
                                  <div className="font-mono text-[11px] font-normal text-slate-500">
                                    {item.product.sku}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => toggleCompare(item.product.id)}
                                  className="text-[10px] font-semibold text-danger hover:underline"
                                >
                                  Remove
                                </button>
                              </div>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {comparisonResult.rows.map((row) => (
                          <tr key={row.attribute} className={row.differs ? 'bg-warning-soft/50' : ''}>
                            <td className="py-2 pr-4 font-medium text-slate-600">
                              {row.attribute}
                            </td>
                            {row.values.map((val) => (
                              <td
                                key={`${row.attribute}_${val.sku}`}
                                className={`px-3 py-2 ${
                                  val.available
                                    ? 'text-ink'
                                    : 'italic text-slate-400'
                                }`}
                              >
                                {val.available ? val.value : 'Not available'}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Local fallback collector bar only when header Solution Cart is not mounted */}
          {!usingGlobalCart && collectedSolutionItems.length > 0 && (
            <div className="sticky bottom-3 z-30 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ink bg-ink px-4 py-3 text-white shadow-lg">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <span className="text-xs font-semibold whitespace-nowrap">
                  Solution Cart ({collectedSolutionItems.length})
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {collectedSolutionItems.map(({ product }) => (
                    <span
                      key={product.id}
                      className="inline-flex items-center gap-1.5 rounded-md bg-white/15 px-2 py-0.5 text-[11px] text-white"
                    >
                      <span className="max-w-[160px] truncate">{product.name}</span>
                      <button
                        type="button"
                        onClick={() => toggleCollectProduct(product)}
                        aria-label={`Remove ${product.name}`}
                        className="text-white/70 hover:text-white"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={clearCollectedProducts}
                  className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-white/80 hover:bg-white/10 hover:text-white"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={launchCollectedSolution}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
                >
                  Build Solution ({collectedSolutionItems.length})
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <SolutionWorkspacePanel
          draft={draft}
          setDraft={setDraft}
          step={solutionStage}
          setStep={setSolutionStage}
          customers={data.customers}
          availableIntakes={availableIntakes}
          branches={data.branches}
          branchNameById={branchNameById}
          branchFilter={branchFilter}
          products={data.products}
          inventory={data.inventory}
          knowledgeDocs={data.knowledgeDocs}
          isSynthetic={catalogProvenance.isSynthetic}
          linkedCustomerId={linkedCustomerId}
          setLinkedCustomerId={setLinkedCustomerId}
          linkedIntakeId={linkedIntakeId}
          setLinkedIntakeId={setLinkedIntakeId}
          requireBackupPower={requireBackupPower}
          setRequireBackupPower={setRequireBackupPower}
          requireRackEnclosure={requireRackEnclosure}
          setRequireRackEnclosure={setRequireRackEnclosure}
          solutionValidation={solutionValidation}
          clarifyingQuestions={clarifyingQuestions}
          solutionSupportingDocs={solutionSupportingDocs}
          latestCompliance={latestCompliance}
          onComplianceUpdated={(next) => {
            setLatestCompliance(next);
            if (next) {
              setDraft((prev) => ({
                ...prev,
                lastComplianceSummary: {
                  assessmentId: next.id,
                  overallStatus: next.overallStatus,
                  reviewStatus: next.reviewStatus,
                  evaluatedAt: next.evaluatedAt,
                  fingerprint: currentConfigFingerprint,
                },
                updatedAt: new Date().toISOString(),
              }));
            }
          }}
          isSolutionOutdated={isSolutionOutdated}
          isComplianceOutdated={isComplianceOutdated}
          savedSolutions={savedSolutions}
          showSavedSolutions={showSavedSolutions}
          setShowSavedSolutions={setShowSavedSolutions}
          lockedSourceTab={solutionMode}
          onOpenOpportunities={onOpenOpportunities}
          inactivityThresholdDays={inactivityThresholdDays}
          currentUserLabel={currentUserLabel}
          savingSolution={savingSolution}
          solutionDraftError={solutionDraftError}
          solutionDraftNotice={solutionDraftNotice}
          perms={perms}
          advisoryMarkdown={advisoryMarkdown}
          copyFeedback={copyFeedback}
          showMarkdownPreview={showMarkdownPreview}
          setShowMarkdownPreview={setShowMarkdownPreview}
          onSaveDraft={() => void handleSaveSolutionDraft()}
          onNewDraft={() => {
            setDraft(createEmptyDraft(branchFilter, currentUserLabel, solutionMode));
            setLinkedCustomerId('');
            setLinkedIntakeId('');
            setRequireBackupPower(true);
            setRequireRackEnclosure(false);
            setLatestCompliance(null);
            setSolutionStage('start');
            setShowSavedSolutions(false);
            setSolutionDraftNotice('Started a new solution draft.');
          }}
          onLoadDraft={(record, stage) => handleLoadSolutionDraft(record, stage)}
          onDuplicateDraft={(record) => void handleDuplicateSolutionDraft(record)}
          onArchiveDraft={(record) => void handleToggleArchiveSolution(record, 'archived')}
          onRestoreDraft={(record) => void handleToggleArchiveSolution(record, 'active')}
          onDeleteDraft={(record) => void handleDeleteSolutionDraft(record)}
          onAddProduct={(product, quantity, groupName, extra) =>
            addProductToSolution(product, quantity, groupName, extra)
          }
          onSwapProduct={(oldSku, replacement) => swapSolutionProduct(oldSku, replacement)}
          onRenameGroup={(oldName, nextName) => handleRenameGroup(oldName, nextName)}
          onMoveItemGroup={(itemIndex, targetGroup) => handleMoveItemGroup(itemIndex, targetGroup)}
          onDownloadMarkdown={handleDownloadAdvisoryMarkdown}
          onCopyMarkdown={() => void handleCopyMarkdown()}
          onExplainValidationWithAi={handleExplainValidationWithAi}
          onOpenDocument={onOpenDocument}
          onPrepareQuotation={
            onSendSolutionToQuotation &&
            draft.workflowSourceType !== 'tender' &&
            draft.workflowSourceType !== 'rfp' &&
            draft.allowQuotation !== false
              ? () => handleHandoffToQuotation()
              : undefined
          }
          aiPreparing={aiPreparing}
          savingToTender={savingToTender}
          onPrepareWithAi={(requestText) =>
            void handlePrepareSolutionWithAi({
              sourceType: draft.workflowSourceType === 'tender' ? 'tender' : draft.workflowSourceType === 'rfp' ? 'rfp' : 'text-request',
              requestText,
              title: draft.title || undefined,
              organization: draft.customerName || undefined,
              opportunityId: draft.linkedOpportunityId,
              sourceDocumentIds: draft.supportingDocIds,
              requirements: (draft.requirements ?? []).map((r) => ({
                code: r.requirementCode,
                title: r.title,
                specification: r.specification,
                mandatory: r.mandatory,
              })),
            })
          }
          onOpenAiChat={(promptText) => onOpenAiWithPrompt(promptText)}
          onApproveSolution={() => void handleApproveSolution()}
          onSaveBackToTender={
            draft.workflowSourceType === 'tender' && draft.linkedOpportunityId
              ? () => void handleSaveBackToTender()
              : undefined
          }
        />
      )}
    </div>
  );
};
