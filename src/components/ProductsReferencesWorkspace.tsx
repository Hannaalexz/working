import { AddProductForm } from './AddProductForm.tsx';
import { ImportProductsPanel } from './ImportProductsPanel.tsx';
import { FileSpreadsheet, PackageSearch } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, FileText, Package } from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import { PRODUCT_DOC_CATEGORIES } from '../lib/documentMetadata.ts';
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
import {
  ResourceIntelligenceWorkspace,
  type KnowledgeApiPayload,
  type ResourceSearchParams,
  type ResourceWorkspaceTab,
} from './ResourceIntelligenceWorkspace.tsx';
import { KpiCard, PageHeader, ViewTabs } from './ui/WorkspacePrimitives.tsx';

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
  onStartSolutionWithProducts?: (items: Array<{ productId: string; quantity: number }>) => void;
  solutionCartItems?: Array<{ productId: string; quantity: number }>;
  onToggleCartProduct?: (productId: string) => void;
  onClearCart?: () => void;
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
  onStartSolutionWithProducts,
  solutionCartItems,
  onToggleCartProduct,
  onClearCart,
  onRefreshData,
  onOpenAiWithPrompt,
}) => {
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [added, setAdded] = useState('');
  const access = authContext?.allowedAgents;
  const canAdd = permissions.manageInventory && (!access || (access.includes('product') && access.includes('inventory')));
  const [panelMode, setPanelMode] = useState<'catalogue' | 'documents'>(
    section === 'documents' || initialSubView === 'references' ? 'documents' : 'catalogue',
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
    else if (section === 'catalogue' || section === 'specs' || section === 'overview' || section === 'compatibility') {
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
        setKbError(err instanceof Error ? err.message : 'Unable to load documents.');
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
      setKbNotice(`Refreshed "${res.document.title}".`);
      await fetchKnowledgeBase();
      await onRefreshData();
    } catch (err) {
      setKbError(err instanceof Error ? err.message : 'Could not re-read document.');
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
      setKbNotice('Document removed.');
      await fetchKnowledgeBase();
      await onRefreshData();
    } catch (err) {
      setKbError(err instanceof Error ? err.message : 'Could not remove document.');
    }
  }

  async function handleReindex() {
    setReindexing(true);
    setKbError('');
    setKbNotice('');
    try {
      const res = await apiRequestJson<{ reindexedDocs?: number }>(
        '/api/knowledge/reindex',
        { method: 'POST' },
      );
      setKbNotice(`Document search updated (${res.reindexedDocs ?? 0} document${res.reindexedDocs === 1 ? '' : 's'}).`);
      await fetchKnowledgeBase();
    } catch (err) {
      setKbError(err instanceof Error ? err.message : 'Could not update document search.');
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
  const catalogDocsCount = useMemo(
    () =>
      allDocs.filter(
        (d) =>
          !d.isArchived &&
          d.resourceGroup !== 'customer-requirements' &&
          !['Customer RFP', 'Customer RFQ', 'Customer Requirements', 'Clarification Document'].includes(
            d.category,
          ),
      ).length,
    [allDocs],
  );
  const defaultProductBranch =
    branchFilter && branchFilter.toLowerCase() !== 'all'
      ? branchFilter
      : authContext?.branchId || data.branches[0]?.id || '';
  if (adding && canAdd) return <AddProductForm branches={data.branches} branch={defaultProductBranch}
    currency={data.provenance?.isSynthetic === false ? 'ETB' : 'USD'} canSeeCost={permissions.viewCostsAndMargins} onCancel={() => setAdding(false)}
    onSaved={async sku => {
      setAdded(sku);
      setAdding(false);
      await onRefreshData();
    }} />;

  if (importing && canAdd) return (
    <ImportProductsPanel
      branches={data.branches}
      branch={defaultProductBranch}
      currency={data.provenance?.isSynthetic === false ? 'ETB' : 'USD'}
      canSeeCost={permissions.viewCostsAndMargins}
      existingSkus={data.products.map((p) => p.sku)}
      onCancel={() => setImporting(false)}
      onImported={async ({ importedCount, updatedCount }) => {
        if (importedCount > 0 || updatedCount > 0) {
          setAdded(`${importedCount} added${updatedCount > 0 ? `, ${updatedCount} updated` : ''}`);
          await onRefreshData();
        }
      }}
    />
  );

  const canManageKb = kbData?.canManageKnowledge ?? Boolean(permissions.manageUsersAndIntegrations);

  return (
    <div className="space-y-6">
      <PageHeader
        icon={<PackageSearch />}
        title="Product Catalogue"
        subtitle="What products do we sell? Define models, SKUs, specs, and warranty policies (manage physical stock in Inventory)."
        actions={
          panelMode !== 'catalogue' ? (
            <button
              type="button"
              onClick={() => {
                setDocContextSku('');
                setPanelMode('catalogue');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-medium text-copy hover:bg-mist"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Products
            </button>
          ) : canAdd ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setImporting(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3.5 py-2 text-xs font-semibold text-ink hover:bg-mist"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-brand" />
                Import CSV / Excel
              </button>
              <button type="button" onClick={() => setAdding(true)} className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white">+ Add product</button>
            </div>
          ) : undefined
        }
      />
      {added && <p role="status" className="text-xs font-semibold text-success-dark">{added} saved to Product Catalogue (stock unchanged — use Inventory → Import Stock to update quantities).</p>}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Products" value={data.products.length} />
        <KpiCard label="Active" value={activeProductsCount} tone="success" />
        <KpiCard
          label="Discontinued"
          value={eosProductsCount}
          tone={eosProductsCount > 0 ? 'warning' : 'neutral'}
        />
        <KpiCard label="Documents" value={productDocsCount} />
      </div>

      <ViewTabs
        label="Product Catalogue tabs"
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
          },
          {
            id: 'documents',
            label: (
              <>
                <FileText className="h-3.5 w-3.5" />
                Datasheets &amp; Docs
              </>
            ),
            badge: catalogDocsCount,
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
          onStartSolutionWithProducts={onStartSolutionWithProducts}
          solutionCartItems={solutionCartItems}
          onToggleCartProduct={onToggleCartProduct}
          onClearCart={onClearCart}
          onOpenAiWithPrompt={(prompt) =>
            onOpenAiWithPrompt(prompt, { label: 'Product Inquiry' })
          }
        />
      )}

      {panelMode === 'documents' && (
        <div className="space-y-3">
          {docContextSku && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-4 py-2.5 text-xs text-copy">
              <span>
                Filtered by SKU <strong className="font-mono text-ink">{docContextSku}</strong>
              </span>
              <button
                type="button"
                onClick={() => {
                  setDocContextSku('');
                  void fetchKnowledgeBase();
                }}
                className="font-medium text-brand hover:underline"
              >
                Show all documents
              </button>
            </div>
          )}

          <ResourceIntelligenceWorkspace
            initialTab={resourceTab === 'customer-requirements' ? 'product-docs' : resourceTab}
            allowedTabs={['product-docs', 'commercial-resources', 'search']}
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
                  `Saved "${res.document.title}".${res.warnings?.length ? ` ${res.warnings[0]}` : ''}`,
                );
                await fetchKnowledgeBase();
                await onRefreshData();
                return true;
              } catch (err) {
                setKbError(err instanceof Error ? err.message : 'Upload failed.');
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
              onOpenAiWithPrompt(promptText, { label: 'Document Search' })
            }
            onSetNotice={setKbNotice}
            onSetError={setKbError}
          />
        </div>
      )}
    </div>
  );
};
