import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from './ui/ToastProvider.tsx';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  Briefcase,
  Check,
  Eye,
  FileText,
  FileUp,
  History,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import { ACTION_HINTS, ACTIONS, TERMS } from '../lib/terminology.ts';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import {
  DOCUMENT_SCOPE_OPTIONS,
  PRODUCT_DOC_CATEGORIES,
  COMMERCIAL_RESOURCE_CATEGORIES,
  CUSTOMER_REQUIREMENT_CATEGORIES,
  derivePlainProcessingStatus,
} from '../lib/documentMetadata.ts';
import {
  PRODUCT_CATEGORIES,
  type DocumentProductAssociation,
  type DocumentVersionEntry,
  type ExtractedRequirementItem,
  type FilteredProduct,
  type KnowledgeCategory,
  type KnowledgeDoc,
  type KnowledgeDocumentScope,
  type KnowledgeResourceGroup,
} from '../types/enterprise.ts';
import { FilterSelect, PaginationControls, SearchField, StatusBadge } from './ui/WorkspacePrimitives.tsx';

export type ResourceWorkspaceTab =
  | 'product-docs'
  | 'commercial-resources'
  | 'customer-requirements'
  | 'search';

export interface KnowledgeSearchCitation {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  category: KnowledgeCategory;
  documentScope?: KnowledgeDocumentScope;
  applicableCategories?: string[];
  linkedProductIds?: string[];
  associationStatus?:
    | 'verified-product'
    | 'suggested-product'
    | 'category-reference'
    | 'general-reference'
    | 'supplier-reference';
  pageNumber: number;
  section?: string;
  provenance: string;
  productSku?: string;
  manufacturer?: string;
  model?: string;
  version?: string;
  sourceFilename?: string;
  sourceUrl?: string;
  sourceUrlType?: KnowledgeDoc['sourceUrlType'];
  retrievedAt?: string;
  score: number;
  retrievalMethod: 'hybrid' | 'lexical' | 'vector';
  excerpt: string;
}

export interface KnowledgeApiPayload {
  documents: KnowledgeDoc[];
  retrieval: {
    retrievalMode: 'hybrid' | 'lexical-only';
    embeddingConfigured: boolean;
    insufficientEvidence: boolean;
    insufficientEvidenceReason?: string;
    notices: string[];
    citations: KnowledgeSearchCitation[];
  } | null;
  indexStatus: {
    indexingEnabled?: boolean;
    embeddingConfigured: boolean;
    vectorsGenerated?: boolean;
    activeRetrievalMode?: 'hybrid' | 'lexical-fallback';
    modeExplanation?: string;
    embeddingModel: string | null;
    embeddingDimensions: number | null;
    embeddingIndexVersion?: number;
    vectorCount: number;
    documentsStored?: number;
    documentsExtracted?: number;
    documentsArchived?: number;
    chunksStored?: number;
    failedOrPendingCount?: number;
    embeddingErrorSummary?: string | null;
  };
  canManageKnowledge: boolean;
  canUploadCustomerRequirements?: boolean;
}

interface DocumentDetailPayload {
  document: KnowledgeDoc;
  pages: Array<{ pageNumber: number; section?: string; text: string; chunkCount: number }>;
  chunks: Array<{ id: string; chunkIndex: number; text: string; metadata: { pageNumber: number; section?: string } }>;
  plainStatus: ReturnType<typeof derivePlainProcessingStatus>;
  versionHistory: DocumentVersionEntry[];
}

const ALL_CATEGORIES: KnowledgeCategory[] = Array.from(
  new Set([
    ...PRODUCT_DOC_CATEGORIES,
    ...COMMERCIAL_RESOURCE_CATEGORIES,
    ...CUSTOMER_REQUIREMENT_CATEGORIES,
  ]),
);

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXTENSIONS = ['.pdf', '.txt', '.md', '.markdown', '.html', '.htm'];

function getDocGroup(doc: KnowledgeDoc): KnowledgeResourceGroup {
  if (doc.resourceGroup) return doc.resourceGroup;
  if (CUSTOMER_REQUIREMENT_CATEGORIES.includes(doc.category)) return 'customer-requirements';
  if (
    doc.category === 'Pricing Policy' ||
    doc.category === 'Sales Playbook' ||
    doc.category === 'Service SOP'
  ) {
    return 'commercial-resources';
  }
  return 'product-docs';
}

function getScopeLabel(scope?: KnowledgeDocumentScope): string {
  return (
    DOCUMENT_SCOPE_OPTIONS.find((o) => o.value === scope)?.label ?? 'General reference'
  );
}

function formatDocumentVersion(version?: string): string | null {
  const trimmed = version?.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase() === 'odoo-sync') return 'Built-in policy';
  const normalized = trimmed.replace(/^v(?=\d)/i, '');
  return /^[\d.]+/.test(normalized) ? `Version ${normalized}` : trimmed;
}

function formatStatusDisplayLabel(label: string): string {
  switch (label) {
    case 'Indexed':
      return 'Ready to search';
    case 'Ready for Search':
      return 'Ready to search';
    case 'Keyword Search Only':
      return 'Searchable (keyword only)';
    case 'Embedding Pending':
      return 'Smart search pending';
    case 'Indexing':
      return 'Preparing search';
    case 'Extracting':
      return 'Reading file';
    case 'Uploaded':
      return 'Waiting to process';
    case 'Failed — Retry Available':
      return 'Needs retry';
    default:
      return label;
  }
}

function getTabPurposeCopy(tab: ResourceWorkspaceTab): string {
  switch (tab) {
    case 'product-docs':
      return 'Technical guides about the products you sell — datasheets, manuals, installation guides, warranties, and certificates. Being "Ready to search" does not automatically link a file to a product.';
    case 'commercial-resources':
      return 'Internal sales rules and guidance — pricing and discount policies, quotation terms, sales playbooks, and review checklists. These usually apply company-wide and do not need to be linked to a product.';
    case 'customer-requirements':
      return 'Files sent by customers explaining what they need — RFPs, RFQs, requirement lists, and clarifications. Used to extract requirements into Solution Design.';
    case 'search':
      return 'Search across all authorized product guides, sales policies, and customer requirement documents in one place.';
  }
}

function getAssociationBadge(status?: KnowledgeSearchCitation['associationStatus']): {
  label: string;
  tone: 'success' | 'warning' | 'info' | 'neutral';
} {
  switch (status) {
    case 'verified-product':
      return { label: 'Verified product link', tone: 'success' };
    case 'suggested-product':
      return { label: 'Suggested link (needs review)', tone: 'warning' };
    case 'category-reference':
      return { label: 'Category reference', tone: 'info' };
    case 'supplier-reference':
      return { label: 'Supplier reference', tone: 'info' };
    default:
      return { label: 'General reference', tone: 'neutral' };
  }
}

export interface ResourceSearchParams {
  q: string;
  category: string;
  sku: string;
  productName: string;
  resourceGroup: string;
  linkedRef: string;
  manufacturer?: string;
  documentScope?: string;
  embeddingStatus?: string;
  associationStatus?: string;
  includeArchived?: boolean;
}

interface Props {
  initialTab?: ResourceWorkspaceTab;
  allowedTabs?: ResourceWorkspaceTab[];
  products: FilteredProduct[];
  customers: Array<{ id: string; name: string }>;
  branchFilter?: string;
  canManageKb: boolean;
  canUploadCustomerRequirements?: boolean;
  canViewCostsAndMargins: boolean;
  kbData: KnowledgeApiPayload | null;
  kbLoading: boolean;
  kbError: string;
  kbNotice: string;
  onSearch: (params: ResourceSearchParams) => Promise<void>;
  onUploadDoc: (body: Record<string, unknown>) => Promise<boolean>;
  onReprocessDoc: (docId: string) => Promise<void>;
  onDeleteDoc: (docId: string) => Promise<void>;
  onReindex: () => Promise<void>;
  onRefresh: () => Promise<void>;
  reprocessingDocId: string | null;
  reindexing: boolean;
  uploadingDoc: boolean;
  onAskWithResults: (prompt: string) => void;
  onSetNotice: (msg: string) => void;
  onSetError: (msg: string) => void;
  onBuildSolutionFromRfp?: (doc: KnowledgeDoc) => void;
  buildSolutionButtonLabel?: string;
  documentFilter?: (doc: KnowledgeDoc) => boolean;
  uploadCategoryDefault?: KnowledgeCategory;
  uploadButtonLabel?: string;
  headerSummaryLabel?: string;
  hideUploadButton?: boolean;
  hideHeaderSummary?: boolean;
  hideFilters?: boolean;
  simplifiedUploadForm?: boolean;
  fallbackDocs: KnowledgeDoc[];
}

export const ResourceIntelligenceWorkspace: React.FC<Props> = ({
  initialTab = 'product-docs',
  allowedTabs,
  products,
  customers,
  canManageKb,
  canUploadCustomerRequirements,
  canViewCostsAndMargins,
  kbData,
  kbLoading,
  kbError,
  kbNotice,
  onSearch,
  onUploadDoc,
  onReprocessDoc,
  onDeleteDoc,
  onReindex,
  onRefresh,
  reprocessingDocId,
  reindexing,
  uploadingDoc,
  onAskWithResults,
  onSetNotice: onSetNoticeProp,
  onSetError: onSetErrorProp,
  onBuildSolutionFromRfp,
  buildSolutionButtonLabel,
  documentFilter,
  uploadCategoryDefault,
  uploadButtonLabel,
  headerSummaryLabel,
  hideUploadButton = false,
  hideHeaderSummary = false,
  hideFilters = false,
  simplifiedUploadForm = false,
  fallbackDocs,
}) => {
  const onSetNotice = useCallback(
    (msg: string) => {
      onSetNoticeProp(msg);
      if (msg) toast.success(msg);
    },
    [onSetNoticeProp],
  );
  const onSetError = useCallback(
    (msg: string) => {
      onSetErrorProp(msg);
      if (msg) toast.error(msg);
    },
    [onSetErrorProp],
  );
  const effectiveTabs = useMemo<ResourceWorkspaceTab[]>(
    () =>
      allowedTabs && allowedTabs.length > 0
        ? allowedTabs
        : ['product-docs', 'commercial-resources', 'customer-requirements', 'search'],
    [allowedTabs],
  );
  const resolvedInitialTab: ResourceWorkspaceTab = effectiveTabs.includes(initialTab)
    ? initialTab
    : effectiveTabs[0];
  const [subTab, setSubTab] = useState<ResourceWorkspaceTab>(resolvedInitialTab);
  const [showUploadForm, setShowUploadForm] = useState(false);
  const [showFilters, setShowFilters] = useState(false);

  // Unified search / filter controls
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCategory, setFilterCategory] = useState('ALL');
  const [filterScope, setFilterScope] = useState('ALL');
  const [filterManufacturer, setFilterManufacturer] = useState('');
  const [filterSku, setFilterSku] = useState('');
  const [filterProductName, setFilterProductName] = useState('');
  const [filterLinkedRef, setFilterLinkedRef] = useState('');
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [filterAssociation, setFilterAssociation] = useState('ALL');
  const [showArchived, setShowArchived] = useState(false);
  const [inspectedCitation, setInspectedCitation] = useState<KnowledgeSearchCitation | null>(null);

  // Upload form
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadCategory, setUploadCategory] = useState<KnowledgeCategory>('Product Datasheet');
  const [uploadScope, setUploadScope] = useState<KnowledgeDocumentScope>('general-reference');
  const [uploadApplicableCategories, setUploadApplicableCategories] = useState<string[]>([]);
  const [uploadManufacturer, setUploadManufacturer] = useState('');
  const [uploadSku, setUploadSku] = useState('');
  const [uploadModel, setUploadModel] = useState('');
  const [uploadModelNumbers, setUploadModelNumbers] = useState('');
  const [uploadApplicabilityNotes, setUploadApplicabilityNotes] = useState('');
  const [uploadVersion, setUploadVersion] = useState('1.0');
  const [uploadReplaceDocId, setUploadReplaceDocId] = useState('');
  const [uploadReplaceNote, setUploadReplaceNote] = useState('');
  const [uploadBranchScope, setUploadBranchScope] = useState('');
  const [uploadFilename, setUploadFilename] = useState('');
  const [uploadFileSize, setUploadFileSize] = useState<number>(0);
  const [uploadSourceUrl, setUploadSourceUrl] = useState('');
  const [uploadMimeType, setUploadMimeType] = useState('text/plain');
  const [uploadFileBase64, setUploadFileBase64] = useState('');
  const [uploadTextContent, setUploadTextContent] = useState('');
  const [uploadLinkedProductIds, setUploadLinkedProductIds] = useState<string[]>([]);
  const [uploadProductSearch, setUploadProductSearch] = useState('');
  const [uploadCustomerId, setUploadCustomerId] = useState('');
  const [uploadOppRef, setUploadOppRef] = useState('');
  const [uploadValidationErr, setUploadValidationErr] = useState('');

  // Expandable doc details / editing / requirement review
  const [expandedDocId, setExpandedDocId] = useState<string | null>(null);
  const [docDetailsById, setDocDetailsById] = useState<Record<string, DocumentDetailPayload>>({});
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);
  const [activePreviewPageByDoc, setActivePreviewPageByDoc] = useState<Record<string, number>>({});
  const [editingMetaDocId, setEditingMetaDocId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    title: string;
    category: KnowledgeCategory;
    documentScope: KnowledgeDocumentScope;
    manufacturer: string;
    modelNumbers: string;
    applicableCategories: string;
    applicabilityNotes: string;
    linkedCustomerId: string;
    linkedOpportunityRef: string;
    linkedProductIds: string[];
    associations: DocumentProductAssociation[];
  } | null>(null);
  const [editProductSearch, setEditProductSearch] = useState('');
  const [savingMetaId, setSavingMetaId] = useState<string | null>(null);
  const [retryingEmbDocId, setRetryingEmbDocId] = useState<string | null>(null);
  const [suggestingDocId, setSuggestingDocId] = useState<string | null>(null);
  const [archivingDocId, setArchivingDocId] = useState<string | null>(null);
  const [draftRequirementsByDoc, setDraftRequirementsByDoc] = useState<
    Record<string, ExtractedRequirementItem[]>
  >({});
  const [newReqText, setNewReqText] = useState('');

  useEffect(() => {
    const nextTab = effectiveTabs.includes(initialTab) ? initialTab : effectiveTabs[0];
    setSubTab(nextTab);
    if (uploadCategoryDefault) {
      setUploadCategory(uploadCategoryDefault);
    } else if (nextTab === 'customer-requirements') {
      setUploadCategory('Customer RFP');
    } else if (nextTab === 'commercial-resources') {
      setUploadCategory('Sales Playbook');
    } else if (nextTab === 'product-docs') {
      setUploadCategory('Product Datasheet');
    }
  }, [initialTab, effectiveTabs, uploadCategoryDefault]);

  useEffect(() => {
    if (!expandedDocId && !editingMetaDocId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingMetaDocId) {
          setEditingMetaDocId(null);
          setEditDraft(null);
        } else {
          setExpandedDocId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expandedDocId, editingMetaDocId]);

  const rawDocs = kbData?.documents ?? fallbackDocs;
  const allDocs = useMemo(() => {
    let scoped = rawDocs;
    if (allowedTabs && allowedTabs.length > 0) {
      const allowedGroups = new Set(allowedTabs.filter((t) => t !== 'search'));
      if (allowedGroups.size > 0) {
        scoped = scoped.filter((d) => allowedGroups.has(getDocGroup(d)));
      }
    }
    if (documentFilter) {
      scoped = scoped.filter(documentFilter);
    }
    return scoped;
  }, [rawDocs, allowedTabs, documentFilter]);
  const visibleDocs = useMemo(() => {
    if (subTab === 'search') return allDocs;
    return allDocs.filter((d) => getDocGroup(d) === subTab);
  }, [allDocs, subTab]);

  const documentPage = usePaginatedItems(visibleDocs, 8);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const customerById = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);

  const filteredUploadProducts = useMemo(() => {
    const q = uploadProductSearch.trim().toLowerCase();
    const list = q
      ? products.filter((p) =>
          `${p.sku} ${p.name} ${p.brand} ${p.model || ''} ${p.category}`
            .toLowerCase()
            .includes(q),
        )
      : products;
    return list.slice(0, 60);
  }, [products, uploadProductSearch]);

  const filteredEditProducts = useMemo(() => {
    const q = editProductSearch.trim().toLowerCase();
    const list = q
      ? products.filter((p) =>
          `${p.sku} ${p.name} ${p.brand} ${p.model || ''} ${p.category}`
            .toLowerCase()
            .includes(q),
        )
      : products;
    return list.slice(0, 60);
  }, [products, editProductSearch]);

  const counts = useMemo(() => {
    const productDocs = allDocs.filter((d) => getDocGroup(d) === 'product-docs').length;
    const commercial = allDocs.filter((d) => getDocGroup(d) === 'commercial-resources').length;
    const reqs = allDocs.filter((d) => getDocGroup(d) === 'customer-requirements').length;
    return { productDocs, commercial, reqs };
  }, [allDocs]);

  const indexStatus = kbData?.indexStatus;
  const activeFilterCount =
    (filterCategory !== 'ALL' ? 1 : 0) +
    (filterScope !== 'ALL' ? 1 : 0) +
    (filterManufacturer.trim() ? 1 : 0) +
    (filterSku.trim() ? 1 : 0) +
    ((subTab === 'customer-requirements' ? filterLinkedRef : filterProductName).trim() ? 1 : 0) +
    (filterAssociation !== 'ALL' ? 1 : 0) +
    (filterStatus !== 'ALL' ? 1 : 0) +
    (showArchived ? 1 : 0);

  const canUploadOnCurrentTab =
    canManageKb ||
    (subTab === 'customer-requirements' &&
      Boolean(canUploadCustomerRequirements ?? kbData?.canUploadCustomerRequirements));

  const uploadCategoryOptions =
    subTab === 'customer-requirements'
      ? CUSTOMER_REQUIREMENT_CATEGORIES
      : subTab === 'commercial-resources'
        ? COMMERCIAL_RESOURCE_CATEGORIES
        : subTab === 'product-docs'
          ? PRODUCT_DOC_CATEGORIES
          : allowedTabs && !allowedTabs.includes('customer-requirements')
            ? [...PRODUCT_DOC_CATEGORIES, ...COMMERCIAL_RESOURCE_CATEGORIES]
            : ALL_CATEGORIES;

  function handleSelectFile(e: React.ChangeEvent<HTMLInputElement>) {
    setUploadValidationErr('');
    const file = e.target.files?.[0];
    if (!file) return;
    const lowerName = file.name.toLowerCase();
    const validExt = ALLOWED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
    if (!validExt) {
      setUploadValidationErr(
        `Unsupported file format. Please select a PDF, TXT, Markdown, or HTML file.`,
      );
      e.target.value = '';
      return;
    }
    if (file.size === 0) {
      setUploadValidationErr('The selected file is empty.');
      e.target.value = '';
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setUploadValidationErr(
        `File is ${(file.size / (1024 * 1024)).toFixed(1)} MB, which exceeds the 10 MB upload limit.`,
      );
      e.target.value = '';
      return;
    }

    setUploadFilename(file.name);
    setUploadFileSize(file.size);
    setUploadMimeType(
      file.type || (lowerName.endsWith('.pdf') ? 'application/pdf' : 'text/plain'),
    );
    if (simplifiedUploadForm || !uploadTitle.trim()) {
      setUploadTitle(file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim());
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setUploadFileBase64(reader.result);
        setUploadTextContent('');
      }
    };
    reader.onerror = () => {
      setUploadValidationErr('Unable to read the selected file in the browser.');
    };
    reader.readAsDataURL(file);
  }

  function toggleStringInList(list: string[], value: string, setter: (next: string[]) => void) {
    setter(list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
  }

  async function triggerSearch(overrides?: Partial<ResourceSearchParams>) {
    await onSearch({
      q: overrides?.q ?? searchQuery,
      category: overrides?.category ?? filterCategory,
      sku: overrides?.sku ?? filterSku,
      productName: overrides?.productName ?? filterProductName,
      resourceGroup:
        overrides?.resourceGroup ??
        (subTab === 'search'
          ? effectiveTabs.length === 2 && effectiveTabs.includes('customer-requirements')
            ? 'customer-requirements'
            : 'ALL'
          : subTab),
      linkedRef: overrides?.linkedRef ?? filterLinkedRef,
      manufacturer: overrides?.manufacturer ?? filterManufacturer,
      documentScope: overrides?.documentScope ?? filterScope,
      embeddingStatus: overrides?.embeddingStatus ?? filterStatus,
      associationStatus: overrides?.associationStatus ?? filterAssociation,
      includeArchived: overrides?.includeArchived ?? showArchived,
    });
  }

  async function handleSubmitUpload(e: React.FormEvent) {
    e.preventDefault();
    setUploadValidationErr('');
    const derivedTitle =
      uploadTitle.trim() ||
      uploadFilename.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim() ||
      uploadTextContent
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find(Boolean)
        ?.slice(0, 80) ||
      (simplifiedUploadForm ? uploadCategory : '');
    if (!derivedTitle) {
      setUploadValidationErr('Document title is required.');
      return;
    }
    if (!uploadFileBase64 && !uploadTextContent.trim()) {
      setUploadValidationErr('Please upload a file or paste document text.');
      return;
    }
    const effectiveFilename =
      uploadFilename.trim() ||
      `${derivedTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'document'}.txt`;
    const linkedSkus = uploadLinkedProductIds
      .map((id) => productById.get(id)?.sku)
      .filter((s): s is string => Boolean(s));
    const parsedModelNumbers = uploadModelNumbers
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const associations: DocumentProductAssociation[] = uploadLinkedProductIds.map((pid) => {
      const p = productById.get(pid);
      return {
        productId: pid,
        sku: p?.sku,
        productName: p?.name,
        associationType: uploadLinkedProductIds.length === 1 ? 'primary' : 'applicable',
        verificationStatus: 'verified',
      };
    });

    const effectiveScope: KnowledgeDocumentScope =
      uploadScope === 'specific-product' && uploadLinkedProductIds.length > 1
        ? 'multiple-products'
        : uploadScope;

    const targetGroup: KnowledgeResourceGroup =
      subTab === 'search'
        ? CUSTOMER_REQUIREMENT_CATEGORIES.includes(uploadCategory)
          ? 'customer-requirements'
          : COMMERCIAL_RESOURCE_CATEGORIES.includes(uploadCategory)
            ? 'commercial-resources'
            : 'product-docs'
        : subTab;
    const isCustomerReqUpload = targetGroup === 'customer-requirements';
    const isProductDocUpload = targetGroup === 'product-docs';

    const body: Record<string, unknown> = {
      title: derivedTitle,
      category: uploadCategory,
      resourceGroup: targetGroup,
      sourceFilename: effectiveFilename,
      mimeType: uploadFileBase64 ? uploadMimeType : 'text/plain',
    };
    if (!isCustomerReqUpload) {
      body.documentScope = effectiveScope;
    }
    if (uploadFileBase64) body.fileBase64 = uploadFileBase64;
    else body.textContent = uploadTextContent;
    if (isProductDocUpload) {
      if (uploadManufacturer.trim()) body.manufacturer = uploadManufacturer.trim();
      if (uploadSku.trim()) body.productSku = uploadSku.trim();
      if (uploadModel.trim()) body.model = uploadModel.trim();
      if (parsedModelNumbers.length > 0) body.modelNumbers = parsedModelNumbers;
      if (uploadLinkedProductIds.length > 0) {
        body.linkedProductIds = uploadLinkedProductIds;
        body.productAssociations = associations;
        body.linkedSkus = Array.from(
          new Set([...linkedSkus, ...(uploadSku.trim() ? [uploadSku.trim()] : [])]),
        );
      }
    }
    if (!isCustomerReqUpload && uploadApplicableCategories.length > 0) {
      body.applicableCategories = uploadApplicableCategories;
    }
    if (uploadApplicabilityNotes.trim()) body.applicabilityNotes = uploadApplicabilityNotes.trim();
    if (uploadVersion.trim()) body.version = uploadVersion.trim();
    if (uploadReplaceDocId) {
      body.replaceDocumentId = uploadReplaceDocId;
      if (uploadReplaceNote.trim()) body.replaceNote = uploadReplaceNote.trim();
    }
    if (isCustomerReqUpload) {
      if (uploadCustomerId) body.linkedCustomerId = uploadCustomerId;
      if (uploadOppRef.trim()) body.linkedOpportunityRef = uploadOppRef.trim();
    }
    if (uploadSourceUrl.trim()) {
      body.sourceUrl = uploadSourceUrl.trim();
      body.retrievedAt = new Date().toISOString();
    }
    if (uploadBranchScope.trim()) {
      body.allowedBranchIds = uploadBranchScope
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }

    const ok = await onUploadDoc(body);
    if (ok) {
      setUploadTitle('');
      setUploadFilename('');
      setUploadFileSize(0);
      setUploadSourceUrl('');
      setUploadFileBase64('');
      setUploadTextContent('');
      setUploadLinkedProductIds([]);
      setUploadProductSearch('');
      setUploadApplicableCategories([]);
      setUploadModelNumbers('');
      setUploadApplicabilityNotes('');
      setUploadReplaceDocId('');
      setUploadReplaceNote('');
      setUploadCustomerId('');
      setUploadOppRef('');
      setShowUploadForm(false);
    }
  }

  async function loadDocumentDetail(docId: string) {
    setLoadingDetailId(docId);
    try {
      const detail = await apiRequestJson<DocumentDetailPayload>(
        `/api/knowledge/documents/${encodeURIComponent(docId)}`,
        { method: 'GET' },
      );
      setDocDetailsById((prev) => ({ ...prev, [docId]: detail }));
      if (detail.pages.length > 0 && activePreviewPageByDoc[docId] === undefined) {
        setActivePreviewPageByDoc((prev) => ({ ...prev, [docId]: detail.pages[0].pageNumber }));
      }
    } catch (err) {
      onSetError(err instanceof Error ? err.message : 'Unable to load extracted document preview.');
    } finally {
      setLoadingDetailId(null);
    }
  }

  function handleToggleExpand(docId: string) {
    if (expandedDocId === docId) {
      setExpandedDocId(null);
      return;
    }
    setExpandedDocId(docId);
    if (!docDetailsById[docId]) {
      void loadDocumentDetail(docId);
    }
  }

  function startEditingMetadata(doc: KnowledgeDoc) {
    const initialAssociations: DocumentProductAssociation[] =
      doc.productAssociations && doc.productAssociations.length > 0
        ? doc.productAssociations
        : (doc.linkedProductIds ?? []).map((pid) => {
            const p = productById.get(pid);
            return {
              productId: pid,
              sku: p?.sku,
              productName: p?.name,
              associationType: (doc.linkedProductIds?.length ?? 0) === 1 ? 'primary' : 'applicable',
              verificationStatus: 'verified',
            };
          });
    setEditingMetaDocId(doc.id);
    setEditProductSearch('');
    setEditDraft({
      title: doc.title,
      category: doc.category,
      documentScope: doc.documentScope ?? 'general-reference',
      manufacturer: doc.manufacturer ?? '',
      modelNumbers: (doc.modelNumbers ?? []).join(', '),
      applicableCategories: (doc.applicableCategories ?? []).join(', '),
      applicabilityNotes: doc.applicabilityNotes ?? '',
      linkedCustomerId: doc.linkedCustomerId ?? '',
      linkedOpportunityRef: doc.linkedOpportunityRef ?? '',
      linkedProductIds: initialAssociations
        .filter((a) => a.verificationStatus === 'verified')
        .map((a) => a.productId),
      associations: initialAssociations,
    });
  }

  async function saveMetadataEdits(doc: KnowledgeDoc) {
    if (!editDraft) return;
    setSavingMetaId(doc.id);
    onSetError('');
    try {
      const docGroup = getDocGroup(doc);
      const isCustomerReqDoc = docGroup === 'customer-requirements';
      const isCommercialDoc = docGroup === 'commercial-resources';

      let patchBody: Record<string, unknown>;
      let noticeText: string;

      if (isCustomerReqDoc) {
        patchBody = {
          title: editDraft.title.trim() || doc.title,
          category: editDraft.category,
          linkedCustomerId: editDraft.linkedCustomerId,
          linkedOpportunityRef: editDraft.linkedOpportunityRef.trim(),
          applicabilityNotes: editDraft.applicabilityNotes.trim(),
        };
        noticeText = `Saved changes for "${editDraft.title.trim() || doc.title}".`;
      } else if (isCommercialDoc) {
        patchBody = {
          title: editDraft.title.trim() || doc.title,
          category: editDraft.category,
          documentScope: editDraft.documentScope,
          applicableCategories: editDraft.applicableCategories
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          applicabilityNotes: editDraft.applicabilityNotes.trim(),
        };
        noticeText = `Saved changes for "${editDraft.title.trim() || doc.title}".`;
      } else {
        const mergedAssociations: DocumentProductAssociation[] = [...editDraft.associations];
        for (const pid of editDraft.linkedProductIds) {
          const idx = mergedAssociations.findIndex((a) => a.productId === pid);
          const prod = productById.get(pid);
          if (idx >= 0) {
            mergedAssociations[idx] = {
              ...mergedAssociations[idx],
              sku: prod?.sku ?? mergedAssociations[idx].sku,
              productName: prod?.name ?? mergedAssociations[idx].productName,
              verificationStatus: 'verified',
            };
          } else {
            mergedAssociations.push({
              productId: pid,
              sku: prod?.sku,
              productName: prod?.name,
              associationType: editDraft.linkedProductIds.length === 1 ? 'primary' : 'applicable',
              verificationStatus: 'verified',
            });
          }
        }
        // Any previously verified association removed from linkedProductIds should be dropped
        const finalAssociations = mergedAssociations.filter(
          (a) => a.verificationStatus !== 'verified' || editDraft.linkedProductIds.includes(a.productId),
        );
        const linkedSkus = editDraft.linkedProductIds
          .map((id) => productById.get(id)?.sku)
          .filter((s): s is string => Boolean(s));

        patchBody = {
          title: editDraft.title.trim() || doc.title,
          category: editDraft.category,
          documentScope: editDraft.documentScope,
          manufacturer: editDraft.manufacturer.trim(),
          modelNumbers: editDraft.modelNumbers
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          applicableCategories: editDraft.applicableCategories
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          applicabilityNotes: editDraft.applicabilityNotes.trim(),
          linkedProductIds: editDraft.linkedProductIds,
          linkedSkus,
          productAssociations: finalAssociations,
        };
        noticeText = `Saved metadata and verified links for "${editDraft.title.trim() || doc.title}" (${editDraft.linkedProductIds.length} verified product(s)).`;
      }

      await apiRequestJson(`/api/knowledge/documents/${encodeURIComponent(doc.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patchBody),
      });
      onSetNotice(noticeText);
      setEditingMetaDocId(null);
      setEditDraft(null);
      await onRefresh();
      if (expandedDocId === doc.id) {
        await loadDocumentDetail(doc.id);
      }
    } catch (err) {
      onSetError(err instanceof Error ? err.message : 'Failed to save document metadata.');
    } finally {
      setSavingMetaId(null);
    }
  }

  async function handleRetryEmbedding(doc: KnowledgeDoc) {
    setRetryingEmbDocId(doc.id);
    onSetError('');
    try {
      const res = await apiRequestJson<{
        vectorsCreated: number;
        embeddingStatus: string;
        embeddingError?: string;
        warnings?: string[];
      }>(`/api/knowledge/documents/${encodeURIComponent(doc.id)}/retry-embedding`, {
        method: 'POST',
      });
      if (res.embeddingStatus === 'indexed') {
        onSetNotice(`Generated ${res.vectorsCreated} vector(s) for "${doc.title}".`);
      } else {
        onSetError(
          res.embeddingError ||
            res.warnings?.[0] ||
            `Embedding status: ${res.embeddingStatus}. Document remains searchable by keyword.`,
        );
      }
      await onRefresh();
      if (expandedDocId === doc.id) await loadDocumentDetail(doc.id);
    } catch (err) {
      onSetError(err instanceof Error ? err.message : 'Embedding retry failed.');
    } finally {
      setRetryingEmbDocId(null);
    }
  }

  async function handleSuggestMetadata(doc: KnowledgeDoc) {
    setSuggestingDocId(doc.id);
    onSetError('');
    try {
      await apiRequestJson(`/api/knowledge/documents/${encodeURIComponent(doc.id)}/suggest-metadata`, {
        method: 'POST',
      });
      onSetNotice(
        `Generated metadata and candidate product suggestions for "${doc.title}". Review before confirming any link.`,
      );
      setExpandedDocId(doc.id);
      await onRefresh();
      await loadDocumentDetail(doc.id);
    } catch (err) {
      onSetError(err instanceof Error ? err.message : 'Failed to analyze document metadata.');
    } finally {
      setSuggestingDocId(null);
    }
  }

  async function handleConfirmSuggestedProduct(
    doc: KnowledgeDoc,
    candidate: { productId: string; sku: string; name: string },
    decision: 'verified' | 'rejected',
  ) {
    setSavingMetaId(doc.id);
    onSetError('');
    try {
      const existingAssocs: DocumentProductAssociation[] = [...(doc.productAssociations ?? [])];
      const existingIds = new Set(doc.linkedProductIds ?? []);
      // Ensure existing verified links are preserved
      for (const pid of existingIds) {
        if (!existingAssocs.some((a) => a.productId === pid)) {
          const p = productById.get(pid);
          existingAssocs.push({
            productId: pid,
            sku: p?.sku,
            productName: p?.name,
            associationType: 'applicable',
            verificationStatus: 'verified',
          });
        }
      }
      const idx = existingAssocs.findIndex((a) => a.productId === candidate.productId);
      if (idx >= 0) {
        existingAssocs[idx] = {
          ...existingAssocs[idx],
          sku: candidate.sku,
          productName: candidate.name,
          verificationStatus: decision,
        };
      } else {
        existingAssocs.push({
          productId: candidate.productId,
          sku: candidate.sku,
          productName: candidate.name,
          associationType: 'applicable',
          verificationStatus: decision,
          confidenceNote: 'Reviewed from extracted model/SKU suggestion',
        });
      }
      const verifiedIds = existingAssocs
        .filter((a) => a.verificationStatus === 'verified')
        .map((a) => a.productId);
      const updatedSuggestions = doc.aiMetadataSuggestions
        ? {
            ...doc.aiMetadataSuggestions,
            candidateProductMatches: doc.aiMetadataSuggestions.candidateProductMatches.map((m) =>
              m.productId === candidate.productId
                ? { ...m, status: decision === 'verified' ? ('confirmed' as const) : ('rejected' as const) }
                : m,
            ),
          }
        : undefined;

      await apiRequestJson(`/api/knowledge/documents/${encodeURIComponent(doc.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          linkedProductIds: verifiedIds,
          productAssociations: existingAssocs,
          aiMetadataSuggestions: updatedSuggestions,
        }),
      });
      onSetNotice(
        decision === 'verified'
          ? `Confirmed link between "${doc.title}" and ${candidate.name} (${candidate.sku}).`
          : `Rejected suggested link for ${candidate.name} (${candidate.sku}).`,
      );
      await onRefresh();
      await loadDocumentDetail(doc.id);
    } catch (err) {
      onSetError(err instanceof Error ? err.message : 'Failed to update product suggestion.');
    } finally {
      setSavingMetaId(null);
    }
  }

  async function handleArchiveToggle(doc: KnowledgeDoc, archive: boolean) {
    setArchivingDocId(doc.id);
    onSetError('');
    try {
      await apiRequestJson(`/api/knowledge/documents/${encodeURIComponent(doc.id)}/archive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ archived: archive }),
      });
      onSetNotice(
        archive
          ? `Archived "${doc.title}". It is hidden from active search while retaining history.`
          : `Restored "${doc.title}" back into the active library.`,
      );
      await onRefresh();
      if (expandedDocId === doc.id) await loadDocumentDetail(doc.id);
    } catch (err) {
      onSetError(err instanceof Error ? err.message : 'Failed to update archive state.');
    } finally {
      setArchivingDocId(null);
    }
  }

  function getDocRequirements(doc: KnowledgeDoc): ExtractedRequirementItem[] {
    return draftRequirementsByDoc[doc.id] ?? doc.extractedRequirements ?? [];
  }

  function updateLocalReq(
    doc: KnowledgeDoc,
    reqId: string,
    patch: Partial<ExtractedRequirementItem>,
  ) {
    const current = getDocRequirements(doc);
    setDraftRequirementsByDoc((prev) => ({
      ...prev,
      [doc.id]: current.map((r) => (r.id === reqId ? { ...r, ...patch } : r)),
    }));
  }

  function addManualReq(doc: KnowledgeDoc) {
    const text = newReqText.trim();
    if (!text) return;
    const current = getDocRequirements(doc);
    const nextNum = current.length + 1;
    const added: ExtractedRequirementItem = {
      id: `manual_${doc.id}_${Date.now().toString(36)}`,
      requirementCode: `REQ-${String(nextNum).padStart(2, '0')}`,
      title: text.slice(0, 52),
      specification: text,
      category: 'general',
      mandatory: true,
      sourceDocumentId: doc.id,
      sourceDocumentTitle: doc.title,
      sourcePage: 1,
      sourceExcerpt: text.slice(0, 200),
      reviewStatus: 'edited',
    };
    setDraftRequirementsByDoc((prev) => ({ ...prev, [doc.id]: [...current, added] }));
    setNewReqText('');
  }

  async function saveReviewedRequirements(doc: KnowledgeDoc) {
    setSavingMetaId(doc.id);
    onSetError('');
    try {
      const reqs = getDocRequirements(doc);
      await apiRequestJson(`/api/knowledge/documents/${encodeURIComponent(doc.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ extractedRequirements: reqs }),
      });
      onSetNotice(`Saved ${reqs.length} reviewed requirement(s) for "${doc.title}".`);
      setDraftRequirementsByDoc((prev) => {
        const next = { ...prev };
        delete next[doc.id];
        return next;
      });
      await onRefresh();
    } catch (err) {
      onSetError(err instanceof Error ? err.message : 'Failed to save reviewed requirements.');
    } finally {
      setSavingMetaId(null);
    }
  }

  return (
    <div className="space-y-4">
      {kbError && (
        <div className="flex items-start gap-2 rounded-lg border border-danger/35 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{kbError}</span>
        </div>
      )}

      {/* Sub-navigation */}
      {(effectiveTabs.length > 1 || !hideHeaderSummary || (canUploadOnCurrentTab && !hideUploadButton)) && (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3 py-2.5">
        {effectiveTabs.length > 1 ? (
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Document views">
            {[
              { id: 'product-docs' as const, label: `Product Datasheets & Docs (${counts.productDocs})`, icon: <BookOpen className="h-3.5 w-3.5" /> },
              { id: 'commercial-resources' as const, label: `Sales & Commercial (${counts.commercial})`, icon: <Briefcase className="h-3.5 w-3.5" /> },
              { id: 'customer-requirements' as const, label: `Customer Requirements & RFPs (${counts.reqs})`, icon: <FileText className="h-3.5 w-3.5" /> },
              { id: 'search' as const, label: 'Search', icon: <Search className="h-3.5 w-3.5" /> },
            ]
              .filter((tab) => effectiveTabs.includes(tab.id))
              .map((tab) => {
                const active = subTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSubTab(tab.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'bg-ink text-white'
                        : 'bg-canvas text-copy hover:bg-wash'
                    }`}
                  >
                    {tab.icon}
                    {tab.label}
                  </button>
                );
              })}
          </div>
        ) : hideHeaderSummary ? (
          <div />
        ) : (
          <div className="px-1 text-xs font-medium text-copy">
            {headerSummaryLabel
              ? `${headerSummaryLabel} (${visibleDocs.length})`
              : subTab === 'customer-requirements'
                ? `Uploaded RFP & requirement files (${visibleDocs.length})`
                : subTab === 'commercial-resources'
                  ? `Sales & commercial resources (${counts.commercial})`
                  : `Product datasheets & technical documents (${counts.productDocs})`}
          </div>
        )}

        <div className="flex items-center gap-2">
          {canUploadOnCurrentTab && !hideUploadButton ? (
            <button
              type="button"
              onClick={() => {
                setUploadValidationErr('');
                setShowUploadForm((prev) => !prev);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
            >
              {showUploadForm ? <X className="h-3.5 w-3.5" /> : <FileUp className="h-3.5 w-3.5" />}
              {showUploadForm
                ? 'Close form'
                : uploadButtonLabel
                  ? uploadButtonLabel
                  : subTab === 'customer-requirements'
                    ? 'Upload RFP Document'
                    : 'Upload Datasheet / Doc'}
            </button>
          ) : (
            !hideUploadButton &&
            subTab === 'customer-requirements' && (
              <span className="text-[11px] font-medium text-slate-500">
                Read-only access — ask an admin to enable uploads
              </span>
            )
          )}
        </div>
      </div>
      )}

      {indexStatus?.embeddingErrorSummary && (
        <div className="rounded-lg border border-warning/25 bg-warning-soft px-4 py-2.5 text-xs text-warning">
          Search indexing issue: {indexStatus.embeddingErrorSummary}
        </div>
      )}

      {subTab === 'commercial-resources' && !canViewCostsAndMargins && (
        <div className="rounded-lg border border-warning/25 bg-warning-soft px-4 py-2.5 text-xs text-warning">
          Confidential pricing and margin policy documents are hidden for your current role permissions.
        </div>
      )}

      {/* Redesigned Upload Form */}
      {canUploadOnCurrentTab && showUploadForm && (
        <form onSubmit={handleSubmitUpload} className="amu-section-band overflow-hidden rounded-xl text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge bg-success-soft px-5 py-3">
            <div>
              <h3 className="text-sm font-bold text-success-dark">
                {subTab === 'customer-requirements'
                  ? uploadCategoryDefault === 'Customer RFQ'
                    ? 'Upload Customer RFQ Document'
                    : 'Upload Customer RFP / Requirements Document'
                  : subTab === 'commercial-resources'
                    ? 'Add Sales & Commercial Resource'
                    : 'Add Product Documentation'}
              </h3>
              <p className="text-[11px] text-success-dark">
                Documents do not have to belong to a single product. Choose the scope that fits best.
              </p>
            </div>
            <span className="text-[11px] font-medium text-success-dark">PDF, TXT, MD, HTML · Max 10 MB</span>
          </div>
          <div className="space-y-3.5 p-5">
            {uploadValidationErr && (
              <div className="rounded-md border border-danger/25 bg-danger-soft px-3 py-2 text-xs text-danger">
                {uploadValidationErr}
              </div>
            )}

            {simplifiedUploadForm ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-copy">
                    Document type *
                  </label>
                  <select
                    value={uploadCategory}
                    onChange={(e) => setUploadCategory(e.target.value as KnowledgeCategory)}
                    className="w-full rounded-md border border-edge bg-surface px-3 py-2 text-xs"
                  >
                    {uploadCategoryOptions.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-copy">
                    Link to customer (optional)
                  </label>
                  <select
                    value={uploadCustomerId}
                    onChange={(e) => setUploadCustomerId(e.target.value)}
                    className="w-full rounded-md border border-edge bg-surface px-3 py-2 text-xs"
                  >
                    <option value="">Link to customer (optional)</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-copy">
                      Document title *
                    </label>
                    <input
                      type="text"
                      required
                      value={uploadTitle}
                      onChange={(e) => setUploadTitle(e.target.value)}
                      placeholder="Auto-suggested when you choose a file"
                      className="w-full rounded-md border border-edge bg-surface px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-copy">
                      Document type *
                    </label>
                    <select
                      value={uploadCategory}
                      onChange={(e) => setUploadCategory(e.target.value as KnowledgeCategory)}
                      className="w-full rounded-md border border-edge bg-surface px-3 py-2 text-xs"
                    >
                      {uploadCategoryOptions.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {subTab !== 'customer-requirements' && (
                  <div className="space-y-1.5 rounded-lg border border-line bg-wash p-3">
                    <div className="text-[11px] font-semibold text-copy">
                      What does this document apply to? (Document scope)
                    </div>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                      {DOCUMENT_SCOPE_OPTIONS.map((opt) => {
                        const selected = uploadScope === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setUploadScope(opt.value)}
                            className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                              selected
                                ? 'border-brand-dark bg-brand-soft text-ink'
                                : 'border-line bg-surface text-slate-700 hover:bg-wash'
                            }`}
                          >
                            <div className="text-[11px] font-bold">{opt.label}</div>
                            <div className="text-[10px] leading-snug text-slate-500">{opt.description}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <input
                    type="text"
                    value={uploadManufacturer}
                    onChange={(e) => setUploadManufacturer(e.target.value)}
                    placeholder="Manufacturer / Supplier (optional)"
                    className="rounded-md border border-edge bg-surface px-3 py-2 text-xs"
                  />
                  <input
                    type="text"
                    value={uploadModelNumbers}
                    onChange={(e) => setUploadModelNumbers(e.target.value)}
                    placeholder="Model numbers / codes (comma-sep, optional)"
                    className="rounded-md border border-edge bg-surface px-3 py-2 text-xs"
                  />
                  <input
                    type="text"
                    value={uploadVersion}
                    onChange={(e) => setUploadVersion(e.target.value)}
                    placeholder="Version (e.g. 1.0)"
                    className="rounded-md border border-edge bg-surface px-3 py-2 text-xs"
                  />
                  <input
                    type="text"
                    value={uploadSku}
                    onChange={(e) => setUploadSku(e.target.value)}
                    placeholder="Primary SKU / Code (optional)"
                    className="rounded-md border border-edge bg-surface px-3 py-2 text-xs"
                  />
                  <input
                    type="url"
                    value={uploadSourceUrl}
                    onChange={(e) => setUploadSourceUrl(e.target.value)}
                    placeholder="Source URL (optional)"
                    className="rounded-md border border-edge bg-surface px-3 py-2 text-xs"
                  />
                  <input
                    type="text"
                    value={uploadBranchScope}
                    onChange={(e) => setUploadBranchScope(e.target.value)}
                    placeholder="Branch IDs (comma-sep, optional)"
                    className="rounded-md border border-edge bg-surface px-3 py-2 text-xs"
                  />
                </div>

                {subTab !== 'customer-requirements' &&
                  (uploadScope === 'product-category' || uploadScope === 'supplier-portfolio') && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-copy">
                        Applicable product categories (optional)
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {PRODUCT_CATEGORIES.map((cat) => {
                          const active = uploadApplicableCategories.includes(cat);
                          return (
                            <button
                              key={cat}
                              type="button"
                              onClick={() =>
                                toggleStringInList(
                                  uploadApplicableCategories,
                                  cat,
                                  setUploadApplicableCategories,
                                )
                              }
                              className={`rounded-md border px-2 py-1 text-[10px] font-semibold ${
                                active
                                  ? 'border-brand-dark bg-brand-dark text-white'
                                  : 'border-line bg-surface text-copy hover:bg-brand-soft'
                              }`}
                            >
                              {cat}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                {subTab === 'customer-requirements' ? (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <select
                      value={uploadCustomerId}
                      onChange={(e) => setUploadCustomerId(e.target.value)}
                      className="rounded-md border border-edge bg-surface px-3 py-2 text-xs"
                    >
                      <option value="">Link to customer (optional)</option>
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={uploadOppRef}
                      onChange={(e) => setUploadOppRef(e.target.value)}
                      placeholder="Opportunity / Tender Ref (e.g. OPP-2026-047)"
                      className="rounded-md border border-edge bg-surface px-3 py-2 text-xs"
                    />
                  </div>
                ) : (
                  products.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-copy">
                          Linked catalogue products (optional — {uploadLinkedProductIds.length} selected)
                        </span>
                        <input
                          type="text"
                          value={uploadProductSearch}
                          onChange={(e) => setUploadProductSearch(e.target.value)}
                          placeholder="Filter catalogue by name, SKU, or brand…"
                          className="w-64 rounded-md border border-edge bg-surface px-2.5 py-1 text-[11px]"
                        />
                      </div>
                      {uploadLinkedProductIds.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {uploadLinkedProductIds.map((pid) => {
                            const p = productById.get(pid);
                            return (
                              <button
                                key={pid}
                                type="button"
                                onClick={() =>
                                  toggleStringInList(
                                    uploadLinkedProductIds,
                                    pid,
                                    setUploadLinkedProductIds,
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded bg-brand-dark px-2 py-0.5 text-[10px] font-semibold text-white"
                              >
                                {p ? `${p.sku} · ${p.name}` : pid}
                                <X className="h-2.5 w-2.5" />
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-line bg-wash p-2">
                        {filteredUploadProducts.map((p) => {
                          const selected = uploadLinkedProductIds.includes(p.id);
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() =>
                                toggleStringInList(
                                  uploadLinkedProductIds,
                                  p.id,
                                  setUploadLinkedProductIds,
                                )
                              }
                              className={`rounded-md border px-2 py-1 text-[10px] font-semibold transition-colors ${
                                selected
                                  ? 'border-brand-dark bg-brand-dark text-white'
                                  : 'border-line bg-surface text-copy hover:bg-brand-soft'
                              }`}
                            >
                              {p.sku} · {p.name.slice(0, 32)}
                            </button>
                          );
                        })}
                        {filteredUploadProducts.length === 0 && (
                          <span className="text-[11px] text-slate-500">No catalogue products match your filter.</span>
                        )}
                      </div>
                    </div>
                  )
                )}

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <input
                    type="text"
                    value={uploadApplicabilityNotes}
                    onChange={(e) => setUploadApplicabilityNotes(e.target.value)}
                    placeholder="Applicability notes (e.g. Applies to Gen3 models sold in Ethiopia)"
                    className="rounded-md border border-edge bg-surface px-3 py-2 text-xs"
                  />
                  <select
                    value={uploadReplaceDocId}
                    onChange={(e) => setUploadReplaceDocId(e.target.value)}
                    className="rounded-md border border-edge bg-surface px-3 py-2 text-xs"
                  >
                    <option value="">New document (or select existing to replace with new version)</option>
                    {allDocs
                      .filter((d) => !d.isBuiltIn && !d.isArchived)
                      .map((d) => (
                        <option key={d.id} value={d.id}>
                          Replace: {d.title} (v{d.version || '1.0'})
                        </option>
                      ))}
                  </select>
                </div>
                {uploadReplaceDocId && (
                  <input
                    type="text"
                    value={uploadReplaceNote}
                    onChange={(e) => setUploadReplaceNote(e.target.value)}
                    placeholder="Version change note (e.g. Updated 2026 spec revision)"
                    className="w-full rounded-md border border-edge bg-surface px-3 py-2 text-xs"
                  />
                )}
              </>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <input
                type="file"
                accept=".pdf,.txt,.md,.markdown,.html,.htm"
                onChange={handleSelectFile}
                className="text-xs text-slate-600"
              />
              {uploadFilename && (
                <span className="text-xs text-success-dark">
                  Selected: {uploadFilename}
                  {uploadFileSize > 0 ? ` (${(uploadFileSize / 1024).toFixed(0)} KB)` : ''}
                </span>
              )}
            </div>
            {!uploadFileBase64 && (
              <textarea
                rows={4}
                value={uploadTextContent}
                onChange={(e) => setUploadTextContent(e.target.value)}
                placeholder={
                  subTab === 'customer-requirements'
                    ? 'Paste RFP / RFQ / customer requirement lines (each line will be extracted as Needs Review)…'
                    : 'Or paste datasheet, manual, standard, or policy text directly…'
                }
                className="w-full rounded-md border border-edge bg-surface px-3 py-2 text-xs"
              />
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-slate-500">{ACTION_HINTS.saveDocument}</p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowUploadForm(false)}
                  className="rounded-lg border border-edge bg-line px-3 py-1.5 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    uploadingDoc ||
                    (!simplifiedUploadForm && !uploadTitle.trim()) ||
                    (!uploadFileBase64 && !uploadTextContent.trim())
                  }
                  title={ACTION_HINTS.saveDocument}
                  className="rounded-lg bg-brand-dark px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#173f9e] disabled:opacity-50"
                >
                  {uploadingDoc ? 'Processing…' : uploadReplaceDocId ? 'Upload New Version' : ACTIONS.saveDocument}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* Simple Search Bar with Optional Filters */}
      <div className="rounded-xl border border-line bg-surface p-3.5 space-y-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void triggerSearch();
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <SearchField
            label="Search documents"
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder={
              subTab === 'customer-requirements'
                ? 'Search RFPs by title, customer, or keyword…'
                : 'Search datasheets, manuals, or SKUs…'
            }
            className="min-w-[220px] flex-1"
          />
          <button
            type="submit"
            disabled={kbLoading}
            className="rounded-lg bg-ink px-4 py-2 text-xs font-semibold text-white hover:bg-ink disabled:opacity-50"
          >
            {kbLoading ? 'Searching…' : 'Search'}
          </button>
          {!hideFilters && (
          <button
            type="button"
            onClick={() => setShowFilters((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
              showFilters || activeFilterCount > 0
                ? 'border-brand bg-brand-soft text-brand'
                : 'border-edge bg-surface text-copy hover:bg-wash'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </button>
          )}
        </form>

        {!hideFilters && showFilters && (
          <div className="space-y-2.5 border-t border-mist pt-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <FilterSelect
                label="Document type"
                value={filterCategory}
                onChange={setFilterCategory}
                options={[
                  { value: 'ALL', label: 'All types' },
                  ...uploadCategoryOptions.map((c) => ({ value: c, label: c })),
                ]}
              />
              {subTab !== 'customer-requirements' && (
                <FilterSelect
                  label="Applies to"
                  value={filterScope}
                  onChange={setFilterScope}
                  options={[
                    { value: 'ALL', label: 'All scopes' },
                    ...DOCUMENT_SCOPE_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
                  ]}
                />
              )}
              <SearchField
                label="Manufacturer"
                value={filterManufacturer}
                onChange={setFilterManufacturer}
                placeholder="Manufacturer"
              />
              <SearchField
                label={TERMS.productCodeSku}
                value={filterSku}
                onChange={setFilterSku}
                placeholder="SKU"
              />
              <SearchField
                label={subTab === 'customer-requirements' ? 'Tender ref' : 'Product name'}
                value={subTab === 'customer-requirements' ? filterLinkedRef : filterProductName}
                onChange={subTab === 'customer-requirements' ? setFilterLinkedRef : setFilterProductName}
                placeholder={subTab === 'customer-requirements' ? 'Tender / opp ref' : 'Product name'}
              />
              {subTab !== 'customer-requirements' && (
                <FilterSelect
                  label="Product link"
                  value={filterAssociation}
                  onChange={setFilterAssociation}
                  options={[
                    { value: 'ALL', label: 'Any link status' },
                    { value: 'verified', label: 'Linked to product' },
                    { value: 'suggested', label: 'Suggested links' },
                    { value: 'unlinked', label: 'Not linked' },
                  ]}
                />
              )}
              <label className="inline-flex items-center gap-1.5 self-center px-1 text-xs text-copy">
                <input
                  type="checkbox"
                  checked={showArchived}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setShowArchived(next);
                    void triggerSearch({ includeArchived: next });
                  }}
                />
                Include archived
              </label>
            </div>
            {activeFilterCount > 0 && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setFilterCategory('ALL');
                    setFilterScope('ALL');
                    setFilterManufacturer('');
                    setFilterSku('');
                    setFilterProductName('');
                    setFilterLinkedRef('');
                    setFilterAssociation('ALL');
                    setFilterStatus('ALL');
                    setShowArchived(false);
                    void triggerSearch({
                      category: 'ALL',
                      documentScope: 'ALL',
                      manufacturer: '',
                      sku: '',
                      productName: '',
                      linkedRef: '',
                      associationStatus: 'ALL',
                      embeddingStatus: 'ALL',
                      includeArchived: false,
                    });
                  }}
                  className="text-xs font-medium text-brand hover:underline"
                >
                  Clear filters
                </button>
              </div>
            )}
          </div>
        )}

        {kbData?.retrieval && (
          <div className="space-y-3 border-t border-mist pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span>
                {kbData.retrieval.citations.length}{' '}
                {kbData.retrieval.citations.length === 1 ? 'match' : 'matches'} found
              </span>
              {kbData.retrieval.citations.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    onAskWithResults(
                      `Using search_knowledge_base for "${searchQuery}"${filterSku ? ` (SKU ${filterSku})` : ''}, summarize the verified answer with exact document titles, page citations, and whether each source is product-specific or general reference.`,
                    )
                  }
                  className="font-semibold text-brand hover:underline"
                >
                  {ACTIONS.askAmuAboutDocs} →
                </button>
              )}
            </div>
            {kbData.retrieval.insufficientEvidence ? (
              <div className="rounded-lg border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-xs text-warning">
                No matching text found for &ldquo;{searchQuery}&rdquo;. Try a shorter keyword or upload the source document.
              </div>
            ) : (
              <div className="divide-y divide-mist">
                {kbData.retrieval.citations.map((cit) => {
                  const isOpen = inspectedCitation?.chunkId === cit.chunkId;
                  return (
                    <div key={cit.chunkId} className="space-y-1 py-2.5 text-xs">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-ink">{cit.documentTitle}</span>
                          <span className="text-muted">
                            · {cit.category} · p.{cit.pageNumber}
                            {cit.section ? ` · ${cit.section}` : ''}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setInspectedCitation(isOpen ? null : cit)}
                          className="font-medium text-brand hover:underline"
                        >
                          {isOpen ? 'Hide' : 'Details'}
                        </button>
                      </div>
                      <p className="text-copy">{cit.excerpt}</p>
                      {isOpen && (
                        <div className="rounded-md bg-canvas px-2.5 py-1.5 text-[11px] text-muted">
                          Applies to: {getScopeLabel(cit.documentScope)}
                          {cit.productSku ? ` · SKU: ${cit.productSku}` : ''}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Document List */}
      <div className="overflow-hidden rounded-xl border border-line bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-mist px-5 py-3">
          <h3 className="text-sm font-semibold text-ink">
            {subTab === 'product-docs'
              ? 'Product Datasheets & Guides'
              : subTab === 'commercial-resources'
                ? 'Sales & Commercial'
                : subTab === 'customer-requirements'
                  ? 'Customer RFPs & Requirements'
                  : 'Documents'}{' '}
            <span className="font-normal text-muted">({visibleDocs.length})</span>
          </h3>
          <div className="flex items-center gap-3">
            {canManageKb && (
              <button
                type="button"
                disabled={reindexing}
                onClick={() => void onReindex()}
                className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted hover:text-ink disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${reindexing ? 'animate-spin' : ''}`} />
                {reindexing ? 'Updating…' : 'Update search'}
              </button>
            )}
            <button
              type="button"
              onClick={() => void triggerSearch()}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1 text-xs font-medium text-copy hover:bg-wash"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {visibleDocs.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted">
            No documents found.
            {canUploadOnCurrentTab ? ' Click the upload button above to add one.' : ''}
          </p>
        ) : (
          <div className="divide-y divide-mist">
            {documentPage.pageItems.map((doc) => {
              const plainStatus = derivePlainProcessingStatus(doc);
              const hasIssue =
                doc.embeddingStatus === 'failed' ||
                doc.status === 'failed' ||
                doc.extractionStatus === 'needs-ocr';
              const reqs = getDocRequirements(doc);
              const linkedCustomer = doc.linkedCustomerId ? customerById.get(doc.linkedCustomerId) : undefined;
              const verifiedProducts = (doc.linkedProductIds ?? [])
                .map((id) => productById.get(id))
                .filter((p): p is FilteredProduct => Boolean(p));
              const suggestedCandidates = (doc.aiMetadataSuggestions?.candidateProductMatches ?? []).filter(
                (m) => m.status === 'suggested',
              );

              return (
                <div key={doc.id} className={`space-y-2 px-5 py-3.5 ${doc.isArchived ? 'bg-wash' : ''}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <BookOpen className="h-4 w-4 shrink-0 text-muted" />
                        <span className="text-sm font-semibold text-ink">{doc.title}</span>
                        {(hasIssue || plainStatus.tone === 'success') && (
                          <StatusBadge
                            tone={
                              plainStatus.tone === 'danger'
                                ? 'danger'
                                : plainStatus.tone === 'success'
                                  ? 'success'
                                  : 'warning'
                            }
                          >
                            {formatStatusDisplayLabel(plainStatus.label)}
                          </StatusBadge>
                        )}
                        {getDocGroup(doc) !== 'customer-requirements' && suggestedCandidates.length > 0 && (
                          <StatusBadge tone="warning">
                            {suggestedCandidates.length} suggested {suggestedCandidates.length === 1 ? 'link' : 'links'}
                          </StatusBadge>
                        )}
                        {getDocGroup(doc) === 'customer-requirements' && reqs.length > 0 && (
                          <StatusBadge tone={reqs.some((r) => r.reviewStatus === 'pending-review') ? 'warning' : 'info'}>
                            {reqs.length} {reqs.length === 1 ? 'requirement' : 'requirements'}
                          </StatusBadge>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-6 text-xs text-muted">
                        <span>{doc.category}</span>
                        {getDocGroup(doc) !== 'customer-requirements' && doc.manufacturer && (
                          <span>· {doc.manufacturer}</span>
                        )}
                        {formatDocumentVersion(doc.version) && (
                          <span>· {formatDocumentVersion(doc.version)}</span>
                        )}
                        {doc.pageCount !== undefined && (
                          <span>· {doc.pageCount} {doc.pageCount === 1 ? 'page' : 'pages'}</span>
                        )}
                        {linkedCustomer && <span className="text-brand">· {linkedCustomer.name}</span>}
                        {doc.linkedOpportunityRef && (
                          <span className="font-mono text-muted">· {doc.linkedOpportunityRef}</span>
                        )}
                      </div>
                      {getDocGroup(doc) !== 'customer-requirements' &&
                        (verifiedProducts.length > 0 || (doc.applicableCategories?.length ?? 0) > 0) && (
                          <div className="flex flex-wrap gap-1.5 pl-6 pt-0.5">
                            {verifiedProducts.map((lp) => (
                              <span
                                key={lp.id}
                                className="inline-flex items-center gap-1 rounded bg-mist px-2 py-0.5 text-[11px] font-medium text-copy"
                              >
                                <Link2 className="h-2.5 w-2.5 text-brand" />
                                {lp.name} ({lp.sku})
                              </span>
                            ))}
                            {(doc.applicableCategories ?? []).map((cat) => (
                              <span
                                key={cat}
                                className="inline-flex items-center rounded bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand"
                              >
                                {cat}
                              </span>
                            ))}
                          </div>
                        )}
                      {plainStatus.detail && hasIssue && (
                        <p
                          className={`pl-6 text-[11px] ${
                            plainStatus.tone === 'danger' ? 'text-danger' : 'text-warning'
                          }`}
                        >
                          {plainStatus.detail}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {onBuildSolutionFromRfp &&
                        !doc.isArchived &&
                        getDocGroup(doc) === 'customer-requirements' && (
                          <button
                            type="button"
                            onClick={() => onBuildSolutionFromRfp(doc)}
                            className="inline-flex items-center gap-1 rounded-md bg-brand px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-dark"
                          >
                            {buildSolutionButtonLabel || 'Build solution'}
                          </button>
                        )}
                      <button
                        type="button"
                        onClick={() => handleToggleExpand(doc.id)}
                        title={getDocGroup(doc) === 'customer-requirements' ? 'View checklist' : 'View details'}
                        aria-label={getDocGroup(doc) === 'customer-requirements' ? `View checklist for ${doc.title}` : `View details for ${doc.title}`}
                        className="inline-flex items-center justify-center rounded-md border border-line bg-surface p-1.5 text-copy hover:bg-mist"
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </button>
                      {canManageKb && !doc.isArchived && (
                        <>
                          <button
                            type="button"
                            onClick={() => startEditingMetadata(doc)}
                            title="Edit document"
                            aria-label={`Edit ${doc.title}`}
                            className="inline-flex items-center justify-center rounded-md border border-line bg-surface p-1.5 text-copy hover:bg-mist"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          {(doc.embeddingStatus === 'failed' || doc.embeddingStatus === 'pending') &&
                            (doc.chunkCount ?? 0) > 0 && (
                              <button
                                type="button"
                                disabled={retryingEmbDocId === doc.id}
                                onClick={() => void handleRetryEmbedding(doc)}
                                title={retryingEmbDocId === doc.id ? 'Retrying smart search…' : 'Retry smart search'}
                                aria-label={`Retry smart search for ${doc.title}`}
                                className={`inline-flex items-center justify-center rounded-md border p-1.5 disabled:opacity-50 ${
                                  doc.embeddingStatus === 'failed'
                                    ? 'border-danger/35 bg-danger-soft text-danger hover:opacity-90'
                                    : 'border-warning/25 bg-warning-soft text-warning hover:bg-warning-soft'
                                }`}
                              >
                                <RefreshCw className={`h-3.5 w-3.5 ${retryingEmbDocId === doc.id ? 'animate-spin' : ''}`} />
                              </button>
                            )}
                          <button
                            type="button"
                            disabled={reprocessingDocId === doc.id}
                            onClick={() => void onReprocessDoc(doc.id)}
                            title={reprocessingDocId === doc.id ? 'Processing…' : ACTIONS.extractDocAgain}
                            aria-label={`${ACTIONS.extractDocAgain}: ${doc.title}`}
                            className="inline-flex items-center justify-center rounded-md border border-line bg-surface p-1.5 text-copy hover:bg-mist disabled:opacity-50"
                          >
                            <RotateCw className={`h-3.5 w-3.5 ${reprocessingDocId === doc.id ? 'animate-spin' : ''}`} />
                          </button>
                        </>
                      )}
                      {canManageKb && !doc.isBuiltIn && (
                        <button
                          type="button"
                          disabled={archivingDocId === doc.id}
                          onClick={() => void handleArchiveToggle(doc, !doc.isArchived)}
                          title={doc.isArchived ? 'Restore document' : 'Archive document'}
                          aria-label={doc.isArchived ? `Restore ${doc.title}` : `Archive ${doc.title}`}
                          className="inline-flex items-center justify-center rounded-md border border-line bg-surface p-1.5 text-copy hover:bg-mist disabled:opacity-50"
                        >
                          {doc.isArchived ? <RotateCcw className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
                        </button>
                      )}
                      {canManageKb && !doc.isBuiltIn && (
                        <button
                          type="button"
                          onClick={() => void onDeleteDoc(doc.id)}
                          title="Delete document"
                          aria-label={`Delete ${doc.title}`}
                          className="inline-flex items-center justify-center rounded-md p-1.5 text-muted hover:bg-danger-soft hover:text-danger"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {doc.errorMessage && <p className="pl-6 text-xs text-danger">{doc.errorMessage}</p>}
                </div>
              );
            })}
          </div>
        )}

        {visibleDocs.length > 0 && (
          <div className="border-t border-mist px-5 py-2.5">
            <PaginationControls
              page={documentPage.page}
              pageCount={documentPage.pageCount}
              pageSize={documentPage.pageSize}
              totalItems={documentPage.totalItems}
              onPageChange={documentPage.setPage}
              label="documents"
            />
          </div>
        )}
      </div>

      {/* Document Details Modal */}
      {(() => {
        const doc = expandedDocId ? allDocs.find((d) => d.id === expandedDocId) : undefined;
        if (!doc) return null;
        const detail = docDetailsById[doc.id];
        const reqs = getDocRequirements(doc);
        const linkedCustomer = doc.linkedCustomerId ? customerById.get(doc.linkedCustomerId) : undefined;
        const verifiedProducts = (doc.linkedProductIds ?? [])
          .map((id) => productById.get(id))
          .filter((p): p is FilteredProduct => Boolean(p));
        const activePageNum = activePreviewPageByDoc[doc.id] ?? detail?.pages[0]?.pageNumber ?? 1;
        const activePreviewPage = detail?.pages.find((p) => p.pageNumber === activePageNum);

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="doc-details-modal-title"
            className="amu-overlay fixed inset-0 z-50 flex items-center justify-center p-4"
            onClick={() => setExpandedDocId(null)}
          >
            <div
              className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal header */}
              <div className="flex items-start justify-between gap-4 border-b border-line bg-wash px-6 py-4">
                <div className="min-w-0 space-y-1">
                  <h2 id="doc-details-modal-title" className="text-base font-semibold text-ink">
                    {doc.title}
                  </h2>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                    <span>{doc.category}</span>
                    {doc.manufacturer && <span>· {doc.manufacturer}</span>}
                    {formatDocumentVersion(doc.version) && (
                      <span>· {formatDocumentVersion(doc.version)}</span>
                    )}
                    {doc.pageCount !== undefined && (
                      <span>· {doc.pageCount} {doc.pageCount === 1 ? 'page' : 'pages'}</span>
                    )}
                    {linkedCustomer && <span className="text-brand">· {linkedCustomer.name}</span>}
                    {doc.linkedOpportunityRef && (
                      <span className="font-mono">· {doc.linkedOpportunityRef}</span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {canManageKb && !doc.isArchived && (
                    <button
                      type="button"
                      onClick={() => {
                        setExpandedDocId(null);
                        startEditingMetadata(doc);
                      }}
                      title="Edit document"
                      aria-label={`Edit ${doc.title}`}
                      className="inline-flex items-center justify-center rounded-lg border border-edge bg-surface p-1.5 text-copy hover:bg-mist"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setExpandedDocId(null)}
                    aria-label="Close document details"
                    className="rounded-lg p-1.5 text-muted hover:bg-mist hover:text-ink"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Modal body */}
              <div className="flex-1 space-y-4 overflow-y-auto bg-wash p-6 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
                  <span>
                    Last updated:{' '}
                    <span className="font-medium text-ink">
                      {doc.lastProcessedAt
                        ? new Date(doc.lastProcessedAt).toLocaleDateString()
                        : doc.updatedAt
                          ? new Date(doc.updatedAt).toLocaleDateString()
                          : '—'}
                    </span>
                  </span>
                  {doc.applicabilityNotes && (
                    <span>
                      Note: <span className="font-medium text-ink">{doc.applicabilityNotes}</span>
                    </span>
                  )}
                </div>

                {getDocGroup(doc) !== 'customer-requirements' && verifiedProducts.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-muted">Linked products:</span>
                    {verifiedProducts.map((lp) => (
                      <span
                        key={lp.id}
                        className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-ink"
                      >
                        <Link2 className="h-2.5 w-2.5 text-brand" />
                        {lp.name} ({lp.sku})
                      </span>
                    ))}
                  </div>
                )}

                {doc.embeddingError && (
                  <div className="rounded-md border border-danger/35 bg-danger-soft px-3 py-2 text-[11px] text-danger">
                    <strong>Search update note:</strong> {doc.embeddingError}
                  </div>
                )}

                {/* Suggested Product Matches (datasheets/product docs only — never RFP/RFQ) */}
                {getDocGroup(doc) !== 'customer-requirements' && (
                <div className="space-y-2 rounded-xl border border-line bg-surface p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                      <Sparkles className="h-3.5 w-3.5 text-brand" />
                      Suggested Product Matches
                    </div>
                    {canManageKb && !doc.isArchived && (
                      <button
                        type="button"
                        disabled={suggestingDocId === doc.id}
                        onClick={() => void handleSuggestMetadata(doc)}
                        className="rounded-md border border-edge bg-surface px-2.5 py-1 text-[11px] font-medium text-copy hover:bg-mist disabled:opacity-50"
                      >
                        {suggestingDocId === doc.id ? 'Checking…' : 'Find Matching Products'}
                      </button>
                    )}
                  </div>
                  {doc.aiMetadataSuggestions ? (
                    <div className="space-y-2 text-[11px] text-copy">
                      {(doc.aiMetadataSuggestions.suggestedManufacturer ||
                        doc.aiMetadataSuggestions.suggestedModelNumbers.length > 0 ||
                        doc.aiMetadataSuggestions.suggestedProductCodes.length > 0 ||
                        doc.aiMetadataSuggestions.suggestedTechnologies.length > 0 ||
                        doc.aiMetadataSuggestions.suggestedWarranty) && (
                        <div className="space-y-1">
                          {doc.aiMetadataSuggestions.suggestedManufacturer && (
                            <div><span className="font-medium text-ink">Brand:</span> {doc.aiMetadataSuggestions.suggestedManufacturer}</div>
                          )}
                          {doc.aiMetadataSuggestions.suggestedModelNumbers.length > 0 && (
                            <div>
                              <span className="font-medium text-ink">Models mentioned:</span>{' '}
                              {doc.aiMetadataSuggestions.suggestedModelNumbers.join(', ')}
                            </div>
                          )}
                          {doc.aiMetadataSuggestions.suggestedProductCodes.length > 0 && (
                            <div>
                              <span className="font-medium text-ink">Product codes:</span>{' '}
                              {doc.aiMetadataSuggestions.suggestedProductCodes.join(', ')}
                            </div>
                          )}
                          {doc.aiMetadataSuggestions.suggestedTechnologies.length > 0 && (
                            <div>
                              <span className="font-medium text-ink">Features:</span>{' '}
                              {doc.aiMetadataSuggestions.suggestedTechnologies.join(', ')}
                            </div>
                          )}
                          {doc.aiMetadataSuggestions.suggestedWarranty && (
                            <div><span className="font-medium text-ink">Warranty details:</span> {doc.aiMetadataSuggestions.suggestedWarranty}</div>
                          )}
                        </div>
                      )}
                      {doc.aiMetadataSuggestions.candidateProductMatches.length > 0 ? (
                        <div className="space-y-1.5 pt-1">
                          <div className="font-medium text-ink">Matching products:</div>
                          {doc.aiMetadataSuggestions.candidateProductMatches.map((cand) => (
                            <div
                              key={cand.productId}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-wash px-3 py-2"
                            >
                              <div>
                                <span className="font-semibold text-ink">{cand.name}</span>{' '}
                                <span className="text-muted">({cand.sku})</span>
                                {cand.reason && (
                                  <span className="text-muted"> — {cand.reason}</span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <StatusBadge
                                  tone={
                                    cand.status === 'confirmed'
                                      ? 'success'
                                      : cand.status === 'rejected'
                                        ? 'danger'
                                        : 'warning'
                                  }
                                >
                                  {cand.status === 'confirmed'
                                    ? 'Linked'
                                    : cand.status === 'rejected'
                                      ? 'Ignored'
                                      : 'Suggested'}
                                </StatusBadge>
                                {canManageKb && cand.status === 'suggested' && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={savingMetaId === doc.id}
                                      onClick={() => void handleConfirmSuggestedProduct(doc, cand, 'verified')}
                                      className="rounded bg-brand-soft px-2 py-0.5 text-[11px] font-semibold text-brand hover:bg-brand-line"
                                    >
                                      Link
                                    </button>
                                    <button
                                      type="button"
                                      disabled={savingMetaId === doc.id}
                                      onClick={() => void handleConfirmSuggestedProduct(doc, cand, 'rejected')}
                                      className="rounded bg-mist px-2 py-0.5 text-[11px] font-medium text-copy hover:bg-line"
                                    >
                                      Ignore
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="text-muted">
                          No matching products found in the catalogue yet.
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-[11px] text-muted">
                      Click &ldquo;Find Matching Products&rdquo; to check if this document mentions any products in your catalogue.
                    </div>
                  )}
                </div>
                )}

                {/* Version history */}
                {(doc.versionHistory?.length ?? 0) > 0 && (
                  <div className="space-y-1.5 rounded-xl border border-line bg-surface p-4">
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                      <History className="h-3.5 w-3.5 text-muted" />
                      Previous Versions
                    </div>
                    {doc.versionHistory!.map((v, i) => (
                      <div key={i} className="text-[11px] text-muted">
                        <span className="font-semibold text-ink">Version {v.version}</span> · replaced{' '}
                        {new Date(v.replacedAt).toLocaleDateString()}
                        {v.sourceFilename ? ` · ${v.sourceFilename}` : ''}
                        {v.note ? ` — ${v.note}` : ''}
                      </div>
                    ))}
                  </div>
                )}

                {/* Key Specifications */}
                {doc.extractedSpecs && doc.extractedSpecs.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-ink">
                      Key Specifications
                    </div>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {doc.extractedSpecs.map((spec, idx) => (
                        <div key={idx} className="rounded-md border border-line bg-surface px-3 py-2">
                          <span className="font-semibold text-ink">{spec.key}:</span>{' '}
                          <span className="text-copy">{spec.value}</span>{' '}
                          <span className="text-[10px] text-brand">(p.{spec.pageNumber})</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Customer Requirements Review */}
                {getDocGroup(doc) === 'customer-requirements' && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-ink">
                        Checklist
                      </div>
                      <button
                        type="button"
                        disabled={savingMetaId === doc.id}
                        onClick={() => void saveReviewedRequirements(doc)}
                        className="inline-flex items-center gap-1 rounded-md bg-brand px-3 py-1 text-[11px] font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
                      >
                        <Check className="h-3 w-3" />
                        {savingMetaId === doc.id ? 'Saving…' : 'Save Changes'}
                      </button>
                    </div>

                    {reqs.length === 0 ? (
                      <p className="text-muted">No requirements found yet. You can add one below.</p>
                    ) : (
                      <div className="overflow-x-auto rounded-lg border border-line bg-surface">
                        <table className="w-full text-left text-[11px]">
                          <thead className="bg-wash text-copy">
                            <tr>
                              <th className="px-2.5 py-1.5">Code</th>
                              <th className="px-2.5 py-1.5">Requirement</th>
                              <th className="px-2.5 py-1.5">Page</th>
                              <th className="px-2.5 py-1.5">Status</th>
                              <th className="px-2.5 py-1.5">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-mist">
                            {reqs.map((r) => (
                              <tr key={r.id}>
                                <td className="whitespace-nowrap px-2.5 py-2 font-mono font-semibold text-ink">
                                  {r.requirementCode}
                                </td>
                                <td className="px-2.5 py-2">
                                  <input
                                    type="text"
                                    value={r.specification}
                                    onChange={(e) =>
                                      updateLocalReq(doc, r.id, {
                                        specification: e.target.value,
                                        reviewStatus: 'edited',
                                      })
                                    }
                                    className="w-full rounded border border-edge px-2 py-1 text-[11px]"
                                  />
                                  {r.reviewedByName && (
                                    <div className="mt-0.5 text-[10px] text-muted">
                                      Reviewed by {r.reviewedByName}
                                    </div>
                                  )}
                                </td>
                                <td className="whitespace-nowrap px-2.5 py-2 text-muted">p.{r.sourcePage}</td>
                                <td className="whitespace-nowrap px-2.5 py-2">
                                  <StatusBadge
                                    tone={
                                      r.reviewStatus === 'approved' || r.reviewStatus === 'edited'
                                        ? 'success'
                                        : r.reviewStatus === 'rejected'
                                          ? 'danger'
                                          : 'warning'
                                    }
                                  >
                                    {r.reviewStatus.replace('-', ' ')}
                                  </StatusBadge>
                                </td>
                                <td className="whitespace-nowrap px-2.5 py-2">
                                  <div className="flex gap-1">
                                    <button
                                      type="button"
                                      onClick={() => updateLocalReq(doc, r.id, { reviewStatus: 'approved' })}
                                      className="rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-semibold text-brand hover:bg-brand-line"
                                    >
                                      Approve
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => updateLocalReq(doc, r.id, { reviewStatus: 'rejected' })}
                                      className="rounded bg-mist px-1.5 py-0.5 text-[10px] font-medium text-copy hover:bg-line"
                                    >
                                      Remove
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newReqText}
                        onChange={(e) => setNewReqText(e.target.value)}
                        placeholder="Add a requirement…"
                        className="flex-1 rounded-md border border-edge bg-surface px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => addManualReq(doc)}
                        className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-mist"
                      >
                        <Plus className="h-3 w-3" />
                        Add
                      </button>
                    </div>
                  </div>
                )}

                {/* Document Preview */}
                <div className="space-y-2 rounded-xl border border-line bg-surface p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-ink">
                      Document Preview
                    </div>
                    {loadingDetailId === doc.id && (
                      <span className="text-[11px] text-muted">Loading…</span>
                    )}
                  </div>
                  {detail && detail.pages.length > 0 ? (
                    <div className="space-y-2">
                      {detail.pages.length > 1 && (
                        <div className="flex flex-wrap gap-1">
                          {detail.pages.map((pg) => (
                            <button
                              key={pg.pageNumber}
                              type="button"
                              onClick={() =>
                                setActivePreviewPageByDoc((prev) => ({
                                  ...prev,
                                  [doc.id]: pg.pageNumber,
                                }))
                              }
                              className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                                activePageNum === pg.pageNumber
                                  ? 'bg-ink text-white'
                                  : 'bg-mist text-copy hover:bg-line'
                              }`}
                            >
                              Page {pg.pageNumber}
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-md border border-mist bg-wash p-3 text-xs leading-relaxed text-copy">
                        {activePreviewPage?.section && (
                          <div className="mb-1 font-semibold text-ink">
                            {activePreviewPage.section}
                          </div>
                        )}
                        {activePreviewPage?.text || 'No text on this page.'}
                      </div>
                    </div>
                  ) : doc.contentText ? (
                    <p className="max-h-56 overflow-y-auto whitespace-pre-line text-xs leading-relaxed text-copy">
                      {doc.contentText.slice(0, 2000)}
                    </p>
                  ) : (
                    <p className="text-xs text-muted">No preview available for this document.</p>
                  )}
                </div>
              </div>

              {/* Modal footer */}
              <div className="flex items-center justify-end gap-2 border-t border-mist bg-surface px-6 py-3">
                {onBuildSolutionFromRfp &&
                  !doc.isArchived &&
                  getDocGroup(doc) === 'customer-requirements' && (
                    <button
                      type="button"
                      onClick={() => {
                        setExpandedDocId(null);
                        onBuildSolutionFromRfp(doc);
                      }}
                      className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
                    >
                      Use in solution
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => setExpandedDocId(null)}
                  className="rounded-lg border border-edge bg-surface px-4 py-2 text-xs font-medium text-copy hover:bg-mist"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Edit Document Modal */}
      {(() => {
        const doc = editingMetaDocId ? allDocs.find((d) => d.id === editingMetaDocId) : undefined;
        if (!doc || !editDraft) return null;
        const docGroup = getDocGroup(doc);
        const isCustomerReqDoc = docGroup === 'customer-requirements';
        const isProductDoc = docGroup === 'product-docs';
        const editCategoryOptions = isCustomerReqDoc
          ? CUSTOMER_REQUIREMENT_CATEGORIES
          : isProductDoc
            ? PRODUCT_DOC_CATEGORIES
            : COMMERCIAL_RESOURCE_CATEGORIES;
        const closeEdit = () => {
          setEditingMetaDocId(null);
          setEditDraft(null);
        };
        const selectedProducts = editDraft.linkedProductIds
          .map((id) => productById.get(id))
          .filter((p): p is FilteredProduct => Boolean(p));

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="doc-edit-modal-title"
            className="amu-overlay fixed inset-0 z-50 flex items-center justify-center p-4"
            onClick={closeEdit}
          >
            <div
              className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal header */}
              <div className="flex items-start justify-between gap-4 border-b border-mist px-6 py-4">
                <div>
                  <h2 id="doc-edit-modal-title" className="text-base font-semibold text-ink">
                    {isCustomerReqDoc
                      ? 'Edit RFP / RFQ Document'
                      : isProductDoc
                        ? 'Edit Product Document'
                        : 'Edit Commercial Resource'}
                  </h2>
                  <p className="mt-0.5 text-xs text-muted">
                    {isCustomerReqDoc
                      ? 'Update customer document details, customer link, and reference number.'
                      : isProductDoc
                        ? 'Update datasheet details and choose which products it applies to.'
                        : 'Update commercial resource details and applicability.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeEdit}
                  aria-label="Close edit dialog"
                  className="rounded-lg p-1.5 text-muted hover:bg-mist hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Modal body */}
              <div className="flex-1 space-y-4 overflow-y-auto p-6 text-xs">
                <div className="space-y-1">
                  <label className="block font-medium text-copy">Document title</label>
                  <input
                    type="text"
                    value={editDraft.title}
                    onChange={(e) => setEditDraft({ ...editDraft, title: e.target.value })}
                    placeholder="Enter a clear title for this document"
                    className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="block font-medium text-copy">Document type</label>
                    <select
                      value={editDraft.category}
                      onChange={(e) =>
                        setEditDraft({ ...editDraft, category: e.target.value as KnowledgeCategory })
                      }
                      className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                    >
                      {editCategoryOptions.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>

                  {isCustomerReqDoc ? (
                    <>
                      <div className="space-y-1">
                        <label className="block font-medium text-copy">Customer (optional)</label>
                        <select
                          value={editDraft.linkedCustomerId}
                          onChange={(e) =>
                            setEditDraft({ ...editDraft, linkedCustomerId: e.target.value })
                          }
                          className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                        >
                          <option value="">Not linked to a customer</option>
                          {customers.map((c) => (
                            <option key={c.id} value={c.id}>{c.name}</option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1 sm:col-span-2">
                        <label className="block font-medium text-copy">Reference # (optional)</label>
                        <input
                          type="text"
                          value={editDraft.linkedOpportunityRef}
                          onChange={(e) =>
                            setEditDraft({ ...editDraft, linkedOpportunityRef: e.target.value })
                          }
                          placeholder="e.g. RFP-2026-01"
                          className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="space-y-1">
                        <label className="block font-medium text-copy">Applies to</label>
                        <select
                          value={editDraft.documentScope}
                          onChange={(e) =>
                            setEditDraft({
                              ...editDraft,
                              documentScope: e.target.value as KnowledgeDocumentScope,
                            })
                          }
                          className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                        >
                          {DOCUMENT_SCOPE_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>{o.label}</option>
                          ))}
                        </select>
                      </div>

                      {isProductDoc && (
                        <>
                          <div className="space-y-1">
                            <label className="block font-medium text-copy">Brand / manufacturer</label>
                            <input
                              type="text"
                              value={editDraft.manufacturer}
                              onChange={(e) => setEditDraft({ ...editDraft, manufacturer: e.target.value })}
                              placeholder="e.g. HP, Canon, Dell"
                              className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                            />
                          </div>

                          <div className="space-y-1">
                            <label className="block font-medium text-copy">Model numbers</label>
                            <input
                              type="text"
                              value={editDraft.modelNumbers}
                              onChange={(e) => setEditDraft({ ...editDraft, modelNumbers: e.target.value })}
                              placeholder="e.g. M528, imageRUNNER 8500"
                              className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                            />
                          </div>
                        </>
                      )}
                    </>
                  )}
                </div>

                {!isCustomerReqDoc && (
                  <div className="space-y-1">
                    <label className="block font-medium text-copy">Product categories (optional)</label>
                    <input
                      type="text"
                      value={editDraft.applicableCategories}
                      onChange={(e) =>
                        setEditDraft({ ...editDraft, applicableCategories: e.target.value })
                      }
                      placeholder="e.g. Printers, Servers, Storage"
                      className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label className="block font-medium text-copy">Notes (optional)</label>
                  <input
                    type="text"
                    value={editDraft.applicabilityNotes}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, applicabilityNotes: e.target.value })
                    }
                    placeholder={
                      isCustomerReqDoc
                        ? 'Any context about this customer request…'
                        : 'When should the team use this document?'
                    }
                    className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  />
                </div>

                {/* Linked products checklist — strictly for product datasheets & tech docs */}
                {isProductDoc && (
                  <div className="space-y-2.5 border-t border-mist pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-ink">
                          Linked products ({editDraft.linkedProductIds.length})
                        </div>
                        <p className="text-[11px] text-muted">
                          Select products so this document appears on their product page.
                        </p>
                      </div>
                    </div>

                    {selectedProducts.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {selectedProducts.map((p) => (
                          <span
                            key={p.id}
                            className="inline-flex items-center gap-1.5 rounded-md bg-brand-soft px-2.5 py-1 text-[11px] font-medium text-brand"
                          >
                            {p.name} ({p.sku})
                            <button
                              type="button"
                              onClick={() =>
                                setEditDraft({
                                  ...editDraft,
                                  linkedProductIds: editDraft.linkedProductIds.filter((id) => id !== p.id),
                                })
                              }
                              aria-label={`Unlink ${p.name}`}
                              className="hover:text-ink"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}

                    <input
                      type="text"
                      value={editProductSearch}
                      onChange={(e) => setEditProductSearch(e.target.value)}
                      placeholder="Search products by name or SKU…"
                      className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                    />

                    <div className="max-h-52 divide-y divide-mist overflow-y-auto rounded-lg border border-line bg-surface">
                      {filteredEditProducts.length === 0 ? (
                        <div className="px-3 py-4 text-center text-[11px] text-muted">
                          No matching products found.
                        </div>
                      ) : (
                        filteredEditProducts.map((p) => {
                          const selected = editDraft.linkedProductIds.includes(p.id);
                          return (
                            <label
                              key={p.id}
                              className={`flex cursor-pointer items-center gap-2.5 px-3 py-2 transition-colors ${
                                selected ? 'bg-brand-soft' : 'hover:bg-wash'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={selected}
                                onChange={() =>
                                  setEditDraft({
                                    ...editDraft,
                                    linkedProductIds: selected
                                      ? editDraft.linkedProductIds.filter((id) => id !== p.id)
                                      : [...editDraft.linkedProductIds, p.id],
                                  })
                                }
                                className="h-3.5 w-3.5 rounded border-edge accent-brand"
                              />
                              <span className="min-w-0 flex-1 truncate font-medium text-ink">
                                {p.name}
                              </span>
                              <span className="shrink-0 font-mono text-[11px] text-muted">
                                {p.sku}
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Modal footer */}
              <div className="flex items-center justify-end gap-2 border-t border-mist bg-surface px-6 py-3">
                <button
                  type="button"
                  onClick={closeEdit}
                  className="rounded-lg border border-edge bg-surface px-4 py-2 text-xs font-medium text-copy hover:bg-mist"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingMetaId === doc.id || !editDraft.title.trim()}
                  onClick={() => void saveMetadataEdits(doc)}
                  className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
                >
                  {savingMetaId === doc.id ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
