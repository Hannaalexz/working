import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import { PaginationControls } from './ui/WorkspacePrimitives.tsx';
import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  Layers,
  List,
  Minus,
  Pencil,
  Plus,
  Save,
  Search,
  ShoppingCart,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import { ACTIONS, TERMS } from '../lib/terminology.ts';
import {
  compareProductsDeterministic,
  findAlternativeProducts,
  findRelatedProducts,
  findSupportingKnowledgeDocs,
  getProductStockSummary,
  type CompatibilityCheckResult,
  type DependencyClassification,
  type MissingSolutionComponent,
  type SolutionDraft,
  type SolutionItemInput,
  type SolutionRequirementEntry,
  type SolutionValidationResult,
} from '../engines/productIntelligence.ts';
import type {
  AdvisoryDraftRecord,
  CustomerIntakeRecord,
  FilteredCustomer,
  FilteredProduct,
  InventoryItem,
  KnowledgeDoc,
  ProductCategory,
  RolePermissions,
  SolutionComplianceAssessment,
} from '../types/enterprise.ts';
import { PRODUCT_CATEGORIES } from '../types/enterprise.ts';
import { MultiProductCompliancePanel } from './MultiProductCompliancePanel.tsx';
import { SavedSolutionsList, type SavedSolutionTargetStage } from './SavedSolutionsList.tsx';
import { SubmissionDocumentsPanel } from './SubmissionDocumentsPanel.tsx';
import { getSubmissionPackageSummary } from '../lib/submissionPackage.ts';
import {
  ProvenanceLabel,
  complianceLabelTone,
  toPlainComplianceLabel,
} from './ui/ProvenanceLabel.tsx';
import { FilePickerField, StatusBadge } from './ui/WorkspacePrimitives.tsx';

export type SolutionWorkflowStep =
  | 'start'
  | 'requirements'
  | 'products'
  | 'groups'
  | 'compliance'
  | 'documents'
  | 'submission-review'
  | 'download'
  | 'review'
  | 'quotation';

export const BUSINESS_GROUP_PRESETS = [
  'Main Equipment',
  'Accessories and Consumables',
  'Power Protection',
  'Networking Components',
  'Optional Items',
] as const;

const WORKFLOW_TABS: Array<{ id: SolutionWorkflowStep; num: number; shortLabel: string; title: string }> = [
  { id: 'start', num: 1, shortLabel: 'Start', title: 'Start solution' },
  { id: 'requirements', num: 2, shortLabel: 'Checklist', title: 'Customer requirements' },
  { id: 'products', num: 3, shortLabel: 'Products', title: 'Products & quantities' },
  { id: 'compliance', num: 4, shortLabel: 'Check', title: 'Check compatibility & compliance' },
  { id: 'review', num: 5, shortLabel: 'Review', title: 'Review solution' },
  { id: 'quotation', num: 6, shortLabel: 'Quotation (ETB)', title: 'Quotation in ETB' },
];

const TENDER_WORKFLOW_TABS: Array<{ id: SolutionWorkflowStep; num: number; shortLabel: string; title: string }> = [
  { id: 'start', num: 1, shortLabel: 'Start', title: 'Start solution' },
  { id: 'requirements', num: 2, shortLabel: 'Checklist', title: 'Tender checklist' },
  { id: 'products', num: 3, shortLabel: 'Products', title: 'Products & quantities' },
  { id: 'compliance', num: 4, shortLabel: 'Compliance', title: 'Validate compliance' },
  { id: 'documents', num: 5, shortLabel: 'Bid Docs', title: 'Prepare bid documents' },
  { id: 'submission-review', num: 6, shortLabel: 'Approve', title: 'Review, edit and approve' },
  { id: 'download', num: 7, shortLabel: 'Download', title: 'Download submission package' },
];

function formatDependencyPlain(cls: DependencyClassification): string {
  switch (cls) {
    case 'mandatory-component':
      return 'Required component';
    case 'required-accessory':
      return 'Required accessory';
    case 'recommended-accessory':
      return 'Recommended accessory';
    case 'consumable':
      return 'Consumable (ongoing)';
    case 'optional-spare':
      return 'Optional spare';
    case 'maintenance-component':
      return 'Maintenance item';
    default:
      return 'Related item';
  }
}

const COMPAT_DIMENSION_PLAIN: Record<string, string> = {
  'Lifecycle & Support': 'Product availability',
  'Catalog Completeness': 'Catalog details',
  'Required Accessories & Consumables': 'Accessories & cables',
  'Form Factor & Rack Space': 'Rack & physical fit',
  'Power & UPS Capacity': 'Backup power',
  'Network & PoE Connectivity': 'Network & power over cable',
  'Interfaces & Standards': 'Connections & fit',
  'Software & Licensing': 'Software & licenses',
};

const COMPAT_FIELD_PLAIN: Record<string, string> = {
  powerSpecWatts: 'power usage (watts)',
  powerRequirementWatts: 'power usage (watts)',
  powerOutputWatts: 'backup power capacity (watts)',
  rackUnits: 'rack size',
  poeBudgetWatts: 'PoE power budget',
  poeRequiredWatts: 'PoE power needed',
  formFactor: 'shape / mounting type',
  compatibleModels: 'compatible models',
  requiredAccessories: 'required accessories',
  all: 'technical specs',
  'all structured specs': 'technical specs',
};

function humanizeFieldList(fields?: string[]): string {
  if (!fields || fields.length === 0) return 'some technical details';
  return Array.from(
    new Set(fields.map((f) => COMPAT_FIELD_PLAIN[f] || f.replace(/([A-Z])/g, ' $1').toLowerCase())),
  ).join(', ');
}

function humanizeCompatCheck(
  check: CompatibilityCheckResult,
  nameBySku: Map<string, string>,
): { title: string; detail: string; category: string } {
  const labelFor = (sku: string) => nameBySku.get(sku) || sku;
  const namedList = (skus: string[]) => skus.map(labelFor).join(', ');
  const category = COMPAT_DIMENSION_PLAIN[check.dimension] || check.dimension;

  switch (check.id) {
    case 'chk_lifecycle_deprecated':
      return {
        category,
        title: 'Discontinued or inactive product selected',
        detail: `${namedList(check.affectedSkus)} is no longer active. Replace it with a current model before quoting.`,
      };
    case 'chk_lifecycle_eos':
      return {
        category,
        title: 'Product is retiring / end of sale',
        detail: `${namedList(check.affectedSkus)} is marked as end of sale. Confirm remaining stock and warranty support before sending a quote.`,
      };
    case 'chk_specs_incomplete': {
      const missingText = humanizeFieldList(check.missingDataFields);
      return {
        category,
        title: 'Some product details are missing in the catalog',
        detail: `We are missing ${missingText} for ${namedList(check.affectedSkus)}. Double-check the product datasheet to be sure everything fits together.`,
      };
    }
    case 'chk_specs_complete':
      return {
        category,
        title: 'All selected products have complete details',
        detail: 'Key size, power, and accessory information is available for every item.',
      };
    case 'chk_ups_form_mismatch': {
      const rackNames = check.detail.match(/Rackmount equipment \(([^)]+)\)/)?.[1];
      const upsNames = check.detail.match(/non-rack UPS \(([^)]+)\)/)?.[1];
      const formatMatched = (raw?: string) =>
        raw
          ? raw
              .split(',')
              .map((s) => labelFor(s.trim()))
              .join(', ')
          : '';
      return {
        category,
        title: 'Desktop backup battery paired with rack equipment',
        detail:
          rackNames && upsNames
            ? `${formatMatched(rackNames)} is rack-mounted, but ${formatMatched(upsNames)} is a desktop/tower backup battery. Switch to a rack-mounted UPS or confirm the customer has space for a tower unit.`
            : 'Rack-mounted equipment is paired with a desktop/tower backup battery. Switch to a rack-mounted UPS or confirm it fits the customer site.',
      };
    }
    case 'chk_ups_spec_missing':
      return {
        category,
        title: 'Backup battery capacity is not listed',
        detail: `We do not have the power capacity (watts) on file for ${namedList(check.affectedSkus)}. Check its datasheet to confirm it can support all connected devices.`,
      };
    case 'chk_ups_overload':
      return {
        category,
        title: 'Backup battery may be too small',
        detail: 'The selected equipment needs more power than this backup battery can provide. Choose a larger UPS or add a second unit.',
      };
    case 'chk_ups_partial_load':
      return {
        category,
        title: 'Check backup battery power margin',
        detail: 'Some products are missing power usage numbers, so double-check total power draw before finalizing.',
      };
    case 'chk_ups_ok':
      return {
        category,
        title: 'Backup battery size looks good',
        detail: 'The selected backup battery covers the known power needs.',
      };
    case 'chk_ups_absent':
      return {
        category,
        title: 'No backup battery (UPS) included',
        detail: 'Consider asking the customer if they need power protection for this equipment.',
      };
    case 'chk_rack_overflow':
      return {
        category,
        title: 'Too much equipment for the selected rack',
        detail: 'The selected items may not fit inside the chosen rack cabinet. Choose a taller rack or split across cabinets.',
      };
    case 'chk_rack_ok':
      return {
        category,
        title: 'Everything fits in the rack',
        detail: 'There is enough rack space for the selected equipment.',
      };
    case 'chk_rack_missing':
      return {
        category,
        title: 'No rack cabinet included',
        detail: 'Rack-mounted items are selected. Confirm whether the customer already has a rack cabinet.',
      };
    case 'chk_poe_capacity':
      return {
        category,
        title: 'Network switch power limit may be exceeded',
        detail: 'The connected devices may need more power over Ethernet (PoE) than the switch provides.',
      };
    case 'chk_poe_ok':
      return {
        category,
        title: 'Network switch power looks good',
        detail: 'The switch provides enough power for the connected devices.',
      };
    case 'chk_poe_switch_missing':
      return {
        category,
        title: 'No PoE network switch included',
        detail: 'Some devices need power from a network switch (PoE). Confirm if the customer already has one.',
      };
    case 'chk_missing_deps':
      return {
        category,
        title: check.affectedSkus.length === 1
          ? 'A commonly needed accessory is not included'
          : 'Some commonly needed accessories are not included',
        detail: check.detail
          .split(';')
          .map((part) => {
            const m = part.trim().match(/^([A-Z0-9-]+)\s*\(([^)]+)\)\s*for\s+([A-Z0-9-]+)$/i);
            if (!m) return part.trim().replace(/\b([A-Z0-9]+-[A-Z0-9-]+)\b/g, (sku) => labelFor(sku));
            return `${labelFor(m[1])} is recommended for ${labelFor(m[3])}.`;
          })
          .join(' '),
      };
    default: {
      const cleaned = check.detail
        .replace(/\b([A-Z]{2,5}-[A-Z0-9-]+)\b/g, (sku) => labelFor(sku))
        .replace(/\bpowerSpecWatts\b/g, 'power usage (watts)')
        .replace(/\bpowerOutputWatts\b/g, 'backup power capacity (watts)')
        .replace(/\bmetadata\b/gi, 'catalog details');
      return {
        category,
        title: check.title,
        detail: cleaned,
      };
    }
  }
}

function humanizeMissingComponent(
  miss: MissingSolutionComponent,
  nameBySku: Map<string, string>,
): { name: string; reason: string; isRequired: boolean; badgeLabel: string } {
  const parentLabel = miss.parentName || nameBySku.get(miss.requiredBySku) || miss.requiredBySku;
  const isRequired = miss.severity === 'Required' || miss.classification === 'mandatory-component';
  return {
    name: miss.name,
    isRequired,
    badgeLabel: isRequired ? 'Required' : 'Optional add-on',
    reason: `Often paired with ${parentLabel}.`,
  };
}

function formatPowerBasisPlain(powerType: string): string {
  switch (powerType) {
    case 'rated-maximum':
      return 'Rated maximum';
    case 'typical-operating':
      return 'Typical operating';
    case 'estimated':
      return 'Estimated';
    case 'unverified-demo':
      return 'Demo estimate — verify datasheet';
    case 'unavailable':
      return 'Not listed';
    default:
      return 'Check datasheet';
  }
}

function inferBusinessGroup(product: FilteredProduct): string {
  switch (product.category) {
    case 'Power Protection & UPS':
      return 'Power Protection';
    case 'Networking Equipment':
      return 'Networking Components';
    case 'Toner Cartridge':
    case 'Ink & Supplies':
    case 'Maintenance Kit':
    case 'Accessories & Peripherals':
      return 'Accessories and Consumables';
    default:
      return 'Main Equipment';
  }
}

export interface SolutionWorkspacePanelProps {
  draft: SolutionDraft;
  setDraft: React.Dispatch<React.SetStateAction<SolutionDraft>>;
  step: SolutionWorkflowStep;
  setStep: (step: SolutionWorkflowStep) => void;
  customers: FilteredCustomer[];
  availableIntakes: CustomerIntakeRecord[];
  branches: Array<{ id: string; city: string; warehouseCode: string; name: string }>;
  branchNameById: Map<string, string>;
  branchFilter: string;
  products: FilteredProduct[];
  inventory: InventoryItem[];
  knowledgeDocs: KnowledgeDoc[];
  isSynthetic: boolean;
  linkedCustomerId: string;
  setLinkedCustomerId: (id: string) => void;
  linkedIntakeId: string;
  setLinkedIntakeId: (id: string) => void;
  requireBackupPower: boolean;
  setRequireBackupPower: (v: boolean) => void;
  requireRackEnclosure: boolean;
  setRequireRackEnclosure: (v: boolean) => void;
  solutionValidation: SolutionValidationResult;
  clarifyingQuestions: string[];
  solutionSupportingDocs: Array<{ doc: KnowledgeDoc; matchReason: string }>;
  latestCompliance: SolutionComplianceAssessment | null;
  onComplianceUpdated: (assessment: SolutionComplianceAssessment | null) => void;
  isSolutionOutdated: boolean;
  isComplianceOutdated: boolean;
  savedSolutions: AdvisoryDraftRecord[];
  showSavedSolutions: boolean;
  setShowSavedSolutions: React.Dispatch<React.SetStateAction<boolean>>;
  lockedSourceTab?: 'rfp' | 'tender' | 'rfq';
  onOpenOpportunities?: () => void;
  inactivityThresholdDays: number;
  currentUserLabel: string;
  savingSolution: boolean;
  solutionDraftError: string;
  solutionDraftNotice: string;
  perms: RolePermissions;
  advisoryMarkdown: string;
  copyFeedback: string | null;
  showMarkdownPreview: boolean;
  setShowMarkdownPreview: React.Dispatch<React.SetStateAction<boolean>>;
  onSaveDraft: () => void;
  onNewDraft: () => void;
  onLoadDraft: (record: AdvisoryDraftRecord, targetStage?: SavedSolutionTargetStage) => void;
  onDuplicateDraft: (record: AdvisoryDraftRecord) => void;
  onArchiveDraft: (record: AdvisoryDraftRecord) => void;
  onRestoreDraft: (record: AdvisoryDraftRecord) => void;
  onDeleteDraft: (record: AdvisoryDraftRecord) => void;
  onAddProduct: (
    product: FilteredProduct,
    quantity?: number,
    groupName?: string,
    extra?: Partial<Pick<SolutionItemInput, 'origin' | 'isOptional' | 'recommendationReason' | 'addressedRequirementCode'>>,
  ) => void;
  onSwapProduct: (oldSku: string, replacement: FilteredProduct) => void;
  onRenameGroup: (oldName: string, nextName: string) => void;
  onMoveItemGroup: (itemIndex: number, targetGroup: string) => void;
  onDownloadMarkdown: () => void;
  onCopyMarkdown: () => void;
  onExplainValidationWithAi: () => void;
  onOpenDocument?: (doc: KnowledgeDoc, page?: number) => void;
  onPrepareQuotation?: () => void;
  onUploadRfpSuccess?: (doc: KnowledgeDoc) => void;
  aiPreparing?: boolean;
  savingToTender?: boolean;
  onPrepareWithAi?: (requestText: string) => void;
  onOpenAiChat?: (prompt: string) => void;
  onApproveSolution?: () => void;
  onSaveBackToTender?: () => void;
}

export const SolutionWorkspacePanel: React.FC<SolutionWorkspacePanelProps> = ({
  draft,
  setDraft,
  step,
  setStep,
  customers,
  availableIntakes,
  branches,
  branchNameById,
  branchFilter,
  products,
  inventory,
  knowledgeDocs,
  isSynthetic,
  linkedCustomerId,
  setLinkedCustomerId,
  linkedIntakeId,
  setLinkedIntakeId,
  requireBackupPower,
  setRequireBackupPower,
  requireRackEnclosure,
  setRequireRackEnclosure,
  solutionValidation,
  clarifyingQuestions,
  solutionSupportingDocs,
  latestCompliance,
  onComplianceUpdated,
  isSolutionOutdated,
  isComplianceOutdated,
  savedSolutions,
  showSavedSolutions,
  setShowSavedSolutions,
  lockedSourceTab,
  onOpenOpportunities,
  inactivityThresholdDays,
  currentUserLabel,
  savingSolution,
  solutionDraftError,
  solutionDraftNotice,
  perms,
  advisoryMarkdown,
  copyFeedback,
  showMarkdownPreview,
  setShowMarkdownPreview,
  onSaveDraft,
  onNewDraft,
  onLoadDraft,
  onDuplicateDraft,
  onArchiveDraft,
  onRestoreDraft,
  onDeleteDraft,
  onAddProduct,
  onSwapProduct,
  onRenameGroup,
  onMoveItemGroup,
  onDownloadMarkdown,
  onCopyMarkdown,
  onExplainValidationWithAi,
  onOpenDocument,
  onPrepareQuotation,
  aiPreparing = false,
  savingToTender = false,
  onPrepareWithAi,
  onOpenAiChat,
  onApproveSolution,
  onSaveBackToTender,
}) => {
  const isTenderNoQuote =
    draft.workflowSourceType === 'tender' ||
    draft.workflowSourceType === 'rfp' ||
    draft.allowQuotation === false;
  const isRfpBid = draft.workflowSourceType === 'rfp';
  const visibleWorkflowTabs = isTenderNoQuote
    ? TENDER_WORKFLOW_TABS
    : WORKFLOW_TABS;
  const effectiveStep: SolutionWorkflowStep =
    step === 'groups'
      ? 'products'
      : isTenderNoQuote && (step === 'review' || step === 'quotation')
        ? 'submission-review'
        : step;
  const submissionDocs = draft.submissionDocuments ?? [];
  const submissionSummary = useMemo(
    () => getSubmissionPackageSummary(submissionDocs),
    [submissionDocs],
  );
  const compatNameBySku = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of products) map.set(p.sku, p.name);
    return map;
  }, [products]);
  const [aiRequestInput, setAiRequestInput] = useState('');
  const [returnStep, setReturnStep] = useState<SolutionWorkflowStep | null>(null);
  const [showCompatModal, setShowCompatModal] = useState(false);

  React.useEffect(() => {
    if (!showCompatModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowCompatModal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showCompatModal]);

  // Wrapper that always clears inline detail/edit states when switching workflow steps
  function goToStep(target: SolutionWorkflowStep, rememberFrom?: SolutionWorkflowStep) {
    if (rememberFrom) {
      setReturnStep(rememberFrom);
    } else if (
      target === 'compliance' ||
      target === 'review' ||
      target === 'documents' ||
      target === 'submission-review' ||
      target === 'download'
    ) {
      setReturnStep(null);
    }
    setDetailProductId(null);
    setEditingReqId(null);
    setEditingGroupName(null);
    setStep(target);
  }

  // Step 2: Requirements state
  const [newReqText, setNewReqText] = useState('');
  const [newReqMandatory, setNewReqMandatory] = useState(true);
  const [editingReqId, setEditingReqId] = useState<string | null>(null);
  const [editingReqText, setEditingReqText] = useState('');
  const [selectedRfpImportId, setSelectedRfpImportId] = useState('');
  const [rfpUploadTitle, setRfpUploadTitle] = useState('');
  const [rfpUploadText, setRfpUploadText] = useState('');
  const [rfpUploadFilename, setRfpUploadFilename] = useState('');
  const [rfpUploadFileSize, setRfpUploadFileSize] = useState<number | undefined>(undefined);
  const [rfpUploading, setRfpUploading] = useState(false);
  const [rfpUploadError, setRfpUploadError] = useState('');
  const [rfpUploadNotice, setRfpUploadNotice] = useState('');
  const [showRfpUploadForm, setShowRfpUploadForm] = useState(false);
  const [localUploadedDocs, setLocalUploadedDocs] = useState<KnowledgeDoc[]>([]);

  // Step 3: Product discovery state
  const [productSearch, setProductSearch] = useState('');
  const [productCategory, setProductCategory] = useState<ProductCategory | 'ALL'>('ALL');
  const [detailProductId, setDetailProductId] = useState<string | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [dismissedRecSkus, setDismissedRecSkus] = useState<string[]>([]);

  // Step 4: Groups state
  const [newGroupName, setNewGroupName] = useState('');
  const [editingGroupName, setEditingGroupName] = useState<string | null>(null);
  const [editingGroupDraft, setEditingGroupDraft] = useState('');

  // Step 5: Progressive disclosure for technical details
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const allDocs = useMemo(() => {
    const merged = new Map<string, KnowledgeDoc>();
    for (const d of knowledgeDocs) merged.set(d.id, d);
    for (const d of localUploadedDocs) merged.set(d.id, d);
    return Array.from(merged.values());
  }, [knowledgeDocs, localUploadedDocs]);

  const rfpDocs = useMemo(
    () =>
      allDocs.filter(
        (d) =>
          d.resourceGroup === 'customer-requirements' ||
          ['Customer RFP', 'Customer RFQ', 'Customer Requirements', 'Clarification Document'].includes(
            d.category,
          ),
      ),
    [allDocs],
  );

  const requirements = draft.requirements ?? [];
  const activeRequirements = requirements.filter((r) => r.reviewStatus !== 'rejected');
  const needsReviewReqCount = requirements.filter((r) => r.reviewStatus === 'needs-review').length;
  const useGroups = Boolean(draft.useProductGroups);
  const groupOrigins = draft.groupOrigins ?? {};

  const filteredCatalog = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return products.filter((p) => {
      if (productCategory !== 'ALL' && p.category !== productCategory) return false;
      if (!q) return true;
      return `${p.sku} ${p.name} ${p.brand} ${p.category}`
        .toLowerCase()
        .includes(q);
    });
  }, [products, productSearch, productCategory]);

  const detailProduct = detailProductId ? productById.get(detailProductId) ?? null : null;
  const detailDocs = useMemo(
    () => (detailProduct ? findSupportingKnowledgeDocs([detailProduct], allDocs) : []),
    [detailProduct, allDocs],
  );
  const detailAlternatives = useMemo(
    () =>
      detailProduct
        ? findAlternativeProducts(detailProduct, products, inventory, draft.targetBranchId || branchFilter, 3)
        : [],
    [detailProduct, products, inventory, draft.targetBranchId, branchFilter],
  );
  const detailRelated = useMemo(
    () => (detailProduct ? findRelatedProducts(detailProduct, products, 4) : []),
    [detailProduct, products],
  );

  const compareProducts = useMemo(
    () => compareIds.map((id) => productById.get(id)).filter((p): p is FilteredProduct => Boolean(p)),
    [compareIds, productById],
  );
  const compareResult = useMemo(
    () => compareProductsDeterministic(compareProducts, inventory, draft.targetBranchId || branchFilter),
    [compareProducts, inventory, draft.targetBranchId, branchFilter],
  );

  // Explicit, evidence-grounded recommendations derived strictly from real compatibility findings + active requirements
  const suggestions = useMemo(() => {
    const selectedSkus = new Set(
      draft.items.map((it) => productById.get(it.productId)?.sku).filter(Boolean),
    );
    const list: Array<{
      id: string;
      product: FilteredProduct;
      why: string;
      requirementCode?: string;
      evidence: string;
      missingInfo: string;
      needsHumanReview: boolean;
      suggestedQty: number;
      suggestedGroup: string;
    }> = [];

    for (const miss of solutionValidation.missingComponents) {
      if (!miss.sku || selectedSkus.has(miss.sku) || dismissedRecSkus.includes(miss.sku)) continue;
      const found = products.find((p) => p.sku === miss.sku);
      if (!found) continue;
      list.push({
        id: `miss_${miss.sku}`,
        product: found,
        why: `${formatDependencyPlain(miss.classification)} for ${miss.parentSku || miss.requiredBySku}: ${miss.reason}`,
        requirementCode: activeRequirements[0]?.requirementCode,
        evidence: `Compatibility check linked to ${miss.parentSku || miss.requiredBySku}.`,
        missingInfo:
          miss.requiredForInitialOperation === 'unknown'
            ? 'Not confirmed whether included in the box or required at launch.'
            : miss.quantityNote || 'Confirm final quantity with the customer before ordering.',
        needsHumanReview: true,
        suggestedQty: miss.suggestedQuantity && miss.suggestedQuantity > 0 ? miss.suggestedQuantity : 1,
        suggestedGroup: inferBusinessGroup(found),
      });
    }

    // Suggest catalog matches for confirmed requirements when not yet added
    for (const req of activeRequirements.slice(0, 4)) {
      if (list.length >= 6) break;
      const tokens = `${req.title} ${req.specification}`
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 4 && !['with', 'that', 'from', 'must', 'need', 'have', 'this', 'year', 'minimum'].includes(t));
      if (tokens.length === 0) continue;
      const match = products.find((p) => {
        if (selectedSkus.has(p.sku) || dismissedRecSkus.includes(p.sku)) return false;
        if (list.some((existing) => existing.product.sku === p.sku)) return false;
        const hay = `${p.name} ${p.category} ${p.brand}`.toLowerCase();
        return tokens.some((tok) => hay.includes(tok));
      });
      if (!match) continue;
      const docs = findSupportingKnowledgeDocs([match], allDocs);
      list.push({
        id: `req_${req.id}_${match.sku}`,
        product: match,
        why: `Text matches requirement ${req.requirementCode} (${req.title}).`,
        requirementCode: req.requirementCode,
        evidence:
          docs.length > 0
            ? `${docs[0].doc.title}${docs[0].doc.pageCount ? ` (${docs[0].doc.pageCount} pages)` : ''}`
            : 'Catalog title/category match only — no linked datasheet found.',
        missingInfo:
          docs.length === 0
            ? 'Technical specification sheet is not linked yet. Verify requirements manually.'
            : 'Verify exact spec values against customer requirement before quoting.',
        needsHumanReview: true,
        suggestedQty: 1,
        suggestedGroup: inferBusinessGroup(match),
      });
    }

    return list;
  }, [draft.items, productById, solutionValidation.missingComponents, dismissedRecSkus, products, activeRequirements, allDocs]);

  const totalUnits = draft.items.reduce((sum, i) => sum + i.quantity, 0);
  const estimatedSubtotal = draft.items.reduce((sum, item) => {
    if (item.isOptional) return sum;
    const p = productById.get(item.productId);
    const price = typeof p?.sellingPrice === 'number' && Number.isFinite(p.sellingPrice) ? p.sellingPrice : 0;
    return sum + price * item.quantity;
  }, 0);
  const optionalSubtotal = draft.items.reduce((sum, item) => {
    if (!item.isOptional) return sum;
    const p = productById.get(item.productId);
    const price = typeof p?.sellingPrice === 'number' && Number.isFinite(p.sellingPrice) ? p.sellingPrice : 0;
    return sum + price * item.quantity;
  }, 0);
  const canShowPrices = !isSynthetic || true;
  const currencyPrefix = 'ETB ';

  const currentStepIdx = visibleWorkflowTabs.findIndex((t) => t.id === effectiveStep);
  const prevStep = currentStepIdx > 0 ? visibleWorkflowTabs[currentStepIdx - 1] : null;
  const nextStep =
    currentStepIdx >= 0 && currentStepIdx < visibleWorkflowTabs.length - 1
      ? visibleWorkflowTabs[currentStepIdx + 1]
      : null;

  const activeStepMeta = visibleWorkflowTabs[currentStepIdx] ?? visibleWorkflowTabs[0];

  function addManualRequirement() {
    const text = newReqText.trim();
    if (!text) return;
    const seq = requirements.length + 1;
    const entry: SolutionRequirementEntry = {
      id: `req_${Date.now().toString(36)}_${seq}`,
      requirementCode: `REQ-${String(seq).padStart(2, '0')}`,
      title: text.slice(0, 60),
      specification: text,
      category: /warranty/i.test(text)
        ? 'warranty'
        : /monitor|display|dual/i.test(text)
          ? 'display'
          : /ups|power|watt/i.test(text)
            ? 'power'
            : /print|toner|page/i.test(text)
              ? 'general'
              : /windows|linux|software|license|os\b/i.test(text)
                ? 'software'
                : 'general',
      mandatory: newReqMandatory,
      source: 'user-input',
      reviewStatus: 'confirmed',
    };
    setDraft((prev) => ({
      ...prev,
      requirements: [...(prev.requirements ?? []), entry],
      updatedAt: new Date().toISOString(),
    }));
    setNewReqText('');
  }

  function importRequirementsFromDoc(docId: string) {
    setSelectedRfpImportId(docId);
    setRfpUploadError('');
    const doc = rfpDocs.find((d) => d.id === docId);
    if (!doc) return;
    const extracted = doc.extractedRequirements ?? [];
    if (extracted.length === 0) {
      setRfpUploadNotice(
        `"${doc.title}" has no extracted requirements yet. You can add requirements manually below.`,
      );
      return;
    }
    const existingIds = new Set(requirements.map((r) => r.id));
    const additions: SolutionRequirementEntry[] = extracted
      .filter((r) => !existingIds.has(r.id))
      .map((r) => ({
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
      }));
    if (additions.length === 0) {
      setRfpUploadNotice(`All requirements from "${doc.title}" are already added.`);
      return;
    }
    setDraft((prev) => ({
      ...prev,
      requirements: [...(prev.requirements ?? []), ...additions],
      updatedAt: new Date().toISOString(),
    }));
    setRfpUploadNotice(
      `Imported ${additions.length} requirement(s) from "${doc.title}". Review and confirm each extracted item below.`,
    );
  }

  async function handleUploadRfpFile(e: React.FormEvent) {
    e.preventDefault();
    const title = rfpUploadTitle.trim();
    const content = rfpUploadText.trim();
    if (!title || !content) {
      setRfpUploadError('Enter both a document title and the requirements text (or upload a text/markdown file).');
      return;
    }
    setRfpUploading(true);
    setRfpUploadError('');
    setRfpUploadNotice('');
    try {
      const targetBranch =
        draft.targetBranchId ||
        (branchFilter && branchFilter !== 'ALL' && branchFilter !== 'all' ? branchFilter : '') ||
        branches[0]?.id ||
        'branch_addis_hq';
      const res = await apiRequestJson<{
        document: KnowledgeDoc;
        chunksCreated: number;
        warnings?: string[];
      }>('/api/knowledge/documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          category: 'Customer RFP',
          resourceGroup: 'customer-requirements',
          branchId: targetBranch,
          linkedCustomerId: linkedCustomerId || undefined,
          content,
          sourceType: 'manual-upload',
        }),
      });
      setLocalUploadedDocs((prev) => [res.document, ...prev]);
      const extracted = res.document.extractedRequirements ?? [];
      if (extracted.length > 0) {
        const mapped: SolutionRequirementEntry[] = extracted.map((r) => ({
          id: r.id,
          requirementCode: r.requirementCode,
          title: r.title,
          specification: r.specification,
          category: r.category,
          mandatory: r.mandatory,
          source: 'extracted-document',
          reviewStatus: 'needs-review',
          sourceDocumentId: res.document.id,
          sourceDocumentTitle: res.document.title,
          sourcePage: r.sourcePage,
        }));
        setDraft((prev) => ({
          ...prev,
          requirements: [...(prev.requirements ?? []), ...mapped],
          updatedAt: new Date().toISOString(),
        }));
        setRfpUploadNotice(
          `Saved "${res.document.title}" and found ${mapped.length} requirement(s) to review. Nothing is auto-approved.`,
        );
      } else {
        setRfpUploadNotice(
          `Saved "${res.document.title}" (${res.chunksCreated} section(s)). No requirements were auto-extracted from this file — add requirements manually below.`,
        );
      }
      setRfpUploadTitle('');
      setRfpUploadText('');
      setRfpUploadFilename('');
      setRfpUploadFileSize(undefined);
      setShowRfpUploadForm(false);
    } catch (err) {
      setRfpUploadError(
        err instanceof Error
          ? `Upload failed: ${err.message}`
          : 'Could not upload the requirements document right now.',
      );
    } finally {
      setRfpUploading(false);
    }
  }

  function handleLocalFilePick(file: File | null) {
    if (!file) return;
    setRfpUploadFilename(file.name);
    setRfpUploadFileSize(file.size);
    if (!rfpUploadTitle.trim()) {
      setRfpUploadTitle(file.name.replace(/\.[^.]+$/, ''));
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setRfpUploadText(reader.result.slice(0, 60000));
      }
    };
    reader.onerror = () => {
      setRfpUploadError('Could not read the selected file. Try a .txt, .md, or paste the requirements text.');
    };
    reader.readAsText(file);
  }

  function clearLocalFilePick() {
    setRfpUploadFilename('');
    setRfpUploadFileSize(undefined);
    setRfpUploadText('');
  }

  const compatibilityPlain = draft.items.length ? toPlainComplianceLabel(solutionValidation.overallStatus) : 'Not checked';
  const complianceRaw = latestCompliance?.overallStatus ?? draft.lastComplianceSummary?.overallStatus;
  const compliancePlain = complianceRaw ? toPlainComplianceLabel(complianceRaw) : 'Not checked';
  const activeGroupsList = useMemo(() => {
    const names = new Set<string>(
      draft.items.map((i) => i.groupName || 'Main Equipment'),
    );
    for (const g of draft.groups) {
      if (BUSINESS_GROUP_PRESETS.includes(g as (typeof BUSINESS_GROUP_PRESETS)[number]) || draft.items.some((i) => i.groupName === g)) {
        names.add(g);
      }
    }
    return Array.from(names);
  }, [draft.items, draft.groups]);

  function toggleCompareId(id: string) {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 3) return [...prev.slice(1), id];
      return [...prev, id];
    });
  }

  const warningCount =
    solutionValidation.checks.filter((c) => c.status !== 'Compatible').length +
    solutionValidation.missingComponents.length;

  const catalogPage = usePaginatedItems(filteredCatalog, 6);
  const needsPage = usePaginatedItems(requirements, 6);

  function handleRemoveProductFromSolution(productId: string) {
    setDraft((prev) => ({
      ...prev,
      items: prev.items.filter((i) => i.productId !== productId),
      updatedAt: new Date().toISOString(),
    }));
  }

  function handleSetProductQuantity(productId: string, nextQty: number) {
    if (nextQty <= 0) {
      handleRemoveProductFromSolution(productId);
      return;
    }
    setDraft((prev) => ({
      ...prev,
      items: prev.items.map((i) =>
        i.productId === productId ? { ...i, quantity: nextQty } : i,
      ),
      updatedAt: new Date().toISOString(),
    }));
  }

  const backToListLabel =
    lockedSourceTab === 'rfp'
      ? 'Back to RFP Solutions'
      : lockedSourceTab === 'tender'
        ? 'Back to Tender Solutions'
        : lockedSourceTab === 'rfq'
          ? 'Back to RFQ Solutions'
          : `Saved (${savedSolutions.length})`;

  const newSolutionLabel =
    lockedSourceTab === 'rfp'
      ? 'New RFP Solution'
      : lockedSourceTab === 'tender'
        ? 'New Tender Solution'
        : lockedSourceTab === 'rfq'
          ? 'New RFQ Solution'
          : 'New Solution';

  return (
    <div className="min-w-0 space-y-3">
      <div hidden={showSavedSolutions && Boolean(lockedSourceTab)} className="rounded-xl border border-line bg-surface px-4 py-4 sm:px-5 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h2 className="text-base font-bold text-ink truncate">
                {draft.title || 'New solution'}
              </h2>
              {draft.items.length > 0 && !isSolutionOutdated && (
                <button
                  type="button"
                  onClick={() => setShowCompatModal(true)}
                  title="Click to view compatibility check details"
                  className="inline-flex cursor-pointer items-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 hover:opacity-85 transition-opacity"
                >
                  <StatusBadge tone={complianceLabelTone(solutionValidation.overallStatus)}>
                    {compatibilityPlain} · View details
                  </StatusBadge>
                </button>
              )}
              {isSolutionOutdated && (
                <StatusBadge tone="warning">Changed — re-check compliance</StatusBadge>
              )}
              {draft.lifecycleState === 'archived' && (
                <StatusBadge tone="neutral">Archived</StatusBadge>
              )}
            </div>
            {step !== 'start' && draft.customerName && (
              <p className="text-xs text-muted">{draft.customerName}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!showSavedSolutions && step !== 'start' && (
              <button
                type="button"
                onClick={() => goToStep('start')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-copy hover:bg-mist whitespace-nowrap"
              >
                <Pencil className="h-3.5 w-3.5" />
                Rename / Details
              </button>
            )}
            {!showSavedSolutions && returnStep && step !== returnStep && (
              <button
                type="button"
                onClick={() => goToStep(returnStep)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-mist whitespace-nowrap"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {returnStep === 'compliance' ? 'Back to Compliance' : 'Back to Review'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowSavedSolutions((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-semibold text-brand hover:bg-mist whitespace-nowrap"
            >
              {lockedSourceTab ? (
                <ArrowLeft className="h-3.5 w-3.5" />
              ) : (
                <FolderOpen className="h-3.5 w-3.5" />
              )}
              {showSavedSolutions ? 'Back to editor' : backToListLabel}
            </button>
            <button
              type="button"
              disabled={savingSolution}
              onClick={onSaveDraft}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50 whitespace-nowrap"
            >
              <Save className="h-3.5 w-3.5" />
              {savingSolution ? 'Saving…' : 'Save solution'}
            </button>
            <button
              onClick={() => { setShowSavedSolutions(false); setReturnStep(null); onNewDraft(); }}
              type="button"
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-mist whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              New
            </button>
          </div>
        </div>

        {!showSavedSolutions && (
        <nav
          aria-label="Solution workspace steps"
          className="flex flex-wrap gap-1 border-t border-line pt-3"
        >
          {visibleWorkflowTabs.map((tab, idx) => {
            const active = tab.id === effectiveStep;
            const badgeCount =
              tab.id === 'requirements'
                ? activeRequirements.length
                : tab.id === 'products'
                  ? draft.items.length
                  : tab.id === 'review'
                    ? warningCount
                    : tab.id === 'documents'
                      ? submissionDocs.length
                      : tab.id === 'submission-review'
                        ? submissionSummary.included - submissionSummary.approved
                        : tab.id === 'download'
                          ? submissionSummary.approved
                          : undefined;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={active ? 'step' : undefined}
                onClick={() => goToStep(tab.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-brand text-white'
                    : 'text-copy hover:bg-mist hover:text-ink'
                }`}
              >
                <span className={`tabular-nums text-[11px] ${active ? 'text-white/80' : 'text-slate-400'}`}>
                  {idx + 1}.
                </span>
                <span>{tab.shortLabel}</span>
                {typeof badgeCount === 'number' && badgeCount > 0 && (
                  <span
                    className={`tabular-nums text-[11px] ${
                      active ? 'text-white/85' : 'text-slate-500'
                    }`}
                  >
                    ({badgeCount})
                  </span>
                )}
              </button>
            );
          })}
        </nav>
        )}
      </div>

      {solutionDraftError && (
        <div role="alert" className="rounded-lg border border-danger/25 bg-danger-soft px-4 py-2.5 text-xs text-danger">
          {solutionDraftError}
        </div>
      )}

      {showSavedSolutions && (
        <SavedSolutionsList
          records={savedSolutions}
          activeSolutionId={draft.id}
          currentUserLabel={currentUserLabel}
          branchNameById={branchNameById}
          inactivityThresholdDays={inactivityThresholdDays}
          lockedSourceTab={lockedSourceTab}
          onNewSolution={() => {
            setShowSavedSolutions(false);
            setReturnStep(null);
            onNewDraft();
          }}
          newSolutionLabel={newSolutionLabel}
          onOpenOpportunities={onOpenOpportunities}
          onOpen={(record, target) => onLoadDraft(record, target)}
          onDuplicate={onDuplicateDraft}
          onArchive={onArchiveDraft}
          onRestore={onRestoreDraft}
          onDelete={onDeleteDraft}
        />
      )}
      <div hidden={showSavedSolutions} className="min-w-0 rounded-xl border border-line bg-surface p-4 sm:p-5 space-y-4">
        {/* Always-visible return banner while editing products/requirements/quantities */}
        {returnStep && step !== returnStep && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand/30 bg-brand-soft/60 px-3.5 py-2 text-xs text-brand-dark">
            <span>
              Editing solution. When done, return directly to{' '}
              <strong>{returnStep === 'compliance' ? 'Compliance Testing' : 'Review'}</strong>.
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => goToStep('compliance')}
                className="inline-flex items-center gap-1 rounded-md border border-brand/40 bg-surface px-2.5 py-1 text-[11px] font-semibold text-brand hover:bg-brand-soft"
              >
                Test Compliance
              </button>
              <button
                type="button"
                onClick={() => goToStep(returnStep)}
                className="inline-flex items-center gap-1 rounded-md bg-brand px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-brand-dark"
              >
                <X className="h-3 w-3" />
                Done Editing
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-ink">{activeStepMeta.title}</h3>
          <div className="flex flex-wrap items-center gap-1.5">
            {isTenderNoQuote ? (
              <StatusBadge tone="info">
                {draft.workflowSourceType === 'tender' || draft.linkedOpportunityId
                  ? 'Live Tender · No Quote'
                  : 'RFP Document · No Quote'}
              </StatusBadge>
            ) : (
              <StatusBadge tone="success">Customer RFQ · ETB Quotation</StatusBadge>
            )}
            {draft.approvalStatus === 'approved' && (
              <StatusBadge tone="success">Approved</StatusBadge>
            )}
            {draft.approvalStatus === 'needs-review' && draft.items.length > 0 && (
              <>
                <StatusBadge tone="warning">Needs Review</StatusBadge>
                {onApproveSolution && effectiveStep === 'compliance' && (
                  <button
                    type="button"
                    onClick={onApproveSolution}
                    disabled={savingToTender}
                    className="inline-flex items-center gap-1 rounded-md bg-success px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-success-dark disabled:opacity-50"
                  >
                    <Check className="h-3 w-3" />
                    Approve Solution
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* STEP 1: START A SOLUTION */}
        {step === 'start' && (
          <div className="space-y-4">
            {/* Compact AI Solution Preparation Card — hands off cleanly to Qelem chat */}
            {(onOpenAiChat || onPrepareWithAi) && (() => {
              const linkedDocIds = draft.supportingDocIds ?? [];
              const linkedDocs = allDocs.filter((d) => linkedDocIds.includes(d.id));
              return (
                <div className="rounded-xl border border-brand/30 bg-brand-soft/45 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="inline-flex items-center gap-1.5 text-xs font-bold text-brand-dark">
                        <Sparkles className="h-4 w-4 text-brand" />
                        Prepare with Qelem
                      </div>
                      <p className="mt-0.5 text-[11px] text-copy">
                        Attach your {isTenderNoQuote ? 'RFP' : 'RFQ'} or describe what your customer needs in Qelem chat — your Checklist and solution will fill automatically.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {onOpenAiChat && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenAiChat(
                              linkedDocs.length > 0
                                ? `Help me build a solution from the attached document(s): ${linkedDocs.map((d) => d.title).join(', ')}.`
                                : `I want to prepare a ${isTenderNoQuote ? 'solution from my RFP document' : 'quotation solution from my customer RFQ'}. Please help me attach or review the document and recommend suitable products.`,
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          Prepare solution with Qelem
                        </button>
                      )}
                      {isTenderNoQuote && onSaveBackToTender && (
                        <button
                          type="button"
                          disabled={savingToTender}
                          onClick={onSaveBackToTender}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-semibold text-brand hover:bg-mist disabled:opacity-50"
                        >
                          <Save className="h-3.5 w-3.5" />
                          {savingToTender ? 'Saving to Tender…' : 'Save Back to Tender'}
                        </button>
                      )}
                    </div>
                  </div>
                  {linkedDocs.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {linkedDocs.map((doc) => (
                        <span
                          key={doc.id}
                          className="inline-flex items-center gap-1.5 rounded-full border border-brand/30 bg-surface px-2.5 py-1 text-[11px] font-medium text-ink"
                        >
                          <FileText className="h-3 w-3 text-brand" />
                          <span>{doc.title}</span>
                          <span className="text-[10px] text-muted">
                            ({doc.extractedRequirements?.length ?? 0} synced)
                          </span>
                          <button
                            type="button"
                            aria-label={`Remove ${doc.title}`}
                            onClick={() =>
                              setDraft((prev) => ({
                                ...prev,
                                supportingDocIds: (prev.supportingDocIds ?? []).filter((id) => id !== doc.id),
                              }))
                            }
                            className="text-muted hover:text-danger"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="solution-title-input" className="text-xs font-semibold text-ink">
                    Solution name
                  </label>
                </div>
                <input
                  id="solution-title-input"
                  type="text"
                  value={draft.title}
                  placeholder="e.g. Head Office Printer Solution"
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      title: e.target.value,
                      updatedAt: new Date().toISOString(),
                    }))
                  }
                  className="w-full rounded-lg border border-edge bg-surface px-3.5 py-2.5 text-sm text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="solution-customer-link" className="text-xs font-semibold text-ink">
                    Select customer or lead
                  </label>
                </div>
                <select
                  id="solution-customer-link"
                  value={
                    linkedIntakeId
                      ? `intake:${linkedIntakeId}`
                      : linkedCustomerId
                        ? `customer:${linkedCustomerId}`
                        : ''
                  }
                  onChange={(e) => {
                    const raw = e.target.value;
                    if (!raw) {
                      setLinkedCustomerId('');
                      setLinkedIntakeId('');
                      return;
                    }
                    if (raw.startsWith('intake:')) {
                      const iid = raw.slice('intake:'.length);
                      setLinkedCustomerId('');
                      setLinkedIntakeId(iid);
                      const match = availableIntakes.find((i) => i.id === iid);
                      if (match) {
                        setDraft((prev) => ({
                          ...prev,
                          customerName: match.companyName,
                          targetBranchId: prev.targetBranchId || match.branchId,
                          requirementsNotes: prev.requirementsNotes || match.requirementsSummary || '',
                          updatedAt: new Date().toISOString(),
                        }));
                      }
                    } else if (raw.startsWith('customer:')) {
                      const cid = raw.slice('customer:'.length);
                      setLinkedIntakeId('');
                      setLinkedCustomerId(cid);
                      const match = customers.find((c) => c.id === cid);
                      if (match) {
                        setDraft((prev) => ({
                          ...prev,
                          customerName: match.name,
                          targetBranchId: prev.targetBranchId || match.branchId,
                          updatedAt: new Date().toISOString(),
                        }));
                      }
                    }
                  }}
                  className="w-full rounded-lg border border-edge bg-surface px-3 py-2.5 text-sm text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                >
                  <option value="">Choose an existing customer or lead…</option>
                  {customers.length > 0 && (
                    <optgroup label={isSynthetic ? 'Demo Customers' : 'Odoo Customers'}>
                      {customers.map((c) => (
                        <option key={c.id} value={`customer:${c.id}`}>
                          {c.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {availableIntakes.length > 0 && (
                    <optgroup label="Leads">
                      {availableIntakes.map((i) => (
                        <option key={i.id} value={`intake:${i.id}`}>
                          {i.companyName}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="solution-customer-name" className="text-xs font-semibold text-ink">
                    Or type customer name
                  </label>
                </div>
                <input
                  id="solution-customer-name"
                  type="text"
                  value={draft.customerName}
                  placeholder="Customer name (optional)"
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      customerName: e.target.value,
                      updatedAt: new Date().toISOString(),
                    }))
                  }
                  className="w-full rounded-lg border border-edge bg-surface px-3 py-2.5 text-sm text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="solution-branch-select" className="text-xs font-semibold text-ink">
                  Delivery branch
                </label>
                <select
                  id="solution-branch-select"
                  value={draft.targetBranchId}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      targetBranchId: e.target.value,
                      updatedAt: new Date().toISOString(),
                    }))
                  }
                  className="w-full rounded-lg border border-edge bg-surface px-3 py-2.5 text-sm text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                >
                  <option value="">Use active branch</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.city} ({b.warehouseCode})
                    </option>
                  ))}
                </select>
              </div>

            </div>
            <details className="rounded-lg border border-line p-3 text-xs">
              <summary className="cursor-pointer font-semibold text-brand">Power and rack checks</summary>
              <div className="mt-3 space-y-2">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={requireBackupPower}
                    onChange={(e) => setRequireBackupPower(e.target.checked)}
                    className="rounded border-edge text-brand"
                  />
                  Check backup power
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={requireRackEnclosure}
                    onChange={(e) => setRequireRackEnclosure(e.target.checked)}
                    className="rounded border-edge text-brand"
                  />
                  Check rack fit
                </label>
              </div>
            </details>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="solution-notes" className="text-xs font-semibold text-ink">
                  Delivery notes (optional)
                </label>
              </div>
              <textarea
                id="solution-notes"
                rows={3}
                value={draft.requirementsNotes}
                placeholder="e.g. Single head office site, replacing older printers, needs installation within 3 weeks."
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    requirementsNotes: e.target.value,
                    updatedAt: new Date().toISOString(),
                  }))
                }
                className="w-full rounded-lg border border-edge bg-surface px-3.5 py-2 text-sm text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
              />
            </div>

          </div>
        )}

        {/* STEP 2: CUSTOMER REQUIREMENTS */}
        {step === 'requirements' && (
          <div className="space-y-4">
            {/* Add manually */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="step2-req-input" className="text-xs font-semibold text-ink">
                  Add a requirement manually
                </label>
                <ProvenanceLabel kind="user-input" />
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  id="step2-req-input"
                  type="text"
                  value={newReqText}
                  onChange={(e) => setNewReqText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addManualRequirement();
                    }
                  }}
                  placeholder="e.g. 12 network laser printers with duplex printing and 2-year warranty"
                  className="flex-1 rounded-lg border border-edge bg-surface px-3.5 py-2 text-sm text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                />
                <div className="flex items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={newReqMandatory}
                      onChange={(e) => setNewReqMandatory(e.target.checked)}
                      className="rounded border-edge text-brand"
                    />
                    Required
                  </label>
                  <button
                    type="button"
                    onClick={addManualRequirement}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add requirement
                  </button>
                </div>
              </div>
            </div>

            {/* Import or upload customer RFP document */}
            <details className="space-y-3 rounded-lg border border-line p-3">
              <summary className="cursor-pointer text-xs font-semibold text-brand">Import from a document</summary>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted">Review imported requirements before confirming them.</p>
                <button
                  type="button"
                  onClick={() => setShowRfpUploadForm((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-semibold text-brand hover:bg-mist"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {showRfpUploadForm ? 'Close upload form' : 'Upload document'}
                </button>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <select
                  aria-label="Choose an uploaded RFP document"
                  value={selectedRfpImportId}
                  onChange={(e) => importRequirementsFromDoc(e.target.value)}
                  className="flex-1 rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink"
                >
                  <option value="">Import requirements from an existing document…</option>
                  {rfpDocs.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title} ({d.extractedRequirements?.length ?? 0} extracted)
                    </option>
                  ))}
                </select>
              </div>

              {showRfpUploadForm && (
                <form
                  onSubmit={(e) => void handleUploadRfpFile(e)}
                  className="space-y-3 rounded-lg bg-canvas p-4"
                >
                  <div className="space-y-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-ink">
                        Document title
                      </label>
                      <input
                        type="text"
                        value={rfpUploadTitle}
                        onChange={(e) => setRfpUploadTitle(e.target.value)}
                        placeholder="e.g. Head Office Print RFP 2026"
                        className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-ink">
                        Load requirements file
                      </label>
                      <FilePickerField
                        accept=".txt,.md,.csv"
                        selectedFilename={rfpUploadFilename}
                        selectedFileSize={rfpUploadFileSize}
                        hint="Supported: TXT, MD, CSV. Or paste requirement clauses below."
                        onFileSelect={(file) => handleLocalFilePick(file)}
                        onClear={clearLocalFilePick}
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-ink">
                      Requirements text
                    </label>
                    <textarea
                      rows={4}
                      value={rfpUploadText}
                      onChange={(e) => setRfpUploadText(e.target.value)}
                      placeholder="Paste customer RFP clauses or requirement bullet points here…"
                      className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowRfpUploadForm(false)}
                      className="rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-slate-700"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={rfpUploading}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {rfpUploading ? 'Uploading…' : 'Save & extract requirements'}
                    </button>
                  </div>
                </form>
              )}

              {rfpUploadError && (
                <div role="alert" className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-xs text-danger">
                  {rfpUploadError}
                </div>
              )}
            </details>

            {/* Requirements Review List */}
            <div className="border-t border-line pt-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-ink">
                  Customer requirements ({activeRequirements.length})
                </h4>
                {needsReviewReqCount > 0 && (
                  <ProvenanceLabel
                    kind="needs-review"
                    detail={`${needsReviewReqCount} waiting for your confirmation`}
                  />
                )}
              </div>

              {requirements.length === 0 ? (
                <div className="rounded-lg border border-dashed border-edge px-4 py-8 text-center text-xs text-slate-500">
                  No requirements added yet.
                </div>
              ) : (
                <div className="divide-y divide-line border-y border-line">
                  {needsPage.pageItems.map((req) => {
                    const isEditing = editingReqId === req.id;
                    return (
                      <div key={req.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                            <span className="font-mono text-[11px] font-semibold text-brand">
                              {req.requirementCode}
                            </span>
                            {req.mandatory && (
                              <span className="text-[11px] font-medium text-danger">Required</span>
                            )}
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            <ProvenanceLabel
                              kind={
                                req.source === 'extracted-document'
                                  ? 'document'
                                  : req.source === 'ai-suggestion'
                                    ? 'ai-suggestion'
                                    : 'user-input'
                              }
                            />
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            {req.reviewStatus === 'confirmed' ? (
                              <ProvenanceLabel kind="verified" detail="Reviewed and confirmed" />
                            ) : req.reviewStatus === 'rejected' ? (
                              <span className="text-[11px] font-medium text-slate-400">Removed from scope</span>
                            ) : (
                              <ProvenanceLabel kind="needs-review" detail="Needs review" />
                            )}
                          </div>

                          {isEditing ? (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <input
                                type="text"
                                value={editingReqText}
                                onChange={(e) => setEditingReqText(e.target.value)}
                                className="flex-1 min-w-[220px] rounded-md border border-edge px-2.5 py-1.5 text-xs"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const cleaned = editingReqText.trim();
                                  if (cleaned) {
                                    setDraft((prev) => ({
                                      ...prev,
                                      requirements: (prev.requirements ?? []).map((r) =>
                                        r.id === req.id
                                          ? {
                                              ...r,
                                              specification: cleaned,
                                              title: cleaned.slice(0, 60),
                                              reviewStatus: 'confirmed',
                                            }
                                          : r,
                                      ),
                                      updatedAt: new Date().toISOString(),
                                    }));
                                  }
                                  setEditingReqId(null);
                                }}
                                className="rounded-md bg-brand px-2.5 py-1.5 text-[11px] font-semibold text-white"
                              >
                                Save &amp; confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingReqId(null)}
                                className="rounded-md border border-edge px-2.5 py-1.5 text-[11px] text-slate-600"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <p
                              className={`text-sm ${
                                req.reviewStatus === 'rejected'
                                  ? 'text-slate-400 line-through'
                                  : 'text-ink'
                              }`}
                            >
                              {req.specification}
                            </p>
                          )}

                          {req.sourceDocumentTitle && (
                            <div className="text-[11px] text-slate-500">
                              Source: {req.sourceDocumentTitle}
                              {req.sourcePage ? `, page ${req.sourcePage}` : ''}
                            </div>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {req.reviewStatus !== 'confirmed' && (
                            <button
                              type="button"
                              onClick={() =>
                                setDraft((prev) => ({
                                  ...prev,
                                  requirements: (prev.requirements ?? []).map((r) =>
                                    r.id === req.id ? { ...r, reviewStatus: 'confirmed' } : r,
                                  ),
                                  updatedAt: new Date().toISOString(),
                                }))
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-success/35 bg-success-soft px-2.5 py-1 text-[11px] font-semibold text-success-dark hover:opacity-90"
                            >
                              <Check className="h-3 w-3" />
                              Confirm
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingReqId(req.id);
                              setEditingReqText(req.specification);
                            }}
                            aria-label={`Edit ${req.requirementCode}`}
                            className="rounded-md border border-line p-1.5 text-slate-600 hover:bg-mist"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDraft((prev) => ({
                                ...prev,
                                requirements: (prev.requirements ?? []).filter((r) => r.id !== req.id),
                                updatedAt: new Date().toISOString(),
                              }))
                            }
                            aria-label={`Remove ${req.requirementCode}`}
                            className="rounded-md border border-line p-1.5 text-slate-500 hover:bg-danger-soft hover:text-danger"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {needsPage.pageCount > 1 && <PaginationControls {...needsPage} onPageChange={needsPage.setPage} label="requirements" />}
            </div>
          </div>
        )}

        {/* STEP 3: UNIFIED PRODUCTS & QUANTITIES */}
        {effectiveStep === 'products' && (
          <div className="space-y-4">
            {/* Solution Cart: uniform aligned table for selected items, quantities, optional grouping, and removal */}
            {draft.items.length > 0 && (
              <div className="rounded-xl border border-brand/25 bg-brand-soft/30 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShoppingCart className="h-4 w-4 text-brand shrink-0" />
                    <h4 className="text-xs font-bold text-ink">
                      Selected products ({draft.items.length} item{draft.items.length === 1 ? '' : 's'} · {totalUnits} unit{totalUnits === 1 ? '' : 's'})
                    </h4>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    {canShowPrices && estimatedSubtotal > 0 && (
                      <span className="text-xs font-bold text-ink tabular-nums">
                        Total: {currencyPrefix}{estimatedSubtotal.toLocaleString()}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          items: [],
                          updatedAt: new Date().toISOString(),
                        }))
                      }
                      className="text-[11px] font-medium text-danger hover:underline"
                    >
                      Clear all
                    </button>
                    <button
                      type="button"
                      onClick={() => goToStep('compliance')}
                      className="inline-flex items-center gap-1 rounded-md bg-brand px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-dark"
                    >
                      Next: Check Compliance
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-lg border border-line bg-surface">
                  <table className="w-full min-w-[600px] text-left text-xs">
                    <thead className="border-b border-line bg-wash text-muted">
                      <tr>
                        <th className="px-3 py-2 font-semibold">Product</th>
                        <th className="px-3 py-2 font-semibold w-24">Type</th>
                        <th className="px-3 py-2 font-semibold w-32 text-center">Qty</th>
                        {canShowPrices && (
                          <th className="px-3 py-2 font-semibold w-28 text-right">Subtotal</th>
                        )}
                        <th className="px-3 py-2 font-semibold w-24 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {draft.items.map((item, idx) => {
                        const p = productById.get(item.productId);
                        const isCatalogMissing = !p;
                        const displayName = p?.name || 'Item not in current catalog';
                        const metaText = p
                          ? [p.sku, p.brand].filter(Boolean).join(' · ')
                          : item.productId;
                        const unitPrice =
                          typeof p?.sellingPrice === 'number' && Number.isFinite(p.sellingPrice)
                            ? p.sellingPrice
                            : 0;
                        const lineTotal = unitPrice * item.quantity;
                        return (
                          <tr
                            key={`${item.productId}_${idx}`}
                            className={`align-middle ${isCatalogMissing ? 'bg-warning-soft/30' : ''}`}
                          >
                            <td className="px-3 py-2.5">
                              <div className="font-semibold text-ink">
                                {displayName}
                              </div>
                              <div className="text-[11px] text-muted">
                                <span className="font-mono">{metaText}</span>
                                {isCatalogMissing && (
                                  <span className="ml-1.5 font-medium text-warning">
                                    — remove or replace from catalog below
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() =>
                                  setDraft((prev) => ({
                                    ...prev,
                                    items: prev.items.map((it, i) =>
                                      i === idx ? { ...it, isOptional: !it.isOptional } : it,
                                    ),
                                    updatedAt: new Date().toISOString(),
                                  }))
                                }
                                className={`text-[11px] font-medium hover:underline ${
                                  item.isOptional ? 'text-muted' : 'text-brand-dark'
                                }`}
                              >
                                {item.isOptional ? 'Optional' : 'Required'}
                              </button>
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="mx-auto inline-flex items-center rounded-md border border-edge bg-wash">
                                <button
                                  type="button"
                                  aria-label={`Decrease quantity for ${p?.sku || item.productId}`}
                                  onClick={() => handleSetProductQuantity(item.productId, item.quantity - 1)}
                                  className="px-1.5 py-1 text-copy hover:bg-mist hover:text-ink rounded-l-md"
                                >
                                  <Minus className="h-3 w-3" />
                                </button>
                                <input
                                  type="number"
                                  min={1}
                                  value={item.quantity}
                                  aria-label={`Quantity for ${p?.sku || item.productId}`}
                                  onChange={(e) => {
                                    const parsed = parseInt(e.target.value, 10);
                                    if (Number.isFinite(parsed) && parsed > 0) {
                                      handleSetProductQuantity(item.productId, parsed);
                                    }
                                  }}
                                  className="w-12 border-x border-edge bg-surface py-0.5 text-center text-xs font-semibold text-ink tabular-nums"
                                />
                                <button
                                  type="button"
                                  aria-label={`Increase quantity for ${p?.sku || item.productId}`}
                                  onClick={() => handleSetProductQuantity(item.productId, item.quantity + 1)}
                                  className="px-1.5 py-1 text-copy hover:bg-mist hover:text-ink rounded-r-md"
                                >
                                  <Plus className="h-3 w-3" />
                                </button>
                              </div>
                            </td>
                            {canShowPrices && (
                              <td className="px-3 py-2.5 text-right font-medium text-ink tabular-nums whitespace-nowrap">
                                {unitPrice > 0 ? `${currencyPrefix}${lineTotal.toLocaleString()}` : '—'}
                              </td>
                            )}
                            <td className="px-3 py-2.5 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleRemoveProductFromSolution(item.productId)}
                                aria-label={`Remove ${p?.name || item.productId} from solution`}
                                className="inline-flex items-center gap-1 rounded-md border border-danger/25 bg-surface px-2 py-1 text-[11px] font-medium text-danger hover:bg-danger-soft"
                              >
                                <Trash2 className="h-3 w-3" />
                                Remove
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {optionalSubtotal > 0 && canShowPrices && (
                  <div className="text-right text-[11px] text-muted tabular-nums">
                    Optional items (excluded from required total): {currencyPrefix}{optionalSubtotal.toLocaleString()}
                  </div>
                )}

                <details className="pt-1">
                  <summary className="cursor-pointer text-[11px] font-medium text-copy hover:text-ink">
                    Optional: Organize items into groups or add notes
                  </summary>
                  <div className="mt-2.5 space-y-2.5 rounded-lg border border-line bg-surface p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            useProductGroups: !useGroups,
                            groups: Array.from(new Set([...BUSINESS_GROUP_PRESETS, ...prev.groups])),
                          }))
                        }
                        className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-wash px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-mist"
                      >
                        <Layers className="h-3 w-3 text-brand" />
                        {useGroups ? 'Switch to simple list' : 'Enable product groups'}
                      </button>
                      {useGroups && (
                        <div className="flex flex-1 min-w-[200px] gap-1.5">
                          <input
                            type="text"
                            value={newGroupName}
                            onChange={(e) => setNewGroupName(e.target.value)}
                            placeholder="New group name (e.g. Floor 2)"
                            className="flex-1 rounded-md border border-edge bg-wash px-2.5 py-1 text-[11px] text-ink"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const trimmed = newGroupName.trim();
                              if (!trimmed) return;
                              setDraft((prev) => ({
                                ...prev,
                                groups: prev.groups.includes(trimmed) ? prev.groups : [...prev.groups, trimmed],
                                groupOrigins: { ...(prev.groupOrigins ?? {}), [trimmed]: 'user-defined' },
                                updatedAt: new Date().toISOString(),
                              }));
                              setNewGroupName('');
                            }}
                            className="rounded-md border border-brand bg-surface px-2.5 py-1 text-[11px] font-semibold text-brand hover:bg-mist"
                          >
                            + Add
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="divide-y divide-line">
                      {draft.items.map((item, idx) => {
                        const p = productById.get(item.productId);
                        return (
                          <div key={`opt_${item.productId}_${idx}`} className="flex flex-wrap items-center gap-2 py-1.5 text-[11px]">
                            <span className="min-w-[160px] flex-1 font-medium text-ink truncate">
                              {p?.name || item.productId}
                            </span>
                            {useGroups && (
                              <select
                                aria-label={`Group for ${p?.sku || item.productId}`}
                                value={item.groupName || draft.groups[0] || BUSINESS_GROUP_PRESETS[0]}
                                onChange={(e) => onMoveItemGroup(idx, e.target.value)}
                                className="rounded border border-edge bg-wash px-2 py-1 text-[11px] text-ink"
                              >
                                {draft.groups.map((g) => (
                                  <option key={g} value={g}>{g}</option>
                                ))}
                              </select>
                            )}
                            <input
                              type="text"
                              value={item.notes || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDraft((prev) => ({
                                  ...prev,
                                  items: prev.items.map((it, i) => (i === idx ? { ...it, notes: val } : it)),
                                  updatedAt: new Date().toISOString(),
                                }));
                              }}
                              placeholder="Optional note (e.g. Reception)"
                              className="w-48 rounded border border-edge bg-wash px-2 py-1 text-[11px] text-ink"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </details>
              </div>
            )}
            {/* Recommendations section */}
            {suggestions.length > 0 && (
              <details className="space-y-3 rounded-lg border border-line p-3">
                <summary className="cursor-pointer text-xs font-semibold text-brand">Suggested products ({suggestions.length})</summary>
                <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        suggestions.forEach((rec) => {
                          onAddProduct(rec.product, rec.suggestedQty, rec.suggestedGroup, {
                            origin: 'ai-suggestion',
                            recommendationReason: rec.why,
                            addressedRequirementCode: rec.requirementCode,
                          });
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Use all suggested ({suggestions.length})
                    </button>
                    <ProvenanceLabel kind="ai-suggestion" detail="AI proposal — editable" />
                </div>

                <div className="divide-y divide-line border-y border-line">
                  {suggestions.map((rec) => (
                    <div
                      key={rec.id}
                      className="flex flex-col gap-3 py-3 md:flex-row md:items-start md:justify-between"
                    >
                      <div className="min-w-0 flex-1 space-y-1 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-ink">{rec.product.name}</span>
                          <span className="font-mono text-[11px] text-slate-500">
                            {rec.product.sku}
                          </span>
                          {rec.requirementCode && (
                            <span className="text-[11px] font-medium text-brand">
                              · Addresses {rec.requirementCode}
                            </span>
                          )}
                        </div>
                        <p className="text-slate-700">
                          <strong>Why suggested:</strong> {rec.why}
                        </p>
                        <p className="text-[11px] text-slate-600">
                          <strong>Supporting source:</strong> {rec.evidence}
                        </p>
                        <p className="text-[11px] text-warning">
                          <strong>Missing or to check:</strong> {rec.missingInfo}{' '}
                          {rec.needsHumanReview ? '· Human review needed.' : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            onAddProduct(rec.product, rec.suggestedQty, rec.suggestedGroup, {
                              origin: 'ai-suggestion',
                              recommendationReason: rec.why,
                              addressedRequirementCode: rec.requirementCode,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark whitespace-nowrap"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add
                        </button>
                        <button
                          type="button"
                          onClick={() => setDismissedRecSkus((prev) => [...prev, rec.product.sku])}
                          className="rounded-lg border border-line px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </details>
            )}

            {/* Inline product detail view if opened */}
            {detailProduct ? (
              <div className="space-y-4">
                <button
                  type="button"
                  onClick={() => setDetailProductId(null)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand hover:underline"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to catalog results
                </button>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between border-b border-line pb-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-base font-bold text-ink">{detailProduct.name}</h4>
                      <span className="font-mono text-xs text-slate-500">{detailProduct.sku}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-600">
                      <span>{detailProduct.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{detailProduct.brand}</span>
                      <span aria-hidden="true">·</span>
                      <ProvenanceLabel kind={isSynthetic ? 'demo-data' : 'odoo-data'} />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onAddProduct(detailProduct, 1, inferBusinessGroup(detailProduct), { origin: 'user' })}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-6 md:grid-cols-2 text-xs">
                  <div className="space-y-2">
                    <h5 className="font-semibold text-ink">Specifications</h5>
                    <dl className="divide-y divide-mist border-y border-line">
                      <div className="flex justify-between py-2 gap-4">
                        <dt className="text-slate-500">Reference unit price</dt>
                        <dd className="font-semibold tabular-nums text-ink">
                          {typeof detailProduct.sellingPrice === 'number' && detailProduct.sellingPrice > 0
                            ? `${currencyPrefix}${detailProduct.sellingPrice.toLocaleString()}`
                            : 'Not available'}
                        </dd>
                      </div>
                      <div className="flex justify-between py-2 gap-4">
                        <dt className="text-slate-500">Warranty</dt>
                        <dd className="text-ink">
                          {detailProduct.warrantyMonths
                            ? `${detailProduct.warrantyMonths} months`
                            : 'Not specified'}
                        </dd>
                      </div>
                      <div className="flex justify-between py-2 gap-4">
                        <dt className="text-slate-500">Power draw</dt>
                        <dd className="text-ink">
                          {(() => {
                            const watts =
                              detailProduct.specifications?.maxPowerWatts ??
                              detailProduct.specifications?.powerRequirementWatts ??
                              detailProduct.specifications?.typicalOperatingWatts;
                            return watts
                              ? `${watts} W (${formatPowerBasisPlain(detailProduct.specifications?.powerBasis || 'unverified-demo')})`
                              : 'Not specified';
                          })()}
                        </dd>
                      </div>
                      <div className="flex justify-between py-2 gap-4">
                        <dt className="text-slate-500">Form factor</dt>
                        <dd className="text-ink">
                          {detailProduct.specifications?.formFactor || 'Not specified'}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div className="space-y-4">
                    <div className="space-y-2">
                      <h5 className="font-semibold text-ink">Linked documents ({detailDocs.length})</h5>
                      {detailDocs.length === 0 ? (
                        <p className="text-slate-500">No linked datasheets or guides found for this product.</p>
                      ) : (
                        <ul className="space-y-1.5">
                          {detailDocs.map(({ doc }) => (
                            <li key={doc.id} className="flex items-center justify-between gap-2">
                              <span className="truncate text-ink">{doc.title}</span>
                              {onOpenDocument && (
                                <button
                                  type="button"
                                  onClick={() => onOpenDocument(doc)}
                                  className="shrink-0 font-semibold text-brand-dark hover:underline"
                                >
                                  Open
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    {detailRelated.length > 0 && (
                      <div className="space-y-1.5">
                        <h5 className="font-semibold text-ink">Compatible accessories &amp; related items</h5>
                        {detailRelated.map((rel) => (
                          <div key={rel.id} className="flex items-center justify-between gap-2 py-1">
                            <span className="truncate text-slate-700">
                              {rel.name} <span className="font-mono text-[11px] text-slate-400">({rel.sku})</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => onAddProduct(rel, 1, inferBusinessGroup(rel), { origin: 'user' })}
                              className="shrink-0 font-semibold text-brand hover:underline"
                            >
                              + Add
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {detailAlternatives.length > 0 && (
                      <div className="space-y-1.5">
                        <h5 className="font-semibold text-ink">Similar alternatives</h5>
                        {detailAlternatives.map((alt) => (
                          <div key={alt.id} className="flex items-center justify-between gap-2 py-1">
                            <span className="truncate text-slate-700">
                              {alt.name} <span className="font-mono text-[11px] text-slate-400">({alt.sku})</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => toggleCompareId(alt.id)}
                              className="shrink-0 text-brand-dark hover:underline"
                            >
                              Compare
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              /* Search & Browse Catalog */
              <div className="space-y-3">
                <div className="text-xs font-semibold text-ink">
                  Browse full product catalog ({products.length})
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                    <input
                      type="search"
                      value={productSearch}
                      onChange={(e) => setProductSearch(e.target.value)}
                      placeholder="Search by product name, brand, or code (SKU)…"
                      className="w-full rounded-lg border border-edge bg-surface py-2 pl-9 pr-3 text-sm text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                    />
                  </div>
                  <select
                    aria-label="Filter by product category"
                    value={productCategory}
                    onChange={(e) => setProductCategory(e.target.value as ProductCategory | 'ALL')}
                    className="rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-medium text-ink"
                  >
                    <option value="ALL">All categories ({products.length})</option>
                    {PRODUCT_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                {filteredCatalog.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-edge px-4 py-8 text-center text-xs text-slate-500">
                    No products matched your search. Try a broader term or switch category back to All.
                  </div>
                ) : (
                  <div className="overflow-x-auto border-y border-line">
                    <table className="solution-table w-full min-w-[680px] text-left text-xs">
                      <thead>
                        <tr className="bg-mist text-ink">
                          <th className="px-3 py-2.5 font-semibold">Product</th>
                          <th className="px-3 py-2.5 font-semibold">Category</th>
                          <th className="px-3 py-2.5 font-semibold">Stock</th>
                          {canShowPrices && (
                            <th className="px-3 py-2.5 font-semibold text-right">Ref. price</th>
                          )}
                          <th className="px-3 py-2.5 font-semibold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line bg-surface">
                        {catalogPage.pageItems.map((p) => {
                          const stock = getProductStockSummary(p, inventory, draft.targetBranchId || branchFilter);
                          const inSolutionQty = draft.items
                            .filter((i) => i.productId === p.id)
                            .reduce((s, i) => s + i.quantity, 0);
                          const inCompare = compareIds.includes(p.id);
                          return (
                            <tr key={p.id} className="hover:bg-wash">
                              <td className="px-3 py-2.5">
                                <button
                                  type="button"
                                  onClick={() => setDetailProductId(p.id)}
                                  className="text-left font-semibold text-ink hover:text-brand-dark hover:underline"
                                >
                                  {p.name}
                                </button>
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                                  <span className="font-mono">{p.sku}</span>
                                  <span aria-hidden="true">·</span>
                                  <span>{p.brand}</span>
                                  {inSolutionQty > 0 && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="font-semibold text-brand-dark">
                                        In solution ({inSolutionQty})
                                      </span>
                                    </>
                                  )}
                                </div>
                              </td>
                              <td data-label="Category" className="px-3 py-2.5 text-slate-600">{p.category}</td>
                              <td data-label="Stock" className="px-3 py-2.5 whitespace-nowrap">
                                <span
                                  className={`font-medium ${
                                    stock.stockStatus === 'In Stock'
                                      ? 'text-success-dark'
                                      : stock.stockStatus === 'Low Stock'
                                        ? 'text-warning'
                                        : 'text-slate-500'
                                  }`}
                                >
                                  {stock.stockStatus === 'No Inventory Record'
                                    ? 'Not listed'
                                    : `${stock.stockStatus} (${stock.netAvailableQty})`}
                                </span>
                              </td>
                              {canShowPrices && (
                                <td data-label="Price" className="px-3 py-2.5 text-right tabular-nums font-medium text-ink">
                                  {typeof p.sellingPrice === 'number' && p.sellingPrice > 0
                                    ? `${currencyPrefix}${p.sellingPrice.toLocaleString()}`
                                    : 'Unavailable'}
                                </td>
                              )}
                              <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-1.5">
                                <button
                                  type="button"
                                  onClick={() => toggleCompareId(p.id)}
                                  className={`rounded-md border px-2 py-1 text-[11px] font-medium ${
                                    inCompare
                                      ? 'border-brand bg-brand-soft text-brand'
                                      : 'border-edge bg-surface text-copy hover:bg-mist'
                                  }`}
                                >
                                  {inCompare ? 'Comparing' : 'Compare'}
                                </button>
                                {inSolutionQty > 0 ? (
                                  <>
                                    <button
                                      type="button"
                                      title="Add one more to solution cart"
                                      onClick={() => onAddProduct(p, 1, inferBusinessGroup(p), { origin: 'user' })}
                                      className="inline-flex items-center gap-1 rounded-md border border-brand/40 bg-brand-soft px-2 py-1 text-[11px] font-semibold text-brand hover:bg-brand-line whitespace-nowrap"
                                    >
                                      <Plus className="h-3 w-3" />
                                      +1 ({inSolutionQty})
                                    </button>
                                    <button
                                      type="button"
                                      title="Remove from solution cart"
                                      onClick={() => handleRemoveProductFromSolution(p.id)}
                                      className="inline-flex items-center gap-1 rounded-md border border-danger/25 bg-surface px-2 py-1 text-[11px] font-semibold text-danger hover:bg-danger-soft whitespace-nowrap"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                      Remove
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    title="Add to solution cart"
                                    onClick={() => onAddProduct(p, 1, inferBusinessGroup(p), { origin: 'user' })}
                                    className="inline-flex items-center gap-1 rounded-md bg-brand px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-brand-dark whitespace-nowrap"
                                  >
                                    <Plus className="h-3 w-3" />
                                    Add
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {catalogPage.pageCount > 1 && <PaginationControls {...catalogPage} onPageChange={catalogPage.setPage} label="products" />}
              </div>
            )}

            {/* Inline Comparison Table */}
            {compareProducts.length >= 2 && (
              <div className="space-y-2 border-t border-line pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="flex items-center gap-1.5 text-xs font-bold text-ink">
                    <ArrowLeftRight className="h-3.5 w-3.5 text-brand" />
                    Side-by-side comparison ({compareProducts.length})
                  </h4>
                  <button
                    type="button"
                    onClick={() => setCompareIds([])}
                    className="text-[11px] text-slate-500 hover:text-slate-800"
                  >
                    Clear comparison
                  </button>
                </div>
                <div className="overflow-x-auto border-y border-line">
                  <table className="w-full min-w-[540px] text-left text-xs">
                    <thead>
                      <tr className="bg-mist">
                        <th className="px-3 py-2 font-semibold text-ink">Feature</th>
                        {compareProducts.map((cp) => (
                          <th key={cp.id} className="px-3 py-2 font-semibold text-ink">
                            {cp.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line bg-surface">
                      {compareResult.rows.map((row) => (
                        <tr key={row.attribute} className={row.differs ? 'bg-danger-soft' : ''}>
                          <td className="px-3 py-2 font-medium text-slate-600">{row.attribute}</td>
                          {row.values.map((val) => (
                            <td
                              key={`${row.attribute}_${val.sku}`}
                              className={`px-3 py-2 ${val.available ? 'text-ink' : 'italic text-slate-400'}`}
                            >
                              {val.available ? val.value : 'Not listed'}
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

        {/* Quantities & optional groups are now merged into Products above */}

        {/* STEP 5: TECHNICAL COMPLIANCE REVIEW */}
        {step === 'compliance' && (
          <div className="space-y-4">
            <MultiProductCompliancePanel
              solutionId={draft.id}
              solutionTitle={draft.title}
              customerName={draft.customerName}
              linkedCustomerId={linkedCustomerId || undefined}
              linkedIntakeId={linkedIntakeId || undefined}
              branchId={draft.targetBranchId || branchFilter}
              items={draft.items.map((item) => ({ productId: item.productId, quantity: item.quantity }))}
              knowledgeDocs={allDocs}
              requireBackupPower={requireBackupPower}
              requireRackEnclosure={requireRackEnclosure}
              requirementsNotes={draft.requirementsNotes}
              initialRequirements={draft.requirements}
              isOutdated={isComplianceOutdated}
              canReviewSignOff={Boolean(
                perms.approveQuotations || perms.manageUsersAndIntegrations || perms.createQuotations,
              )}
              onAssessmentUpdated={onComplianceUpdated}
              onRequirementsChange={(nextReqs) =>
                setDraft((prev) => ({
                  ...prev,
                  requirements: nextReqs,
                  updatedAt: new Date().toISOString(),
                }))
              }
              onOpenDocument={onOpenDocument}
            />

            {/* Progressive disclosure for detailed compatibility, power, rack & dependencies */}
            {draft.items.length > 0 ? (
            <div className="border-t border-line pt-4 space-y-4">
              <button
                type="button"
                onClick={() => setShowTechnicalDetails((v) => !v)}
                className="flex w-full items-center justify-between gap-2 text-left text-xs font-semibold text-brand hover:underline"
              >
                <span>
                  Product compatibility check: <strong>{compatibilityPlain}</strong> —{' '}
                  {showTechnicalDetails ? 'Hide technical details' : 'Show details'}
                </span>
                {showTechnicalDetails ? (
                  <ChevronUp className="h-4 w-4 shrink-0" />
                ) : (
                  <ChevronDown className="h-4 w-4 shrink-0" />
                )}
              </button>

              {showTechnicalDetails && (
                <div className="space-y-5 pt-1 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg bg-canvas px-4 py-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 font-semibold text-ink">
                        <StatusBadge tone={complianceLabelTone(solutionValidation.overallStatus)}>
                          {compatibilityPlain}
                        </StatusBadge>
                        <span>Automatic compatibility check</span>
                      </div>
                      <p className="text-slate-700">{solutionValidation.summary}</p>
                    </div>
                    <button
                      type="button"
                      disabled={draft.items.length === 0}
                      onClick={onExplainValidationWithAi}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-semibold text-brand hover:bg-mist disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Explain with AMU
                    </button>
                  </div>

                  {/* Power summary */}
                  <div className="space-y-2">
                    <h4 className="font-bold text-ink">Electrical power &amp; backup summary</h4>
                    <p className="text-slate-600">{solutionValidation.powerSummary.backupPowerAssessment}</p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 tabular-nums border-y border-line py-3">
                      <div>
                        <div className="text-[11px] text-slate-500">Known power total</div>
                        <div className="font-semibold text-ink">
                          {solutionValidation.powerSummary.totalLoadWatts === null
                            ? 'Not available'
                            : `${solutionValidation.powerSummary.totalLoadWatts.toLocaleString()} W`}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Selected backup UPS capacity</div>
                        <div className="font-semibold text-ink">
                          {solutionValidation.powerSummary.upsCapacityWatts > 0
                            ? `${solutionValidation.powerSummary.upsCapacityWatts.toLocaleString()} W`
                            : 'No UPS selected'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Spare capacity</div>
                        <div className="font-semibold text-ink">
                          {solutionValidation.powerSummary.upsHeadroomWatts === null
                            ? 'Not calculated'
                            : `${solutionValidation.powerSummary.upsHeadroomWatts.toLocaleString()} W`}
                        </div>
                      </div>
                    </div>

                    {solutionValidation.powerSummary.perProductBreakdown.length > 0 && (
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[560px] text-left text-[11px]">
                          <thead>
                            <tr className="border-b border-line text-slate-600">
                              <th className="py-2 pr-3 font-semibold">Product</th>
                              <th className="py-2 pr-3 font-semibold">Calculation</th>
                              <th className="py-2 pr-3 font-semibold">Total</th>
                              <th className="py-2 font-semibold">Source</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-mist">
                            {solutionValidation.powerSummary.perProductBreakdown.map((row) => (
                              <tr key={row.sku}>
                                <td className="py-2 pr-3 font-medium text-ink">
                                  {row.name} ({row.sku})
                                </td>
                                <td className="py-2 pr-3 tabular-nums">
                                  {row.perUnitWatts === null
                                    ? `${row.quantity} × not listed`
                                    : `${row.quantity} × ${row.perUnitWatts} W`}
                                </td>
                                <td className="py-2 pr-3 font-semibold tabular-nums">
                                  {row.lineWatts === null ? 'Unknown' : `${row.lineWatts.toLocaleString()} W`}
                                </td>
                                <td className="py-2 text-slate-600">
                                  {formatPowerBasisPlain(row.powerType)} · {row.sourceNote}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Rack fit */}
                  <div className="space-y-1">
                    <h4 className="font-bold text-ink">Rack cabinet fit</h4>
                    <p className="text-slate-600">
                      {!solutionValidation.rackSummary.applicable
                        ? 'Not applicable — none of the selected products need rack mounting.'
                        : `${solutionValidation.rackSummary.requiredRackUnits}U required${
                            solutionValidation.rackSummary.availableCabinetUnits > 0
                              ? ` out of ${solutionValidation.rackSummary.availableCabinetUnits}U available`
                              : ' (no cabinet selected)'
                          }. ${solutionValidation.rackSummary.statusNote}`}
                    </p>
                  </div>

                  {/* Missing dependencies */}
                  {solutionValidation.missingComponents.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="font-bold text-ink">
                        Related accessories &amp; consumables to check ({solutionValidation.missingComponents.length})
                      </h4>
                      <div className="divide-y divide-line border-y border-line">
                        {solutionValidation.missingComponents.map((miss, idx) => {
                          const matched = miss.sku ? products.find((p) => p.sku === miss.sku) : undefined;
                          return (
                            <div
                              key={`${miss.requiredBySku}_${miss.sku ?? idx}`}
                              className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                            >
                              <div className="space-y-0.5">
                                <div className="font-semibold text-ink">
                                  {miss.sku ? `${miss.sku} — ` : ''}{miss.name}{' '}
                                  <span className="font-normal text-slate-500">
                                    · {formatDependencyPlain(miss.classification)}
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-600">{miss.reason}</p>
                              </div>
                              {matched && (
                                <button
                                  type="button"
                                  onClick={() => onAddProduct(matched, 1, inferBusinessGroup(matched), { origin: 'user' })}
                                  className="shrink-0 rounded-md border border-brand px-2.5 py-1 text-[11px] font-semibold text-brand hover:bg-mist"
                                >
                                  + Add
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Swap alternatives */}
                  {solutionValidation.suggestedAlternatives.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="font-bold text-ink">Alternative products</h4>
                      {solutionValidation.suggestedAlternatives.map((grp) => (
                        <div key={grp.forSku} className="space-y-1">
                          <div className="text-slate-600">
                            For <strong>{grp.forSku}</strong>: {grp.reason}
                          </div>
                          {grp.alternatives.map((alt) => (
                            <div key={alt.id} className="flex items-center justify-between py-1">
                              <span>
                                <strong>{alt.name}</strong> ({alt.sku})
                              </span>
                              <button
                                type="button"
                                onClick={() => onSwapProduct(grp.forSku, alt)}
                                className="font-semibold text-brand-dark hover:underline"
                              >
                                Replace
                              </button>
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* 4 clarifying questions */}
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="font-bold text-ink">
                        Questions to clarify with the customer
                      </h4>
                      <ProvenanceLabel kind="ai-suggestion" />
                    </div>
                    <ol className="list-decimal space-y-1 pl-5 text-slate-700">
                      {clarifyingQuestions.map((q, idx) => (
                        <li key={idx}>{q.replace(/\*\*/g, '')}</li>
                      ))}
                    </ol>
                  </div>
                </div>
              )}
            </div>
            ) : (
              <button type="button" className="text-xs font-semibold text-brand hover:underline" onClick={() => setStep('products')}>
                Choose products
              </button>
            )}
          </div>
        )}

        {/* STEPS 6, 7, 8 (RFP & TENDER): SUBMISSION DOCUMENTS PIPELINE */}
        {isTenderNoQuote &&
          (effectiveStep === 'documents' ||
            effectiveStep === 'submission-review' ||
            effectiveStep === 'download') && (
            <SubmissionDocumentsPanel
              mode={
                effectiveStep === 'documents'
                  ? 'generate'
                  : effectiveStep === 'submission-review'
                    ? 'review'
                    : 'download'
              }
              draft={draft}
              setDraft={setDraft}
              products={products}
              supportingDocs={solutionSupportingDocs}
              solutionValidation={solutionValidation}
              complianceStatus={compliancePlain}
              compatibilityStatus={compatibilityPlain}
              branchId={draft.targetBranchId || branchFilter}
              currentUserLabel={currentUserLabel}
              isSynthetic={isSynthetic}
              perms={perms}
              onGoToStep={(target) => goToStep(target)}
              onSaveDraft={onSaveDraft}
              savingSolution={savingSolution}
              onApproveSolution={onApproveSolution}
              onSaveBackToTender={onSaveBackToTender}
              savingToTender={savingToTender}
            />
          )}

        {/* STEP 6: REVIEW THE SOLUTION (STANDARD QUOTE WORKFLOW) */}
        {!isTenderNoQuote && effectiveStep === 'review' && (
          <div className="space-y-4">
            {/* AI Preparation Summary + Edit / Approve / Next-Action Bar */}
            {(draft.aiPreparationSummary || onApproveSolution || isTenderNoQuote) && (
              <div className="rounded-xl border border-brand/30 bg-brand-soft/45 p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-brand-dark">
                        <Sparkles className="h-3.5 w-3.5 text-brand" />
                        {draft.aiPreparationMode === 'gemini-live'
                          ? 'AI-Prepared Solution (Gemini)'
                          : draft.aiPreparationMode === 'deterministic-fallback'
                            ? 'AI-Prepared Solution (Catalog Match)'
                            : 'Solution Review & Approval'}
                      </span>
                      <StatusBadge tone={draft.approvalStatus === 'approved' ? 'success' : 'warning'}>
                        {draft.approvalStatus === 'approved' ? 'Approved' : 'Needs Review'}
                      </StatusBadge>
                      {isTenderNoQuote && (
                        <StatusBadge tone="neutral">
                          {isRfpBid ? 'RFP · Bid Doc Only (No Quotation)' : 'Tender · Documented Only (No Quotation)'}
                        </StatusBadge>
                      )}
                    </div>
                    {draft.aiPreparationSummary && (
                      <p className="text-xs text-copy">{draft.aiPreparationSummary}</p>
                    )}
                    {draft.aiMissingInfo && draft.aiMissingInfo.length > 0 && (
                      <p className="text-[11px] text-warning">
                        <strong>Check before approval:</strong> {draft.aiMissingInfo.join(' · ')}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => goToStep('products', 'review')}
                      className="inline-flex items-center gap-1 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-mist"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit Products
                    </button>
                    {onApproveSolution && draft.approvalStatus !== 'approved' && (
                      <button
                        type="button"
                        onClick={onApproveSolution}
                        disabled={draft.items.length === 0 || savingToTender}
                        className="inline-flex items-center gap-1 rounded-lg bg-success px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-success-dark disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Approve Solution
                      </button>
                    )}
                    {isTenderNoQuote && onSaveBackToTender && (
                      <button
                        type="button"
                        onClick={onSaveBackToTender}
                        disabled={savingToTender}
                        className="inline-flex items-center gap-1 rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingToTender ? 'Saving to Tender…' : 'Save Back to Tender'}
                      </button>
                    )}
                    {isRfpBid && (
                      <button
                        type="button"
                        onClick={onDownloadMarkdown}
                        className="inline-flex items-center gap-1 rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Export Bid Report
                      </button>
                    )}
                    {!isTenderNoQuote && perms.createQuotations && onPrepareQuotation && (
                      <button
                        type="button"
                        onClick={onPrepareQuotation}
                        disabled={draft.items.length === 0}
                        className="inline-flex items-center gap-1 rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
                      >
                        Continue to Quotation
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            <dl className="grid grid-cols-2 gap-4 border-b border-line pb-5 text-xs sm:grid-cols-4 tabular-nums">
              <div>
                <dt className="text-slate-500">Customer requirements</dt>
                <dd className="mt-1 text-lg font-bold text-ink">{activeRequirements.length}</dd>
                {needsReviewReqCount > 0 && (
                  <dd className="text-[11px] text-warning">{needsReviewReqCount} needs review</dd>
                )}
              </div>
              <div>
                <dt className="text-slate-500">Selected products</dt>
                <dd className="mt-1 text-lg font-bold text-ink">{draft.items.length}</dd>
                <dd className="text-[11px] text-slate-500">{totalUnits} total unit(s)</dd>
              </div>
              <div>
                <dt className="text-slate-500">Compliance status</dt>
                <dd className="mt-1 text-sm font-bold text-ink">{compliancePlain}</dd>
                <dd className="text-[11px] text-slate-500">Compatibility: {compatibilityPlain}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Total (ETB)</dt>
                <dd className="mt-1 text-lg font-bold text-ink">
                  {estimatedSubtotal > 0 ? `${currencyPrefix}${estimatedSubtotal.toLocaleString()}` : 'Not available'}
                </dd>
                <dd className="text-[11px] text-slate-500">
                  {isSynthetic ? 'Sample demo pricing' : 'Reference catalog pricing'}
                </dd>
              </div>
            </dl>

            {/* Warnings & missing information */}
            {(isSolutionOutdated || solutionValidation.overallStatus !== 'Compatible' || needsReviewReqCount > 0) && (
              <div className="space-y-1.5 rounded-lg border border-danger/35 bg-danger-soft px-4 py-3 text-xs text-danger">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-bold">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    {isTenderNoQuote
                      ? 'Items to check before finalizing bid documentation'
                      : 'Items to check before preparing a quotation'}
                  </div>
                  {solutionValidation.overallStatus === 'Incompatible' && (
                    <button
                      type="button"
                      onClick={() => goToStep('products', 'review')}
                      className="rounded-md border border-danger/40 bg-surface px-2.5 py-1 text-[11px] font-semibold text-danger hover:bg-danger-soft"
                    >
                      Fix in Products
                    </button>
                  )}
                </div>
                <ul className="list-disc space-y-0.5 pl-5">
                  {isSolutionOutdated && (
                    <li>Products or settings changed after the last compliance check. Re-run Step 5.</li>
                  )}
                  {needsReviewReqCount > 0 && (
                    <li>{needsReviewReqCount} requirement(s) in the Checklist are not yet confirmed.</li>
                  )}
                  {solutionValidation.checks
                    .filter((c) => c.status === 'Incompatible')
                    .map((c) => {
                      const plain = humanizeCompatCheck(c, compatNameBySku);
                      return (
                        <li key={c.id}>
                          <strong>{plain.title}:</strong> {plain.detail}
                        </li>
                      );
                    })}
                  {solutionValidation.overallStatus !== 'Compatible' &&
                    !solutionValidation.checks.some((c) => c.status === 'Incompatible') && (
                      <li>Compatibility status is &ldquo;{compatibilityPlain}&rdquo;. {solutionValidation.summary}</li>
                    )}
                </ul>
              </div>
            )}

            {/* Selected products summary */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-ink">
                Selected products {useGroups ? `(organized into ${activeGroupsList.length} group(s))` : ''}
              </h4>
              {draft.items.length === 0 ? (
                <p className="text-xs text-slate-500">No products selected yet.</p>
              ) : (
                <div className="divide-y divide-line border-y border-line text-xs">
                  {draft.items.map((item, idx) => {
                    const p = productById.get(item.productId);
                    if (!p) return null;
                    return (
                      <div key={`${item.productId}_${idx}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                        <div>
                          <span className="font-semibold text-ink">{p.name}</span>{' '}
                          <span className="font-mono text-[11px] text-slate-500">({p.sku})</span>
                          {useGroups && (
                            <span className="ml-2 text-[11px] text-slate-500">
                              · {item.groupName || 'Main Equipment'}
                            </span>
                          )}
                          {item.isOptional && (
                            <span className="ml-2 text-[11px] font-medium text-warning">· Optional</span>
                          )}
                        </div>
                        <div className="tabular-nums text-slate-700">
                          <strong>{item.quantity}</strong> unit(s)
                          {typeof p.sellingPrice === 'number' && p.sellingPrice > 0 && (
                            <span className="ml-3 font-semibold text-ink">
                              {currencyPrefix}
                              {(p.sellingPrice * item.quantity).toLocaleString()}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Supporting Documents */}
            <details className="space-y-2">
              <summary className="cursor-pointer text-xs font-semibold text-brand">
                Supporting documents ({solutionSupportingDocs.length})
              </summary>
              {solutionSupportingDocs.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No indexed datasheets match the selected products yet. Verify specifications manually.
                </p>
              ) : (
                <ul className="divide-y divide-mist border-y border-line text-xs">
                  {solutionSupportingDocs.map(({ doc, matchReason }) => (
                    <li key={doc.id} className="flex items-center justify-between gap-2 py-2">
                      <div>
                        <span className="font-medium text-ink">{doc.title}</span>
                        <span className="ml-2 text-[11px] text-slate-500">
                          {doc.category} · {matchReason}
                        </span>
                      </div>
                      {onOpenDocument && (
                        <button
                          type="button"
                          onClick={() => onOpenDocument(doc)}
                          className="font-semibold text-brand-dark hover:underline"
                        >
                          Open
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </details>

            {/* Export Actions */}
            <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
              <button
                type="button"
                onClick={onDownloadMarkdown}
                className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-semibold text-brand hover:bg-mist"
              >
                <Download className="h-3.5 w-3.5" />
                {ACTIONS.exportSolutionReport}
              </button>
              <button
                type="button"
                onClick={onCopyMarkdown}
                className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-medium text-slate-700 hover:bg-mist"
              >
                <ClipboardCopy className="h-3.5 w-3.5" />
                Copy summary
              </button>
              <button
                type="button"
                onClick={() => setShowMarkdownPreview((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-medium text-slate-700 hover:bg-mist"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                {showMarkdownPreview ? 'Hide text preview' : 'Preview summary text'}
              </button>
              {copyFeedback && (
                <span className="text-xs font-medium text-brand-dark">{copyFeedback}</span>
              )}
            </div>

            {showMarkdownPreview && (
              <pre className="max-h-72 overflow-x-auto whitespace-pre-wrap rounded-lg border border-line bg-canvas p-3 text-[11px] text-slate-800">
                {advisoryMarkdown}
              </pre>
            )}
          </div>
        )}

        {/* STEP 7: PREPARE QUOTATION */}
        {step === 'quotation' && (
          <div className="space-y-5">
            {isTenderNoQuote ? (
              <div className="rounded-xl border border-brand/30 bg-brand-soft/45 p-5 space-y-3 text-xs">
                <div className="font-bold text-brand-dark">
                  {isRfpBid
                    ? 'RFP solutions follow the checklist & bid document workflow — no quotation is generated.'
                    : 'Tender solutions are documented only — no quotation is generated.'}
                </div>
                <p className="text-copy">
                  {isRfpBid
                    ? 'Review the extracted RFP Checklist, verify compliance, and export your bid/solution report instead of creating an AMU quotation draft.'
                    : 'Save this solution back to the tender record in Opportunities so it stays attached in a noticeable place without creating an AMU quotation draft.'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {onSaveBackToTender && (
                    <button
                      type="button"
                      disabled={savingToTender}
                      onClick={onSaveBackToTender}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {savingToTender ? 'Saving to Tender…' : 'Save Back to Tender'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onDownloadMarkdown}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-4 py-2 text-xs font-semibold text-brand hover:bg-mist"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export Bid / Solution Report
                  </button>
                </div>
              </div>
            ) : (
              <>
                <p className="text-xs text-muted">Your selections will open in Quotations. Nothing is sent to the customer.</p>

            <dl className="grid grid-cols-1 gap-4 border-y border-line py-4 text-xs sm:grid-cols-3 tabular-nums">
              <div>
                <dt className="text-slate-500">Customer</dt>
                <dd className="mt-0.5 font-semibold text-ink">
                  {draft.customerName || 'Choose in quotation form'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Products to carry over</dt>
                <dd className="mt-0.5 font-semibold text-ink">
                  {draft.items.length} line(s) · {totalUnits} unit(s)
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Total (required items)</dt>
                <dd className="mt-0.5 font-semibold text-ink">
                  {estimatedSubtotal > 0 ? `${currencyPrefix}${estimatedSubtotal.toLocaleString()}` : 'Confirm in quotation'}
                </dd>
              </div>
            </dl>

            <div className="flex flex-wrap items-center gap-3">
              {perms.createQuotations && onPrepareQuotation ? (
                <button
                  type="button"
                  disabled={draft.items.length === 0}
                  onClick={onPrepareQuotation}
                  className="inline-flex items-center gap-2 rounded-lg bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
                >
                  Continue to quotations
                  <ArrowRight className="h-4 w-4" />
                </button>
              ) : (
                <p className="text-xs text-warning">
                  Your current role does not have permission to prepare quotation drafts.
                </p>
              )}
              <button
                type="button"
                onClick={onSaveDraft}
                disabled={savingSolution}
                className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-4 py-2.5 text-xs font-semibold text-brand hover:bg-mist disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                Save solution
              </button>
            </div>
            {draft.items.length === 0 && (
              <p className="text-xs text-warning">
                Add at least one product in Step 3 before preparing a quotation draft.
              </p>
            )}
              </>
            )}
          </div>
        )}

        {/* Footer step navigation */}
        <div className="flex items-center justify-between border-t border-line pt-4">
          {prevStep ? (
            <button
              type="button"
              onClick={() => goToStep(prevStep.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3.5 py-2 text-xs font-medium text-brand hover:bg-mist"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back
            </button>
          ) : (
            <span />
          )}
          {nextStep ? (
            <button
              type="button"
              onClick={() => goToStep(nextStep.id)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
            >
              Next &middot; {nextStep.shortLabel}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Compatibility Details Pop-Up Modal */}
      {showCompatModal && (() => {
        const nameBySku = compatNameBySku;
        const fixChecks = solutionValidation.checks.filter((c) => c.status === 'Incompatible');
        const verifyChecks = solutionValidation.checks.filter(
          (c) => c.status !== 'Compatible' && c.status !== 'Incompatible',
        );
        const passingChecks = solutionValidation.checks.filter((c) => c.status === 'Compatible');
        const summaryLine = (() => {
          const parts: string[] = [];
          if (fixChecks.length > 0) {
            parts.push(`${fixChecks.length} item${fixChecks.length === 1 ? '' : 's'} to fix`);
          }
          if (verifyChecks.length > 0) {
            parts.push(`${verifyChecks.length} quick check${verifyChecks.length === 1 ? '' : 's'}`);
          }
          if (parts.length === 0) {
            return 'Everything looks good — no conflicts found between your selected products.';
          }
          return `${parts.join(' and ')} before sending this to the customer.`;
        })();

        const renderCheckCard = (
          check: CompatibilityCheckResult,
          variant: 'fix' | 'verify',
        ) => {
          const plain = humanizeCompatCheck(check, nameBySku);
          const isFix = variant === 'fix';
          return (
            <li
              key={check.id}
              className={`rounded-xl border border-line bg-surface p-3.5 pl-4 border-l-4 ${
                isFix ? 'border-l-danger' : 'border-l-warning'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h5 className="text-[13px] font-semibold text-ink">{plain.title}</h5>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    isFix
                      ? 'bg-danger-soft text-danger'
                      : 'bg-warning-soft text-warning'
                  }`}
                >
                  {isFix ? 'Fix before quoting' : 'Quick check'}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-copy">{plain.detail}</p>
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                <span className="font-medium text-slate-500">{plain.category}</span>
                {check.affectedSkus.length > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    {check.affectedSkus.map((sku) => (
                      <span
                        key={sku}
                        className="rounded-md border border-line bg-wash px-1.5 py-0.5 text-[10px] text-copy"
                        title={sku}
                      >
                        {nameBySku.get(sku) || sku}
                      </span>
                    ))}
                  </>
                )}
              </div>
            </li>
          );
        };

        return (
          <div
            className="amu-overlay fixed inset-0 z-50 flex items-center justify-center p-4"
            onClick={() => setShowCompatModal(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Compatibility check details"
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
            >
              {/* Header */}
              <div className="flex items-start justify-between gap-3 border-b border-line bg-surface px-5 py-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[15px] font-bold text-ink">Product Compatibility</h3>
                    <StatusBadge tone={complianceLabelTone(solutionValidation.overallStatus)}>
                      {compatibilityPlain}
                    </StatusBadge>
                  </div>
                  <p className="text-xs text-muted">{summaryLine}</p>
                </div>
                <button
                  type="button"
                  aria-label="Close compatibility details"
                  onClick={() => setShowCompatModal(false)}
                  className="rounded-lg p-1.5 text-muted hover:bg-wash hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Body */}
              <div className="flex-1 space-y-5 overflow-y-auto bg-wash/40 px-5 py-4">
                <p className="text-[11px] text-muted">
                  These checks look at how your selected products work together — they are separate from the RFP/RFQ Checklist.
                </p>

                {fixChecks.length > 0 && (
                  <section className="space-y-2">
                    <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-danger">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Must fix ({fixChecks.length})
                    </h4>
                    <ul className="space-y-2.5">
                      {fixChecks.map((check) => renderCheckCard(check, 'fix'))}
                    </ul>
                  </section>
                )}

                {verifyChecks.length > 0 && (
                  <section className="space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600">
                      Items to double-check ({verifyChecks.length})
                    </h4>
                    <ul className="space-y-2.5">
                      {verifyChecks.map((check) => renderCheckCard(check, 'verify'))}
                    </ul>
                  </section>
                )}

                {fixChecks.length === 0 && verifyChecks.length === 0 && (
                  <div className="flex items-center gap-2 rounded-xl border border-success/30 bg-success-soft px-4 py-3 text-xs font-medium text-success-dark">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    All product checks passed with no issues found.
                  </div>
                )}

                {solutionValidation.missingComponents.length > 0 && (
                  <section className="space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600">
                      Suggested add-ons ({solutionValidation.missingComponents.length})
                    </h4>
                    <ul className="space-y-2">
                      {solutionValidation.missingComponents.map((miss, idx) => {
                        const plainMiss = humanizeMissingComponent(miss, nameBySku);
                        return (
                          <li
                            key={`${miss.sku || miss.name}_${idx}`}
                            className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-line bg-surface px-3.5 py-2.5"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-ink">{plainMiss.name}</p>
                              <p className="mt-0.5 text-[11px] text-muted">{plainMiss.reason}</p>
                            </div>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                plainMiss.isRequired
                                  ? 'bg-danger-soft text-danger'
                                  : 'bg-wash text-slate-600'
                              }`}
                            >
                              {plainMiss.badgeLabel}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )}

                {passingChecks.length > 0 && (
                  <details className="rounded-xl border border-line bg-surface px-3.5 py-2.5">
                    <summary className="cursor-pointer text-xs font-semibold text-copy hover:text-ink">
                      Passed checks ({passingChecks.length})
                    </summary>
                    <ul className="mt-2.5 space-y-2 border-t border-line pt-2.5">
                      {passingChecks.map((check) => {
                        const plain = humanizeCompatCheck(check, nameBySku);
                        return (
                          <li key={check.id} className="flex items-start gap-2 text-xs text-copy">
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                            <span>
                              <strong className="font-semibold text-ink">{plain.title}</strong>
                              <span className="text-muted"> — {plain.detail}</span>
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </details>
                )}
              </div>

              {/* Footer */}
              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowCompatModal(false);
                    goToStep('products', effectiveStep);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit Products
                </button>
                <button
                  type="button"
                  onClick={() => setShowCompatModal(false)}
                  className="rounded-lg border border-edge bg-surface px-3.5 py-1.5 text-xs font-medium text-copy hover:bg-mist"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
