import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, BookOpen, FileText, GitCompare, Package } from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import type { NavigationKey } from '../navigation.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import type {
  AiWorkflowLaunchContext,
  AuthContext,
  EnterpriseRole,
  FilteredProduct,
  KnowledgeDoc,
  RolePermissions,
} from '../types/enterprise.ts';
import { ProductIntelligenceView } from './ProductIntelligenceView.tsx';
import { PRODUCT_DOC_CATEGORIES } from '../lib/documentMetadata.ts';
import {
  ResourceIntelligenceWorkspace,
  type KnowledgeApiPayload,
  type ResourceSearchParams,
  type ResourceWorkspaceTab,
} from './ResourceIntelligenceWorkspace.tsx';
import { KpiCard, PageHeader, StatusBadge, ViewTabs } from './ui/WorkspacePrimitives.tsx';

export type ProductsSection =
  | 'overview'
  | 'catalogue'
  | 'specs'
  | 'documents'
  | 'compatibility';

interface ProductsReferencesWorkspaceProps {
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions: RolePermissions;
  authUid?: string;
  authContext?: AuthContext;
  branchFilter: string;
  section?: ProductsSection;
  hideTabs?: boolean;
  onSelectSection?: (key: NavigationKey) => void;
  initialSubView?: 'catalog' | 'references';
  initialResourceTab?: ResourceWorkspaceTab;
  focusedProductId?: string;
  onClearFocusedProduct?: () => void;
  onOpenDocument: (doc: KnowledgeDoc, page?: number) => void;
  onStartSolutionWithProduct: (product: FilteredProduct) => void;
  onRefreshData: () => Promise<void>;
  onOpenAiWithPrompt: (prompt: string, context?: AiWorkflowLaunchContext) => void;
}

export const ProductsReferencesWorkspace: React.FC<ProductsReferencesWorkspaceProps> = ({
  data,
  role,
  permissions,
  authUid,
  authContext,
  branchFilter,
  section,
  initialSubView = 'catalog',
  initialResourceTab = 'product-docs',
  focusedProductId,
  onClearFocusedProduct,
  onOpenDocument,
  onStartSolutionWithProduct,
  onRefreshData,
  onOpenAiWithPrompt,
}) => {
  const [panelMode, setPanelMode] = useState<'catalogue' | 'documents' | 'compatibility'>(
    section === 'documents' || initialSubView === 'references'
      ? 'documents'
      : section === 'compatibility'
        ? 'compatibility'
        : 'catalogue',
  );
  const [resourceTab, setResourceTab] = useState<ResourceWorkspaceTab>(initialResourceTab);
  const [kbData, setKbData] = useState<KnowledgeApiPayload | null>(null);
  const [kbLoading, setKbLoading] = useState(false);
  const [kbError, setKbError] = useState('');
  const [kbNotice, setKbNotice] = useState('');
  const [reprocessingDocId, setReprocessingDocId] = useState<string | null>(null);
  const [reindexing, setReindexing] = useState(false);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [docContextSku, setDocContextSku] = useState<string>('');

  useEffect(() => {
    if (section === 'documents') setPanelMode('documents');
    else if (section === 'compatibility') setPanelMode('compatibility');
    else if (section === 'catalogue' || section === 'specs' || section === 'overview') {
      setPanelMode('catalogue');
    } else {
      setPanelMode(initialSubView === 'references' ? 'documents' : 'catalogue');
    }
  }, [section, initialSubView]);

  useEffect(() => {
    setResourceTab(initialResourceTab);
  }, [initialResourceTab]);

  const fetchKnowledgeBase = useCallback(
    async (params?: Partial<ResourceSearchParams>) => {
      setKbLoading(true);
      setKbError('');
      try {
        const qs = new URLSearchParams();
        if (branchFilter && branchFilter.toLowerCase() !== 'all') qs.set('branchFilter', branchFilter);
        if (params?.q?.trim()) qs.set('q', params.q.trim());
        if (params?.category && params.category !== 'ALL') qs.set('category', params.category);
        if (params?.sku?.trim()) qs.set('sku', params.sku.trim());
        if (params?.productName?.trim()) qs.set('productName', params.productName.trim());
        if (params?.resourceGroup && params.resourceGroup !== 'ALL') {
          qs.set('resourceGroup', params.resourceGroup);
        }
        if (params?.linkedRef?.trim()) qs.set('linkedOpportunityRef', params.linkedRef.trim());
        if (params?.manufacturer?.trim()) qs.set('manufacturer', params.manufacturer.trim());
        if (params?.documentScope && params.documentScope !== 'ALL') {
          qs.set('documentScope', params.documentScope);
        }
        if (params?.embeddingStatus && params.embeddingStatus !== 'ALL') {
          qs.set('embeddingStatus', params.embeddingStatus);
        }
        if (params?.associationStatus && params.associationStatus !== 'ALL') {
          qs.set('associationStatus', params.associationStatus);
        }
        if (params?.includeArchived) qs.set('includeArchived', 'true');

        const payload = await apiRequestJson<KnowledgeApiPayload>(
          `/api/knowledge/documents${qs.toString() ? `?${qs.toString()}` : ''}`,
          { method: 'GET' },
        );
        setKbData(payload);
      } catch (err) {
        setKbError(err instanceof Error ? err.message : 'Unable to load reference documents.');
      } finally {
        setKbLoading(false);
      }
    },
    [branchFilter],
  );

  useEffect(() => {
    if (!kbData && !kbLoading) {
      void fetchKnowledgeBase();
    }
  }, [kbData, kbLoading, fetchKnowledgeBase]);

  async function handleReprocessDoc(docId: string) {
    setReprocessingDocId(docId);
    setKbError('');
    setKbNotice('');
    try {
      const res = await apiRequestJson<{ document: KnowledgeDoc; chunksCreated: number }>(
        `/api/knowledge/documents/${encodeURIComponent(docId)}/reprocess`,
        { method: 'POST' },
      );
      setKbNotice(`Reprocessed "${res.document.title}" (${res.chunksCreated} chunk(s)).`);
      await fetchKnowledgeBase();
      await onRefreshData();
    } catch (err) {
      setKbError(err instanceof Error ? err.message : 'Failed to reprocess document.');
    } finally {
      setReprocessingDocId(null);
    }
  }

  async function handleDeleteDoc(docId: string) {
    setKbError('');
    setKbNotice('');
    try {
      await apiRequestJson(`/api/knowledge/documents/${encodeURIComponent(docId)}`, {
        method: 'DELETE',
      });
      setKbNotice('Document removed from AMU reference store.');
      await fetchKnowledgeBase();
      await onRefreshData();
    } catch (err) {
      setKbError(err instanceof Error ? err.message : 'Failed to delete document.');
    }
  }

  async function handleReindex() {
    setReindexing(true);
    setKbError('');
    setKbNotice('');
    try {
      const res = await apiRequestJson<{ reindexedDocs?: number; totalVectors?: number; skippedFailed?: number }>(
        '/api/knowledge/reindex',
        { method: 'POST' },
      );
      setKbNotice(
        `Vector index rebuilt (${res.reindexedDocs ?? 0} document(s), ${res.totalVectors ?? 0} vector(s)${res.skippedFailed ? `, ${res.skippedFailed} skipped` : ''}).`,
      );
      await fetchKnowledgeBase();
    } catch (err) {
      setKbError(err instanceof Error ? err.message : 'Index rebuild failed.');
    } finally {
      setReindexing(false);
    }
  }

  const allDocs = kbData?.documents ?? data.knowledgeDocs;
  const activeProductsCount = useMemo(
    () => data.products.filter((p) => !p.lifecycleStatus || p.lifecycleStatus === 'Active').length,
    [data.products],
  );
  const eosProductsCount = useMemo(
    () =>
      data.products.filter((p) =>
        ['EOS', 'EOL', 'End of Sale', 'End of Life', 'Discontinued'].includes(
          String(p.lifecycleStatus ?? ''),
        ),
      ).length,
    [data.products],
  );
  const productDocsCount = useMemo(
    () =>
      allDocs.filter(
        (d) =>
          !d.isArchived &&
          (d.resourceGroup === 'product-docs' || PRODUCT_DOC_CATEGORIES.includes(d.category)),
      ).length,
    [allDocs],
  );
  const canManageKb = kbData?.canManageKnowledge ?? Boolean(permissions.manageUsersAndIntegrations);
  const isSynthetic = data.provenance?.isSynthetic !== false;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Product Catalogue"
        subtitle="Find products, view their specifications, and access datasheets and technical references."
        badge={
          <StatusBadge tone={isSynthetic ? 'warning' : 'info'}>
            {isSynthetic ? 'Demo Catalogue' : 'Live Odoo Catalogue'}
          </StatusBadge>
        }
        actions={
          panelMode !== 'catalogue' ? (
            <button
              type="button"
              onClick={() => {
                setDocContextSku('');
                setPanelMode('catalogue');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#b4cae6] bg-white px-3 py-2 text-xs font-semibold text-[#173f7d] hover:bg-[#edf4fc]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Product Catalogue
            </button>
          ) : undefined
        }
      />

      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Total products" value={data.products.length} variant="blue-teal" />
        <KpiCard label="Active products" value={activeProductsCount} tone="success" />
        <KpiCard
          label="End of sale / discontinued"
          value={eosProductsCount}
          tone={eosProductsCount > 0 ? 'warning' : 'neutral'}
        />
        <KpiCard label="Linked product documents" value={productDocsCount} tone="info" />
      </div>

      <ViewTabs
        label="Product Catalogue workspace tabs"
        activeId={panelMode}
        onChange={(next) => {
          if (next === 'catalogue') setDocContextSku('');
          setPanelMode(next);
        }}
        items={[
          {
            id: 'catalogue',
            label: (
              <>
                <Package className="h-3.5 w-3.5" />
                Products
              </>
            ),
            badge: data.products.length,
            description: 'Search products, inspect specifications, compare items, and open product documents.',
          },
          {
            id: 'documents',
            label: (
              <>
                <FileText className="h-3.5 w-3.5" />
                Product Documents
              </>
            ),
            badge: allDocs.length,
            description: 'Browse, upload, or link datasheets, manuals, brochures, warranty documents, and certificates.',
          },
          {
            id: 'compatibility',
            label: (
              <>
                <GitCompare className="h-3.5 w-3.5" />
                Compatibility
              </>
            ),
            description: 'Check product combinations, power requirements, accessories, and rack space.',
          },
        ]}
      />

      {panelMode === 'catalogue' && (
        <ProductIntelligenceView
          mode="catalog"
          hideHeader={true}
          data={data}
          role={role}
          permissions={permissions}
          authUid={authUid}
          authContext={authContext}
          branchFilter={branchFilter}
          focusedProductId={focusedProductId}
          onClearFocusedProduct={onClearFocusedProduct}
          onOpenDocument={onOpenDocument}
          onManageDocumentsForProduct={(product) => {
            setDocContextSku(product.sku);
            setResourceTab('product-docs');
            setPanelMode('documents');
            void fetchKnowledgeBase({ sku: product.sku, q: product.sku });
          }}
          onStartSolutionWithProduct={onStartSolutionWithProduct}
          onOpenAiWithPrompt={(prompt) =>
            onOpenAiWithPrompt(prompt, { label: 'Product & Documentation Inquiry' })
          }
        />
      )}

      {panelMode === 'compatibility' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#c8d8ee] bg-[#f4f8fd] px-4 py-2.5 text-xs text-[#284870]">
            <span className="inline-flex items-center gap-1.5">
              <GitCompare className="h-3.5 w-3.5 text-[#1d4ed8]" />
              Combine products to verify technical compatibility, required accessories, power dependencies, and related solutions.
            </span>
          </div>
          <ProductIntelligenceView
            mode="solutions"
            hideHeader={true}
            data={data}
            role={role}
            permissions={permissions}
            authUid={authUid}
            authContext={authContext}
            branchFilter={branchFilter}
            onOpenDocument={onOpenDocument}
            onOpenAiWithPrompt={(prompt) =>
              onOpenAiWithPrompt(prompt, { label: 'Product Compatibility Review' })
            }
          />
        </div>
      )}

      {panelMode === 'documents' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#d0dff2] bg-white px-4 py-2.5 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <BookOpen className="h-3.5 w-3.5 text-[#1d4ed8]" />
              {docContextSku ? (
                <>
                  Showing documents linked to SKU <strong className="font-mono text-[#0f2544]">{docContextSku}</strong>.
                </>
              ) : (
                'AMU-managed documents are linked directly to authoritative Odoo product IDs and SKUs.'
              )}
            </span>
            {docContextSku && (
              <button
                type="button"
                onClick={() => {
                  setDocContextSku('');
                  void fetchKnowledgeBase();
                }}
                className="font-semibold text-[#1d4ed8] hover:underline"
              >
                Show all documents
              </button>
            )}
          </div>

          <ResourceIntelligenceWorkspace
            initialTab={resourceTab}
            products={data.products}
            customers={data.customers.map((c) => ({ id: c.id, name: c.name }))}
            branchFilter={branchFilter}
            canManageKb={Boolean(canManageKb)}
            canViewCostsAndMargins={Boolean(permissions.viewCostsAndMargins)}
            kbData={kbData}
            kbLoading={kbLoading}
            kbError={kbError}
            kbNotice={kbNotice}
            fallbackDocs={data.knowledgeDocs}
            reprocessingDocId={reprocessingDocId}
            reindexing={reindexing}
            uploadingDoc={uploadingDoc}
            onSearch={fetchKnowledgeBase}
            onUploadDoc={async (body) => {
              setUploadingDoc(true);
              setKbError('');
              setKbNotice('');
              try {
                const res = await apiRequestJson<{
                  document: KnowledgeDoc;
                  chunksCreated: number;
                  warnings: string[];
                }>('/api/knowledge/documents', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(body),
                });
                setKbNotice(
                  `Indexed "${res.document.title}" (${res.chunksCreated} chunk(s)).${
                    res.warnings?.length ? ` ${res.warnings[0]}` : ''
                  }`,
                );
                await fetchKnowledgeBase();
                await onRefreshData();
                return true;
              } catch (err) {
                setKbError(err instanceof Error ? err.message : 'Document ingestion failed.');
                return false;
              } finally {
                setUploadingDoc(false);
              }
            }}
            onReprocessDoc={handleReprocessDoc}
            onDeleteDoc={handleDeleteDoc}
            onReindex={handleReindex}
            onRefresh={() => fetchKnowledgeBase()}
            onAskWithResults={(promptText) =>
              onOpenAiWithPrompt(promptText, { label: 'Reference Document Search' })
            }
            onSetNotice={setKbNotice}
            onSetError={setKbError}
          />
        </div>
      )}
    </div>
  );
};
