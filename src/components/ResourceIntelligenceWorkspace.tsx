import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Briefcase,
  Check,
  ChevronDown,
  ChevronUp,
  FileText,
  FileUp,
  Link2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import { ACTION_HINTS, ACTIONS, TERMS } from '../lib/terminology.ts';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import type {
  ExtractedRequirementItem,
  FilteredProduct,
  KnowledgeCategory,
  KnowledgeDoc,
  KnowledgeResourceGroup,
} from '../types/enterprise.ts';
import {
  FilePickerField,
  FilterSelect,
  PaginationControls,
  SearchField,
  StatusBadge,
} from './ui/WorkspacePrimitives.tsx';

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
  };
  canManageKnowledge: boolean;
  canUploadCustomerRequirements?: boolean;
}

const PRODUCT_DOC_CATEGORIES: KnowledgeCategory[] = [
  'Product Datasheet',
  'Product Catalogue',
  'Product Manual',
  'Installation Guide',
  'Troubleshooting Guide',
  'Warranty Policy',
  'Technical Certificate',
];

const COMMERCIAL_CATEGORIES: KnowledgeCategory[] = [
  'Pricing Policy',
  'Sales Playbook',
  'Warranty Policy',
  'Service SOP',
];

const CUSTOMER_REQ_CATEGORIES: KnowledgeCategory[] = [
  'Customer RFP',
  'Customer RFQ',
  'Customer Requirements',
  'Clarification Document',
];

const ALL_CATEGORIES: KnowledgeCategory[] = Array.from(
  new Set([...PRODUCT_DOC_CATEGORIES, ...COMMERCIAL_CATEGORIES, ...CUSTOMER_REQ_CATEGORIES]),
);

function getDocGroup(doc: KnowledgeDoc): KnowledgeResourceGroup {
  if (doc.resourceGroup) return doc.resourceGroup;
  if (CUSTOMER_REQ_CATEGORIES.includes(doc.category)) return 'customer-requirements';
  if (doc.category === 'Pricing Policy' || doc.category === 'Sales Playbook' || doc.category === 'Service SOP') {
    return 'commercial-resources';
  }
  return 'product-docs';
}

interface Props {
  initialTab?: ResourceWorkspaceTab;
  products: FilteredProduct[];
  customers: Array<{ id: string; name: string }>;
  branchFilter?: string;
  canManageKb: boolean;
  canViewCostsAndMargins: boolean;
  kbData: KnowledgeApiPayload | null;
  kbLoading: boolean;
  kbError: string;
  kbNotice: string;
  onSearch: (params: {
    q: string;
    category: string;
    sku: string;
    productName: string;
    resourceGroup: string;
    linkedRef: string;
  }) => Promise<void>;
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
  fallbackDocs: KnowledgeDoc[];
}

export const ResourceIntelligenceWorkspace: React.FC<Props> = ({
  initialTab = 'product-docs',
  products,
  customers,
  canManageKb,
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
  onSetNotice,
  onSetError,
  fallbackDocs,
}) => {
  const [subTab, setSubTab] = useState<ResourceWorkspaceTab>(initialTab);
  const [showUploadForm, setShowUploadForm] = useState(false);

  // Unified search / filter controls
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCategory, setFilterCategory] = useState('ALL');
  const [filterSku, setFilterSku] = useState('');
  const [filterProductName, setFilterProductName] = useState('');
  const [filterLinkedRef, setFilterLinkedRef] = useState('');
  const [inspectedCitation, setInspectedCitation] = useState<KnowledgeSearchCitation | null>(null);

  // Upload form
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadCategory, setUploadCategory] = useState<KnowledgeCategory>('Product Datasheet');
  const [uploadManufacturer, setUploadManufacturer] = useState('');
  const [uploadSku, setUploadSku] = useState('');
  const [uploadModel, setUploadModel] = useState('');
  const [uploadVersion, setUploadVersion] = useState('1.0');
  const [uploadBranchScope, setUploadBranchScope] = useState('');
  const [uploadFilename, setUploadFilename] = useState('');
  const [uploadFileSize, setUploadFileSize] = useState<number | undefined>(undefined);
  const [uploadSourceUrl, setUploadSourceUrl] = useState('');
  const [uploadMimeType, setUploadMimeType] = useState('text/plain');
  const [uploadFileBase64, setUploadFileBase64] = useState('');
  const [uploadTextContent, setUploadTextContent] = useState('');
  const [uploadLinkedProductIds, setUploadLinkedProductIds] = useState<string[]>([]);
  const [uploadCustomerId, setUploadCustomerId] = useState('');
  const [uploadOppRef, setUploadOppRef] = useState('');

  // Expandable doc details / linking / requirement review
  const [expandedDocId, setExpandedDocId] = useState<string | null>(null);
  const [editingLinksDocId, setEditingLinksDocId] = useState<string | null>(null);
  const [draftProductIds, setDraftProductIds] = useState<string[]>([]);
  const [savingMetaId, setSavingMetaId] = useState<string | null>(null);
  const [draftRequirementsByDoc, setDraftRequirementsByDoc] = useState<
    Record<string, ExtractedRequirementItem[]>
  >({});
  const [newReqText, setNewReqText] = useState('');

  useEffect(() => {
    setSubTab(initialTab);
    if (initialTab === 'customer-requirements') {
      setUploadCategory('Customer RFP');
    } else if (initialTab === 'commercial-resources') {
      setUploadCategory('Sales Playbook');
    } else if (initialTab === 'product-docs') {
      setUploadCategory('Product Datasheet');
    }
  }, [initialTab]);

  const allDocs = kbData?.documents ?? fallbackDocs;
  const visibleDocs = useMemo(() => {
    if (subTab === 'search') return allDocs;
    return allDocs.filter((d) => getDocGroup(d) === subTab);
  }, [allDocs, subTab]);

  const documentPage = usePaginatedItems(visibleDocs, 8);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const customerById = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);

  const counts = useMemo(() => {
    const productDocs = allDocs.filter((d) => getDocGroup(d) === 'product-docs').length;
    const commercial = allDocs.filter((d) => getDocGroup(d) === 'commercial-resources').length;
    const reqs = allDocs.filter((d) => getDocGroup(d) === 'customer-requirements').length;
    return { productDocs, commercial, reqs };
  }, [allDocs]);

  const indexStatus = kbData?.indexStatus;
  const vectorsGenerated = Boolean(indexStatus?.vectorsGenerated ?? (indexStatus?.vectorCount ?? 0) > 0);
  const isHybridActive = Boolean(indexStatus?.embeddingConfigured && vectorsGenerated);

  const canUploadOnCurrentTab =
    canManageKb || (subTab === 'customer-requirements' && Boolean(kbData?.canUploadCustomerRequirements));

  const uploadCategoryOptions =
    subTab === 'customer-requirements'
      ? CUSTOMER_REQ_CATEGORIES
      : subTab === 'commercial-resources'
        ? COMMERCIAL_CATEGORIES
        : subTab === 'product-docs'
          ? PRODUCT_DOC_CATEGORIES
          : ALL_CATEGORIES;

  function applySelectedFile(file: File) {
    setUploadFilename(file.name);
    setUploadFileSize(file.size);
    setUploadMimeType(file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'text/plain'));
    if (!uploadTitle.trim()) {
      setUploadTitle(file.name.replace(/\.[^/.]+$/, ''));
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setUploadFileBase64(reader.result);
        setUploadTextContent('');
      }
    };
    reader.readAsDataURL(file);
  }

  function clearSelectedFile() {
    setUploadFilename('');
    setUploadFileSize(undefined);
    setUploadFileBase64('');
  }

  function toggleProductChip(list: string[], id: string, setter: (next: string[]) => void) {
    setter(list.includes(id) ? list.filter((item) => item !== id) : [...list, id]);
  }

  async function handleSubmitUpload(e: React.FormEvent) {
    e.preventDefault();
    const effectiveFilename =
      uploadFilename.trim() || `${uploadTitle.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'document'}.txt`;
    const linkedSkus = uploadLinkedProductIds
      .map((id) => productById.get(id)?.sku)
      .filter((s): s is string => Boolean(s));

    const body: Record<string, unknown> = {
      title: uploadTitle.trim(),
      category: uploadCategory,
      resourceGroup:
        subTab === 'search'
          ? CUSTOMER_REQ_CATEGORIES.includes(uploadCategory)
            ? 'customer-requirements'
            : COMMERCIAL_CATEGORIES.includes(uploadCategory)
              ? 'commercial-resources'
              : 'product-docs'
          : subTab,
      sourceFilename: effectiveFilename,
      mimeType: uploadFileBase64 ? uploadMimeType : 'text/plain',
    };
    if (uploadFileBase64) body.fileBase64 = uploadFileBase64;
    else body.textContent = uploadTextContent;
    if (uploadManufacturer.trim()) body.manufacturer = uploadManufacturer.trim();
    if (uploadSku.trim()) body.productSku = uploadSku.trim();
    if (uploadModel.trim()) body.model = uploadModel.trim();
    if (uploadVersion.trim()) body.version = uploadVersion.trim();
    if (uploadLinkedProductIds.length > 0) {
      body.linkedProductIds = uploadLinkedProductIds;
      body.linkedSkus = Array.from(new Set([...linkedSkus, ...(uploadSku.trim() ? [uploadSku.trim()] : [])]));
    }
    if (uploadCustomerId) body.linkedCustomerId = uploadCustomerId;
    if (uploadOppRef.trim()) body.linkedOpportunityRef = uploadOppRef.trim();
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
      setUploadFileSize(undefined);
      setUploadSourceUrl('');
      setUploadFileBase64('');
      setUploadTextContent('');
      setUploadLinkedProductIds([]);
      setUploadCustomerId('');
      setUploadOppRef('');
      setShowUploadForm(false);
    }
  }

  async function saveProductLinks(doc: KnowledgeDoc) {
    setSavingMetaId(doc.id);
    onSetError('');
    try {
      const linkedSkus = draftProductIds
        .map((id) => productById.get(id)?.sku)
        .filter((s): s is string => Boolean(s));
      await apiRequestJson(`/api/knowledge/documents/${encodeURIComponent(doc.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          linkedProductIds: draftProductIds,
          linkedSkus,
        }),
      });
      onSetNotice(`Updated product links for "${doc.title}" (${draftProductIds.length} linked product(s)).`);
      setEditingLinksDocId(null);
      await onRefresh();
    } catch (err) {
      onSetError(err instanceof Error ? err.message : 'Failed to update product links.');
    } finally {
      setSavingMetaId(null);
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
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{kbError}</span>
        </div>
      )}
      {kbNotice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
          {kbNotice}
        </div>
      )}

      {/* Sub-navigation across the 4 Resources & Product Intelligence views */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#b7cef0] bg-[#edf3fb] p-2">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Resources & Product Intelligence views">
          {[
            { id: 'product-docs' as const, label: `Product Documentation (${counts.productDocs})`, icon: <BookOpen className="h-3.5 w-3.5" /> },
            { id: 'commercial-resources' as const, label: `Sales & Commercial (${counts.commercial})`, icon: <Briefcase className="h-3.5 w-3.5" /> },
            { id: 'customer-requirements' as const, label: `Customer Requirements & RFPs (${counts.reqs})`, icon: <FileText className="h-3.5 w-3.5" /> },
            { id: 'search' as const, label: 'Search', icon: <Search className="h-3.5 w-3.5" /> },
          ].map((tab) => {
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#1d4ed8] text-white shadow-xs'
                    : 'bg-white/75 text-[#1e3e6b] hover:bg-white'
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {canUploadOnCurrentTab && (
            <button
              type="button"
              onClick={() => setShowUploadForm((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0ca678] px-3 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#098c65]"
            >
              {showUploadForm ? <X className="h-3.5 w-3.5" /> : <FileUp className="h-3.5 w-3.5" />}
              {showUploadForm ? 'Close form' : subTab === 'customer-requirements' ? 'Upload RFP / Requirements' : 'Add document'}
            </button>
          )}
        </div>
      </div>

      {/* Honest RAG / Vector Search Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#c5d7ee] bg-white px-4 py-2.5 text-[11px] text-[#335074]">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone="info">Indexing: Enabled</StatusBadge>
          <StatusBadge tone={indexStatus?.embeddingConfigured ? 'success' : 'warning'}>
            Embeddings: {indexStatus?.embeddingConfigured ? 'Configured' : 'Not configured'}
          </StatusBadge>
          <StatusBadge tone={vectorsGenerated ? 'success' : 'warning'}>
            Vectors generated: {indexStatus?.vectorCount ?? 0}
          </StatusBadge>
          <StatusBadge tone={isHybridActive ? 'success' : 'neutral'}>
            Active search: {isHybridActive ? `${TERMS.referenceDocumentSearch} (Smart + Keyword)` : `${TERMS.referenceDocumentSearch} (Keyword only)`}
          </StatusBadge>
        </div>
        {canManageKb && (
          <button
            type="button"
            disabled={reindexing}
            onClick={() => void onReindex()}
            className="inline-flex items-center gap-1 font-semibold text-[#1d4ed8] hover:underline disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${reindexing ? 'animate-spin' : ''}`} />
            {reindexing ? 'Updating…' : ACTIONS.updateDocumentSearch}
          </button>
        )}
      </div>
      {indexStatus?.modeExplanation && !isHybridActive && (
        <p className="px-1 text-[11px] text-[#536c8c]">{indexStatus.modeExplanation}</p>
      )}

      {subTab === 'commercial-resources' && !canViewCostsAndMargins && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          Confidential pricing and margin policy documents are hidden for your current role permissions.
        </div>
      )}

      {/* Upload Form */}
      {canUploadOnCurrentTab && showUploadForm && (
        <form onSubmit={handleSubmitUpload} className="amu-section-band overflow-hidden rounded-xl text-xs">
          <div className="flex items-center justify-between border-b border-[#a2dfc3] bg-[#dcf6ea] px-5 py-3">
            <h3 className="text-sm font-bold text-[#0a4d3c]">
              {subTab === 'customer-requirements'
                ? 'Upload Customer RFP / Requirements Document'
                : subTab === 'commercial-resources'
                  ? 'Add Sales & Commercial Resource'
                  : 'Add Product Documentation'}
            </h3>
            <span className="text-[11px] font-medium text-[#1c6351]">PDF, TXT, Markdown, or HTML</span>
          </div>
          <div className="space-y-3 p-5">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <input
                type="text"
                required
                value={uploadTitle}
                onChange={(e) => setUploadTitle(e.target.value)}
                placeholder="Document title *"
                className="rounded-md border border-[#b0c6e3] bg-white px-3 py-2 text-xs sm:col-span-2"
              />
              <select
                value={uploadCategory}
                onChange={(e) => setUploadCategory(e.target.value as KnowledgeCategory)}
                className="rounded-md border border-[#b0c6e3] bg-white px-3 py-2 text-xs"
              >
                {uploadCategoryOptions.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <input
                type="text"
                value={uploadManufacturer}
                onChange={(e) => setUploadManufacturer(e.target.value)}
                placeholder="Manufacturer / Source"
                className="rounded-md border border-[#b0c6e3] bg-white px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={uploadSku}
                onChange={(e) => setUploadSku(e.target.value)}
                placeholder="Product Code / SKU (optional)"
                className="rounded-md border border-[#b0c6e3] bg-white px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={uploadVersion}
                onChange={(e) => setUploadVersion(e.target.value)}
                placeholder="Version (e.g. 1.0)"
                className="rounded-md border border-[#b0c6e3] bg-white px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={uploadModel}
                onChange={(e) => setUploadModel(e.target.value)}
                placeholder="Model (optional)"
                className="rounded-md border border-[#b0c6e3] bg-white px-3 py-2 text-xs"
              />
              <input
                type="url"
                value={uploadSourceUrl}
                onChange={(e) => setUploadSourceUrl(e.target.value)}
                placeholder="Source URL (optional)"
                className="rounded-md border border-[#b0c6e3] bg-white px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={uploadBranchScope}
                onChange={(e) => setUploadBranchScope(e.target.value)}
                placeholder="Branch IDs (comma-sep)"
                className="rounded-md border border-[#b0c6e3] bg-white px-3 py-2 text-xs"
              />
            </div>

            {subTab === 'customer-requirements' ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <select
                  value={uploadCustomerId}
                  onChange={(e) => setUploadCustomerId(e.target.value)}
                  className="rounded-md border border-[#b0c6e3] bg-white px-3 py-2 text-xs"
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
                  placeholder="Opportunity / Tender Ref (e.g. ALTA-2026-047)"
                  className="rounded-md border border-[#b0c6e3] bg-white px-3 py-2 text-xs"
                />
              </div>
            ) : (
              products.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#1e3e6b]">
                    Link to Odoo / Catalog products (select one or more):
                  </div>
                  <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-[#c5d7ee] bg-[#f8fbff] p-2">
                    {products.slice(0, 40).map((p) => {
                      const selected = uploadLinkedProductIds.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => toggleProductChip(uploadLinkedProductIds, p.id, setUploadLinkedProductIds)}
                          className={`rounded-md border px-2 py-1 text-[10px] font-semibold transition-colors ${
                            selected
                              ? 'border-[#1d4ed8] bg-[#1d4ed8] text-white'
                              : 'border-[#c5d7ee] bg-white text-[#23436e] hover:bg-[#e8f0fc]'
                          }`}
                        >
                          {p.sku} · {p.name.slice(0, 26)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )
            )}

            <FilePickerField
              accept=".pdf,.txt,.md,.markdown,.html,.htm"
              selectedFilename={uploadFilename}
              selectedFileSize={uploadFileSize}
              hint="Supported: PDF, TXT, MD, HTML (max 10 MB). Or paste text below."
              onFileSelect={applySelectedFile}
              onClear={clearSelectedFile}
            />
            {!uploadFileBase64 && (
              <textarea
                rows={4}
                value={uploadTextContent}
                onChange={(e) => setUploadTextContent(e.target.value)}
                placeholder={
                  subTab === 'customer-requirements'
                    ? 'Paste RFP / RFQ / customer requirement lines (each line will be extracted as pending-review for human verification)…'
                    : 'Or paste datasheet, manual, or policy text directly…'
                }
                className="w-full rounded-md border border-[#b0c6e3] bg-white px-3 py-2 text-xs"
              />
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-slate-500">{ACTION_HINTS.saveDocument}</p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowUploadForm(false)}
                  className="rounded-lg border border-[#bfd1ea] bg-[#e6eef8] px-3 py-1.5 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploadingDoc || !uploadTitle.trim() || (!uploadFileBase64 && !uploadTextContent.trim())}
                  title={ACTION_HINTS.saveDocument}
                  className="rounded-lg bg-[#1d4ed8] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#173f9e] disabled:opacity-50"
                >
                  {uploadingDoc ? 'Saving…' : ACTIONS.saveDocument}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* Search & Filters Card */}
      <div className="amu-section-band overflow-hidden rounded-xl">
        <div className="border-b border-[#b9cde8] bg-[#e3edfc] px-5 py-2.5">
          <h3 className="text-xs font-bold uppercase tracking-wide text-[#173f7d]">
            {subTab === 'search' ? TERMS.referenceDocumentSearch : 'Filter Documents'}
          </h3>
        </div>
        <div className="space-y-3 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void onSearch({
                q: searchQuery,
                category: filterCategory,
                sku: filterSku,
                productName: filterProductName,
                resourceGroup: subTab === 'search' ? 'ALL' : subTab,
                linkedRef: filterLinkedRef,
              });
            }}
            className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-6"
          >
            <SearchField
              label="Search resources"
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Search specs, RFPs, warranties, manuals…"
              className="lg:col-span-2"
            />
            <FilterSelect
              label="Category"
              value={filterCategory}
              onChange={setFilterCategory}
              options={[
                { value: 'ALL', label: 'All categories' },
                ...uploadCategoryOptions.map((c) => ({ value: c, label: c })),
              ]}
            />
            <SearchField
              label={TERMS.productCodeSku}
              value={filterSku}
              onChange={setFilterSku}
              placeholder="Product Code (SKU)"
            />
            <SearchField
              label="Product name or linked ref"
              value={subTab === 'customer-requirements' ? filterLinkedRef : filterProductName}
              onChange={subTab === 'customer-requirements' ? setFilterLinkedRef : setFilterProductName}
              placeholder={subTab === 'customer-requirements' ? 'Opportunity / Tender ref' : 'Product name'}
            />
            <button
              type="submit"
              disabled={kbLoading}
              className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#173f9e] disabled:opacity-50"
            >
              {kbLoading ? 'Searching…' : 'Search'}
            </button>
          </form>

          {kbData?.retrieval && (
            <div className="space-y-3 border-t border-[#cad9ee] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <span>
                  {kbData.retrieval.citations.length} result(s) ·{' '}
                  {kbData.retrieval.retrievalMode === 'hybrid' ? 'Hybrid retrieval' : 'Lexical fallback'}
                </span>
                  {kbData.retrieval.citations.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      onAskWithResults(
                        `Using search_knowledge_base for "${searchQuery}"${filterSku ? ` (SKU ${filterSku})` : ''}, summarize the verified answer with exact document titles and page citations.`,
                      )
                    }
                    className="font-semibold text-[#1d4ed8] hover:underline"
                  >
                    {ACTIONS.askAmuAboutDocs} →
                  </button>
                )}
              </div>
              {kbData.retrieval.insufficientEvidence ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                  No matching evidence found for &ldquo;{searchQuery}&rdquo;. Do not assume compliance without uploading or linking the source document.
                </div>
              ) : (
                <div className="divide-y divide-[#d4e0ef]">
                  {kbData.retrieval.citations.map((cit) => {
                    const isOpen = inspectedCitation?.chunkId === cit.chunkId;
                    return (
                      <div key={cit.chunkId} className="py-2.5 text-xs space-y-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <div>
                            <span className="font-bold text-[#0e2647]">{cit.documentTitle}</span>
                            <span className="text-slate-500">
                              {' '}· p.{cit.pageNumber} · {cit.category} · score {cit.score}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setInspectedCitation(isOpen ? null : cit)}
                            className="font-semibold text-[#1d4ed8] hover:underline"
                          >
                            {isOpen ? 'Hide' : 'Evidence'}
                          </button>
                        </div>
                        <p className="text-slate-700">{cit.excerpt}</p>
                        {isOpen && (
                          <div className="rounded-lg bg-[#eef4fc] p-2.5 text-[11px] text-slate-600">
                            Chunk: <span className="font-mono">{cit.chunkId}</span> · Method: {cit.retrievalMethod} · SKU: {cit.productSku || '—'}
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
      </div>

      {/* Document List */}
      <div className="amu-section-band overflow-hidden rounded-xl">
        <div className="flex items-center justify-between border-b border-[#a7dad4] bg-[#dcf3ef] px-5 py-3">
          <h3 className="text-sm font-bold text-[#085c56]">
            {subTab === 'product-docs'
              ? 'Product Documentation'
              : subTab === 'commercial-resources'
                ? 'Sales & Commercial Resources'
                : subTab === 'customer-requirements'
                  ? 'Customer Requirements & RFP Documents'
                  : 'All Authorized Resources'}{' '}
            ({visibleDocs.length})
          </h3>
          <button
            type="button"
            onClick={() => void onRefresh()}
            className="inline-flex items-center gap-1 rounded-md border border-[#8ed0c8] bg-white/80 px-2.5 py-1 text-xs font-semibold text-[#085c56] hover:bg-white"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>

        {visibleDocs.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-slate-500">
            No documents in this section yet.
            {canUploadOnCurrentTab ? ' Use the upload button above to add one.' : ''}
          </p>
        ) : (
          <div className="divide-y divide-[#cad9ee]">
            {documentPage.pageItems.map((doc) => {
              const isExpanded = expandedDocId === doc.id;
              const isEditingLinks = editingLinksDocId === doc.id;
              const reqs = getDocRequirements(doc);
              const linkedCustomer = doc.linkedCustomerId ? customerById.get(doc.linkedCustomerId) : undefined;
              const linkedProducts = (doc.linkedProductIds ?? [])
                .map((id) => productById.get(id))
                .filter((p): p is FilteredProduct => Boolean(p));

              return (
                <div key={doc.id} className="px-5 py-3.5 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <BookOpen className="h-4 w-4 shrink-0 text-[#1d4ed8]" />
                        <span className="text-sm font-bold text-[#0e2647]">{doc.title}</span>
                        <StatusBadge tone={doc.status === 'failed' ? 'danger' : doc.status === 'outdated' ? 'warning' : 'success'}>
                          {doc.status ?? 'indexed'}
                        </StatusBadge>
                        {getDocGroup(doc) === 'customer-requirements' && reqs.length > 0 && (
                          <StatusBadge tone={reqs.some((r) => r.reviewStatus === 'pending-review') ? 'warning' : 'info'}>
                            {reqs.length} req(s) · {reqs.filter((r) => r.reviewStatus === 'pending-review').length} pending review
                          </StatusBadge>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-6 text-xs text-slate-500">
                        <span>{doc.category}</span>
                        {doc.productSku && <span className="font-mono text-slate-700">· {doc.productSku}</span>}
                        {doc.manufacturer && <span>· {doc.manufacturer}</span>}
                        {doc.version && <span>· v{doc.version}</span>}
                        {doc.pageCount !== undefined && <span>· {doc.pageCount}p</span>}
                        {linkedCustomer && <span className="text-[#1748a8]">· Customer: {linkedCustomer.name}</span>}
                        {doc.linkedOpportunityRef && (
                          <span className="font-mono text-[#925800]">· Ref: {doc.linkedOpportunityRef}</span>
                        )}
                      </div>
                      {(linkedProducts.length > 0 || (doc.linkedSkus?.length ?? 0) > 0) && (
                        <div className="flex flex-wrap gap-1 pl-6 pt-0.5">
                          {linkedProducts.map((lp) => (
                            <span
                              key={lp.id}
                              className="inline-flex items-center gap-1 rounded bg-[#e8f0fc] px-2 py-0.5 text-[10px] font-semibold text-[#173f7d]"
                            >
                              <Link2 className="h-2.5 w-2.5" />
                              {lp.name} ({lp.sku})
                            </span>
                          ))}
                          {linkedProducts.length === 0 &&
                            (doc.linkedSkus ?? []).map((sku) => (
                              <span
                                key={sku}
                                className="inline-flex items-center gap-1 rounded bg-[#edf3fb] px-2 py-0.5 font-mono text-[10px] text-[#2c4a73]"
                              >
                                {sku}
                              </span>
                            ))}
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setExpandedDocId(isExpanded ? null : doc.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#c5d7ee] bg-white px-2.5 py-1 text-xs font-semibold text-[#173f7d] hover:bg-[#edf3fb]"
                      >
                        {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        {getDocGroup(doc) === 'customer-requirements' ? 'Review Reqs' : 'Specs & Preview'}
                      </button>
                      {canManageKb && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              if (isEditingLinks) {
                                setEditingLinksDocId(null);
                              } else {
                                setEditingLinksDocId(doc.id);
                                setDraftProductIds(doc.linkedProductIds ?? []);
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-[#c5d7ee] bg-white px-2 py-1 text-xs text-[#1e3e6b] hover:bg-[#edf3fb]"
                          >
                            <Link2 className="h-3 w-3" />
                            Link products
                          </button>
                          <button
                            type="button"
                            disabled={reprocessingDocId === doc.id}
                            onClick={() => void onReprocessDoc(doc.id)}
                            className="rounded-md px-2 py-1 text-xs text-slate-600 hover:bg-[#dce8f8] disabled:opacity-50"
                          >
                            {reprocessingDocId === doc.id ? 'Extracting…' : ACTIONS.extractDocAgain}
                          </button>
                          {!doc.isBuiltIn && (
                            <button
                              type="button"
                              onClick={() => void onDeleteDoc(doc.id)}
                              className="rounded-md p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                              aria-label={`Delete ${doc.title}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {isEditingLinks && (
                    <div className="ml-6 space-y-2 rounded-lg border border-[#b7cef0] bg-[#f4f8ff] p-3">
                      <div className="text-[11px] font-bold text-[#173f7d]">
                        Link this document to Odoo / Catalog products (by stable product ID & SKU)
                      </div>
                      <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                        {products.map((p) => {
                          const selected = draftProductIds.includes(p.id);
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => toggleProductChip(draftProductIds, p.id, setDraftProductIds)}
                              className={`rounded-md border px-2 py-1 text-[10px] font-semibold ${
                                selected
                                  ? 'border-[#1d4ed8] bg-[#1d4ed8] text-white'
                                  : 'border-[#c5d7ee] bg-white text-[#23436e]'
                              }`}
                            >
                              {p.sku} · {p.name.slice(0, 24)}
                            </button>
                          );
                        })}
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingLinksDocId(null)}
                          className="rounded px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-200/70"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={savingMetaId === doc.id}
                          onClick={() => void saveProductLinks(doc)}
                          className="rounded bg-[#1d4ed8] px-3 py-1 text-xs font-semibold text-white hover:bg-[#173f9e] disabled:opacity-50"
                        >
                          {savingMetaId === doc.id ? 'Saving…' : 'Save links'}
                        </button>
                      </div>
                    </div>
                  )}

                  {isExpanded && (
                    <div className="ml-6 space-y-3 rounded-lg border border-[#c5d7ee] bg-[#f8fbff] p-3.5 text-xs">
                      {/* Extracted Specs with page evidence */}
                      {doc.extractedSpecs && doc.extractedSpecs.length > 0 && (
                        <div>
                          <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-[#1748a8]">
                            Specifications (with source page)
                          </div>
                          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                            {doc.extractedSpecs.map((spec, idx) => (
                              <div key={idx} className="rounded border border-[#d6e3f3] bg-white px-2.5 py-1.5">
                                <span className="font-semibold text-[#0e2647]">{spec.key}:</span>{' '}
                                <span className="text-slate-700">{spec.value}</span>{' '}
                                <span className="text-[10px] text-[#1d4ed8]">(p.{spec.pageNumber})</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Customer Requirements Extraction & Human Review */}
                      {getDocGroup(doc) === 'customer-requirements' && (
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-[11px] font-bold uppercase tracking-wide text-[#066862]">
                              Extracted Requirements — Human Review Required
                            </div>
                            <button
                              type="button"
                              disabled={savingMetaId === doc.id}
                              onClick={() => void saveReviewedRequirements(doc)}
                              className="inline-flex items-center gap-1 rounded-md bg-[#0ca678] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#098c65] disabled:opacity-50"
                            >
                              <Check className="h-3 w-3" />
                              {savingMetaId === doc.id ? 'Saving…' : 'Save Review'}
                            </button>
                          </div>

                          {reqs.length === 0 ? (
                            <p className="text-slate-500">No requirements extracted automatically. Add one manually below.</p>
                          ) : (
                            <div className="overflow-x-auto rounded-lg border border-[#c5d7ee] bg-white">
                              <table className="w-full text-left text-[11px]">
                                <thead className="bg-[#edf3fb] text-[#2c4a73]">
                                  <tr>
                                    <th className="px-2.5 py-1.5">Code</th>
                                    <th className="px-2.5 py-1.5">Requirement Specification</th>
                                    <th className="px-2.5 py-1.5">Page</th>
                                    <th className="px-2.5 py-1.5">Status</th>
                                    <th className="px-2.5 py-1.5">Actions</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#e1ebf7]">
                                  {reqs.map((r) => (
                                    <tr key={r.id}>
                                      <td className="whitespace-nowrap px-2.5 py-2 font-mono font-semibold text-[#1748a8]">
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
                                          className="w-full rounded border border-[#d6e3f3] px-2 py-1 text-[11px]"
                                        />
                                        {r.reviewedByName && (
                                          <div className="mt-0.5 text-[10px] text-slate-400">
                                            Reviewed by {r.reviewedByName}
                                          </div>
                                        )}
                                      </td>
                                      <td className="whitespace-nowrap px-2.5 py-2 text-slate-600">p.{r.sourcePage}</td>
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
                                          {r.reviewStatus}
                                        </StatusBadge>
                                      </td>
                                      <td className="whitespace-nowrap px-2.5 py-2">
                                        <div className="flex gap-1">
                                          <button
                                            type="button"
                                            onClick={() => updateLocalReq(doc, r.id, { reviewStatus: 'approved' })}
                                            className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-200"
                                          >
                                            Approve
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => updateLocalReq(doc, r.id, { reviewStatus: 'rejected' })}
                                            className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-800 hover:bg-red-200"
                                          >
                                            Reject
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
                              placeholder="Add a missing requirement manually…"
                              className="flex-1 rounded border border-[#b0c6e3] bg-white px-2.5 py-1.5 text-xs"
                            />
                            <button
                              type="button"
                              onClick={() => addManualReq(doc)}
                              className="inline-flex items-center gap-1 rounded border border-[#9fdcd2] bg-[#dcf3ef] px-2.5 py-1.5 text-xs font-semibold text-[#066862] hover:bg-[#c5ece6]"
                            >
                              <Plus className="h-3 w-3" />
                              Add
                            </button>
                          </div>
                        </div>
                      )}

                      {doc.contentText && (
                        <div>
                          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                            Document Excerpt
                          </div>
                          <p className="line-clamp-4 whitespace-pre-line text-[11px] leading-relaxed text-slate-600">
                            {doc.contentText}
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {doc.errorMessage && <p className="pl-6 text-xs text-red-600">{doc.errorMessage}</p>}
                </div>
              );
            })}
          </div>
        )}

        {visibleDocs.length > 0 && (
          <div className="border-t border-[#cad9ee] px-5 py-2.5">
            <PaginationControls
              page={documentPage.page}
              pageCount={documentPage.pageCount}
              pageSize={documentPage.pageSize}
              totalItems={documentPage.totalItems}
              onPageChange={documentPage.setPage}
              label="resources"
            />
          </div>
        )}
      </div>

      <div className="flex items-center gap-1.5 text-xs text-slate-500">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#0ca678]" />
        <span>
          Manufacturer documents and customer RFP documents remain separated by category while sharing one authorized AMU RAG index.
        </span>
      </div>
    </div>
  );
};
