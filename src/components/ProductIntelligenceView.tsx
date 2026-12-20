import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BookOpen,
  CheckCircle2,
  ClipboardCopy,
  Download,
  ExternalLink,
  Filter,
  HelpCircle,
  Layers,
  Package,
  Plus,
  Search,
  ArrowRight,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wrench,
} from 'lucide-react';
import {
  compareProductsDeterministic,
  findAlternativeProducts,
  findRelatedProducts,
  findSupportingKnowledgeDocs,
  formatAdvisorySolutionMarkdown,
  getProductStockSummary,
  normalizeCatalogProduct,
  searchAndFilterProducts,
  validateSolutionCompatibility,
  type CompatibilityOverallStatus,
  type SolutionDraft,
  type SolutionItemInput,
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
  type SolutionQuotationHandoff,
} from '../types/enterprise.ts';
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
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions?: RolePermissions;
  authUid?: string;
  authContext?: AuthContext;
  branchFilter: string;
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

function createEmptyDraft(targetBranchId: string): SolutionDraft {
  return {
    id: `sol_${Date.now().toString(36)}`,
    title: 'New Infrastructure & Workspace Solution',
    customerName: '',
    customerContext: '',
    targetBranchId: targetBranchId === 'ALL' ? '' : targetBranchId,
    groups: [...DEFAULT_GROUPS],
    items: [],
    requirementsNotes: '',
    updatedAt: new Date().toISOString(),
    advisoryOnly: true,
  };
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
        bg: 'bg-emerald-50',
        text: 'text-emerald-800',
        border: 'border-emerald-200',
        icon: <CheckCircle2 className="w-4 h-4 text-emerald-600" />,
      };
    case 'Incompatible':
      return {
        bg: 'bg-red-50',
        text: 'text-red-800',
        border: 'border-red-200',
        icon: <ShieldAlert className="w-4 h-4 text-red-600" />,
      };
    case 'Incomplete Information':
      return {
        bg: 'bg-amber-50',
        text: 'text-amber-900',
        border: 'border-amber-200',
        icon: <HelpCircle className="w-4 h-4 text-amber-600" />,
      };
    case 'Requires Manual Verification':
    default:
      return {
        bg: 'bg-blue-50',
        text: 'text-[#1d4ed8]',
        border: 'border-[#bfd1ea]',
        icon: <AlertTriangle className="w-4 h-4 text-[#2563eb]" />,
      };
  }
}

function getLifecycleBadgeClass(status: ProductLifecycleStatus): string {
  switch (status) {
    case 'Active':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'End of Sale':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'End of Support':
    case 'Deprecated':
      return 'bg-red-50 text-red-700 border-red-200';
    default:
      return 'bg-[#dce8f8] text-slate-600 border-[#bfd1ea]';
  }
}

export const ProductIntelligenceView: React.FC<Props> = ({
  mode,
  data,
  role,
  permissions,
  authUid,
  authContext,
  branchFilter,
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
  const [categoryFilter, setCategoryFilter] = useState<ProductCategory | 'ALL'>('ALL');
  const [brandFilter, setBrandFilter] = useState<string>('ALL');
  const [lifecycleFilter, setLifecycleFilter] = useState<ProductLifecycleStatus | 'ALL'>('ALL');
  const [productTypeFilter, setProductTypeFilter] = useState<ProductType | 'ALL'>('ALL');
  const [inStockOnly, setInStockOnly] = useState(false);

  // Product detail & comparison selection
  const [selectedProductId, setSelectedProductId] = useState<string>(
    data.products[0]?.id ?? '',
  );
  const [compareIds, setCompareIds] = useState<string[]>([]);

  // Solution Builder persisted draft state (AdvisoryDraftRepository — never written to Odoo)
  const [draft, setDraft] = useState<SolutionDraft>(() => createEmptyDraft(branchFilter));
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
  const [solutionDraftError, setSolutionDraftError] = useState<string>('');
  const [solutionDraftNotice, setSolutionDraftNotice] = useState<string>('');
  const [savingSolution, setSavingSolution] = useState(false);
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
    if (!effectiveUid) {
      setSavedSolutions([]);
      return;
    }
    setSolutionDraftError('');
    void listAdvisoryDrafts(effectiveUid, 'solution')
      .then((records) => {
        if (!active) return;
        const allowAll = authContext?.allowAllBranches ?? true;
        const allowed = new Set(authContext?.allowedBranchIds ?? []);
        const filtered = records
          .filter((r) => allowAll || allowed.has(r.branchId))
          .filter((r) => !branchFilter || branchFilter === 'ALL' || branchFilter === 'all' || r.branchId === branchFilter);
        setSavedSolutions(filtered);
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
  }, [effectiveUid, authContext?.allowAllBranches, authContext?.allowedBranchIds, branchFilter]);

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
  ) {
    const inferredGroup =
      groupName ??
      (product.category === 'Servers & Storage'
        ? 'Compute & Storage'
        : product.category === 'Networking Equipment'
          ? 'Networking & Wi-Fi'
          : product.category === 'Power Protection & UPS' ||
              product.category === 'Infrastructure Components'
            ? 'Power & Rack Infrastructure'
            : product.category === 'Software & Licensing'
              ? 'Software & Licensing'
              : product.category === 'Computers & Laptops' ||
                  product.category === 'Monitors & Displays' ||
                  product.category === 'Accessories & Peripherals'
                ? 'Workstations & Peripherals'
                : 'Printing & Consumables');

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

    onOpenAiWithPrompt(
      `Advisory request only: Call validate_solution_compatibility with items [${itemsList}], requireBackupPower=${requireBackupPower}, requireRackEnclosure=${requireRackEnclosure}. Explain the deterministic compatibility findings (${solutionValidation.overallStatus}), explain any missing components or power/rack risks without overriding the deterministic result, and suggest 4 clarifying questions for customer "${draft.customerName || 'the customer'}". Remember: this is not an official Odoo quotation.`,
    );
  }

  async function handleSaveSolutionDraft() {
    setSolutionDraftError('');
    setSolutionDraftNotice('');
    if (!effectiveUid) {
      setSolutionDraftError('Signed-in user ID is unavailable; cannot persist solution draft.');
      return;
    }
    const targetBranch =
      draft.targetBranchId ||
      (branchFilter && branchFilter !== 'ALL' && branchFilter !== 'all' ? branchFilter : '') ||
      data.branches[0]?.id ||
      'branch_addis_hq';
    setSavingSolution(true);
    try {
      const saved = await saveAdvisoryDraft(effectiveUid, {
        id: draft.id,
        branchId: targetBranch,
        draftType: 'solution',
        title: draft.title || 'Untitled Solution Draft',
        payloadJson: JSON.stringify({
          ...draft,
          targetBranchId: targetBranch,
          updatedAt: new Date().toISOString(),
          advisoryOnly: true,
        }),
      });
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

  function handleLoadSolutionDraft(record: AdvisoryDraftRecord) {
    setSolutionDraftError('');
    setSolutionDraftNotice('');
    try {
      const parsed = JSON.parse(record.payloadJson) as Partial<SolutionDraft>;
      if (!parsed || !Array.isArray(parsed.items)) {
        setSolutionDraftError('Saved solution draft payload could not be parsed.');
        return;
      }
      setDraft({
        id: record.id,
        title: parsed.title || record.title,
        customerName: parsed.customerName || '',
        customerContext: parsed.customerContext || '',
        targetBranchId: parsed.targetBranchId || record.branchId,
        groups: Array.isArray(parsed.groups) && parsed.groups.length > 0 ? parsed.groups : [...DEFAULT_GROUPS],
        items: parsed.items,
        requirementsNotes: parsed.requirementsNotes || '',
        updatedAt: new Date().toISOString(),
        advisoryOnly: true,
      });
      setSolutionDraftNotice(`Loaded saved solution draft "${record.title}".`);
    } catch {
      setSolutionDraftError('Saved solution draft payload is invalid JSON.');
    }
  }

  async function handleDeleteSolutionDraft(record: AdvisoryDraftRecord) {
    setSolutionDraftError('');
    setSolutionDraftNotice('');
    if (!effectiveUid) return;
    try {
      await deleteAdvisoryDraft(effectiveUid, record.id);
      setSavedSolutions((prev) => prev.filter((item) => item.id !== record.id));
      setSolutionDraftNotice(`Deleted saved solution draft "${record.title}".`);
    } catch (err) {
      setSolutionDraftError(
        err instanceof Error ? `Failed to delete solution draft: ${err.message}` : 'Failed to delete solution draft.',
      );
    }
  }

  function handleHandoffToQuotation() {
    if (!onSendSolutionToQuotation || draft.items.length === 0) return;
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
      compatibilitySummary: solutionValidation.summary,
      requirementsNotes: draft.requirementsNotes || undefined,
      items: mappedItems,
    });
  }

  return (
    <div className="space-y-6">
      {/* Header + Sub-Navigation */}
      <PageHeader
        title={activeTab === 'catalog' ? 'Product Intelligence' : 'Solution Builder'}
        subtitle={
          activeTab === 'catalog'
            ? 'Search the authorized catalog, inspect specifications, compare products, and review lifecycle evidence.'
            : 'Build a grouped technical proposal, validate deterministic compatibility, and export an advisory summary.'
        }
        badge={
          <StatusBadge tone={catalogProvenance.isSynthetic ? 'warning' : 'info'}>
            {catalogProvenance.isSynthetic ? 'Synthetic demo catalog' : 'Odoo 18 catalog'}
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

      {activeTab === 'catalog' ? (
        <div className="space-y-6">
          {/* Search & Multi-Facet Filter Bar */}
          <div className="rounded-lg border border-[#bfd1ea] bg-[#e6eef8] p-4">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-3">
              <SearchField
                label="Search products"
                value={query}
                onChange={setQuery}
                placeholder="Search SKU, name, brand, standard, interface..."
                className="lg:col-span-2"
              />
              <FilterSelect
                label="Filter by category"
                value={categoryFilter}
                onChange={(value) => setCategoryFilter(value as ProductCategory | 'ALL')}
                options={[
                  { value: 'ALL', label: `All Categories (${PRODUCT_CATEGORIES.length})` },
                  ...PRODUCT_CATEGORIES.map((category) => ({ value: category, label: category })),
                ]}
              />
              <FilterSelect
                label="Filter by brand"
                value={brandFilter}
                onChange={setBrandFilter}
                options={[
                  { value: 'ALL', label: `All Brands (${brands.length})` },
                  ...brands.map((brand) => ({ value: brand, label: brand })),
                ]}
              />
              <FilterSelect
                label="Filter by lifecycle status"
                value={lifecycleFilter}
                onChange={(value) => setLifecycleFilter(value as ProductLifecycleStatus | 'ALL')}
                options={[
                  { value: 'ALL', label: 'All Lifecycle States' },
                  ...(['Active', 'End of Sale', 'End of Support', 'Deprecated'] as const).map((status) => ({ value: status, label: status })),
                ]}
              />
              <FilterSelect
                label="Filter by product type"
                value={productTypeFilter}
                onChange={(value) => setProductTypeFilter(value as ProductType | 'ALL')}
                options={[
                  { value: 'ALL', label: 'All Product Types' },
                  ...(['Hardware', 'Infrastructure', 'Accessory', 'Consumable', 'Software'] as const).map((type) => ({ value: type, label: type })),
                ]}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 pt-1">
              <div className="flex items-center gap-4">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={inStockOnly}
                    onChange={(e) => setInStockOnly(e.target.checked)}
                    className="rounded border-[#b0c6e3] text-emerald-600"
                  />
                  <span>In stock only ({branchFilter === 'ALL' ? 'all authorized branches' : branchFilter})</span>
                </label>
                <span className="inline-flex items-center gap-1">
                  <Filter className="w-3.5 h-3.5" />
                  Showing <strong>{filteredProducts.length}</strong> of {data.products.length} SKUs
                </span>
              </div>
              {compareIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCompareIds([])}
                  className="text-red-600 hover:text-red-800 font-medium"
                >
                  Clear comparison ({compareIds.length})
                </button>
              )}
            </div>
          </div>

          {/* Catalog Grid + Detail Drawer Split */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Catalog Cards */}
            <div className="xl:col-span-7 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredProducts.length === 0 ? (
                <EmptyState
                  className="md:col-span-2"
                  title="No products found"
                  description="No catalog products match the current search and filters."
                />
              ) : (
                  productPage.pageItems.map((item) => {
                  const p = item.product;
                  const stock = getProductStockSummary(p, data.inventory, branchFilter);
                  const isSelected = selectedNormalized?.product.id === p.id;
                  const isCompared = compareIds.includes(p.id);

                  return (
                    <article
                      key={p.id}
                      className={`flex flex-col justify-between gap-3 rounded-lg border bg-[#f4f8fd] p-4 transition-colors ${
                        isSelected
                          ? 'border-blue-600 bg-blue-50/20 ring-1 ring-blue-600/20'
                          : 'border-[#bfd1ea] hover:border-[#b0c6e3]'
                      }`}
                    >
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        aria-label={`View ${p.name} product details`}
                        onClick={() => setSelectedProductId(p.id)}
                        className="w-full space-y-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="text-[11px] font-mono font-semibold text-slate-500">
                              {p.sku}
                            </span>
                            <h3 className="text-sm font-bold text-[#0f2544] leading-snug">
                              {p.name}
                            </h3>
                          </div>
                          <span
                            className={`shrink-0 text-[11px] font-medium px-2 py-0.5 rounded-full border ${getLifecycleBadgeClass(
                              item.lifecycleStatus,
                            )}`}
                          >
                            {item.lifecycleStatus}
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-1.5 text-[11px]">
                          <span className="px-2 py-0.5 rounded-md bg-[#dce8f8] text-slate-700 font-medium">
                            {p.category}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-[#dce8f8] text-slate-600">
                            {p.brand}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md font-medium ${
                              item.provenance.isSynthetic
                                ? 'bg-amber-50 text-amber-800'
                                : 'bg-blue-50 text-[#2563eb]'
                            }`}
                          >
                            {item.provenance.isSynthetic ? 'Synthetic Demo' : 'Odoo 18'}
                          </span>
                        </div>

                        <p className="text-xs text-slate-600 line-clamp-2">
                          {p.specsSummary || 'No technical summary available.'}
                        </p>

                        {!item.hasStructuredSpecs && (
                          <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
                            Structured specifications unavailable — verify manually
                          </div>
                        )}
                      </button>

                      <div className="pt-2 border-t border-[#cad9ee] space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-600">
                            Stock:{' '}
                            <strong
                              className={
                                stock.netAvailableQty > 0
                                  ? 'text-emerald-700'
                                  : 'text-slate-500'
                              }
                            >
                              {stock.stockStatus === 'No Inventory Record'
                                ? 'Unavailable'
                                : `${stock.netAvailableQty} net`}
                            </strong>
                          </span>
                          <span className="font-semibold text-[#0f2544]">
                            {p.sellingPrice > 0
                              ? `$${p.sellingPrice.toLocaleString()}${
                                  item.provenance.isSynthetic ? ' (Demo)' : ''
                                }`
                              : 'Price Unavailable'}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => toggleCompare(p.id)}
                            className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                              isCompared
                                ? 'bg-blue-50 border-[#94a3b8] text-[#2563eb]'
                                : 'bg-[#f4f8fd] border-[#bfd1ea] text-slate-700 hover:bg-blue-50'
                            }`}
                          >
                            {isCompared ? 'Compared ✓' : '+ Compare'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              addProductToSolution(p, 1);
                              setActiveTab('solutions');
                            }}
                            className="flex-1 rounded-md bg-[#2563eb] px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#1d4ed8]"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Solution
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
            <PaginationControls
              page={productPage.page}
              pageCount={productPage.pageCount}
              pageSize={productPage.pageSize}
              totalItems={productPage.totalItems}
              onPageChange={productPage.setPage}
              label="products"
            />
          </div>

            {/* Product Detail Panel */}
            <div className="xl:sticky xl:top-6 xl:col-span-5 space-y-5 amu-section-band rounded-xl p-5">
              {!selectedNormalized ? (
                <p className="text-sm text-slate-500">Select a product to inspect specifications.</p>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <span className="text-xs font-mono font-semibold text-slate-500">
                          {selectedNormalized.product.sku}
                        </span>
                        <span
                          className={`text-[11px] font-medium px-2 py-0.5 rounded-full border ${getLifecycleBadgeClass(
                            selectedNormalized.lifecycleStatus,
                          )}`}
                        >
                          {selectedNormalized.lifecycleStatus}
                        </span>
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#dce8f8] text-slate-700 font-medium">
                          {selectedNormalized.productType}
                        </span>
                      </div>
                      <h2 className="text-lg font-bold text-[#0f2544]">
                        {selectedNormalized.product.name}
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {selectedNormalized.product.brand}
                        {selectedNormalized.product.manufacturer &&
                        selectedNormalized.product.manufacturer !==
                          selectedNormalized.product.brand
                          ? ` (${selectedNormalized.product.manufacturer})`
                          : ''}{' '}
                        · {selectedNormalized.product.variant || selectedNormalized.product.model}
                      </p>
                    </div>
                  </div>

                  {/* Provenance & Commercial Reference */}
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div className="p-3 rounded-lg bg-[#e6eef8] border border-[#bfd1ea]">
                      <div className="text-slate-500 mb-0.5">Data Provenance</div>
                      <div className="font-semibold text-[#0f2544]">
                        {selectedNormalized.provenance.isSynthetic
                          ? 'Synthetic Demo Data'
                          : 'Odoo 18 Operational'}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {selectedNormalized.provenance.authoritativeForBusinessOps
                          ? 'Authoritative record'
                          : 'Not authoritative AMU record'}
                      </div>
                    </div>

                    <div className="p-3 rounded-lg bg-[#e6eef8] border border-[#bfd1ea]">
                      <div className="text-slate-500 mb-0.5">Reference Pricing & Stock</div>
                      <div className="font-semibold text-[#0f2544]">
                        {selectedNormalized.product.sellingPrice > 0
                          ? `$${selectedNormalized.product.sellingPrice.toLocaleString()}${
                              selectedNormalized.provenance.isSynthetic ? ' (Demo)' : ''
                            }`
                          : 'Unavailable'}
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {selectedStock && selectedStock.stockStatus !== 'No Inventory Record'
                          ? `${selectedStock.netAvailableQty} net (${selectedStock.onOrderQty} on order)`
                          : 'Inventory unavailable in scope'}
                      </div>
                      {perms.viewCostsAndMargins &&
                        selectedNormalized.product.costPrice !== undefined && (
                          <div className="text-[11px] text-emerald-700 mt-0.5 font-medium">
                            Ref Cost: ${selectedNormalized.product.costPrice.toLocaleString()} · Margin{' '}
                            {selectedNormalized.product.grossMarginPct ?? 0}%
                          </div>
                        )}
                    </div>
                  </div>

                  {/* Technical Specification Table */}
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                      Technical Specifications
                    </h3>
                    <div className="border border-[#bfd1ea] rounded-lg divide-y divide-[#cad9ee] text-xs">
                      {[
                        [
                          'Form Factor',
                          selectedNormalized.product.specifications?.formFactor || 'Unavailable',
                        ],
                        [
                          'Rack Units',
                          selectedNormalized.product.specifications?.rackUnits !== undefined
                            ? `${selectedNormalized.product.specifications.rackUnits}U`
                            : 'Unavailable',
                        ],
                        [
                          'Interfaces',
                          selectedNormalized.product.specifications?.interfaces?.join(', ') ||
                            'Unavailable',
                        ],
                        [
                          'Connectivity',
                          selectedNormalized.product.specifications?.connectivity?.join(', ') ||
                            'Unavailable',
                        ],
                        [
                          'Ports',
                          selectedNormalized.product.specifications?.ports
                            ? Object.entries(selectedNormalized.product.specifications.ports)
                                .map(([k, v]) => `${v}x ${k}`)
                                .join(' · ')
                            : 'Unavailable',
                        ],
                        [
                          'Power Spec',
                          selectedNormalized.product.specifications?.powerOutputWatts !==
                          undefined
                            ? `${selectedNormalized.product.specifications.powerOutputWatts}W output (${
                                selectedNormalized.product.specifications.voltage ?? 'voltage unconfirmed'
                              })`
                            : selectedNormalized.product.specifications?.powerRequirementWatts !==
                                undefined
                              ? `${selectedNormalized.product.specifications.powerRequirementWatts}W requirement`
                              : 'Unavailable',
                        ],
                        [
                          'Capacity / Duty',
                          selectedNormalized.product.specifications?.capacity ||
                            (selectedNormalized.product.monthlyDutyCycle
                              ? `${selectedNormalized.product.monthlyDutyCycle.toLocaleString()} pages/mo`
                              : '') ||
                            (selectedNormalized.product.yieldPages
                              ? `${selectedNormalized.product.yieldPages.toLocaleString()} pages yield`
                              : '') ||
                            'Unavailable',
                        ],
                        [
                          'Standards',
                          selectedNormalized.product.specifications?.supportedStandards?.join(
                            ', ',
                          ) || 'Unavailable',
                        ],
                        [
                          'Warranty',
                          selectedNormalized.product.warrantyMonths > 0
                            ? `${selectedNormalized.product.warrantyMonths} months`
                            : 'Unavailable',
                        ],
                        [
                          'Supplier Reference',
                          selectedNormalized.product.supplierName || 'Unavailable',
                        ],
                      ].map(([label, val]) => (
                        <div key={label} className="flex justify-between gap-4 px-3 py-2">
                          <span className="text-slate-500 shrink-0">{label}</span>
                          <span
                            className={`text-right font-medium ${
                              val === 'Unavailable'
                                ? 'text-slate-400 italic'
                                : 'text-[#0f2544]'
                            }`}
                          >
                            {val}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Related Products */}
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                      Related Products & Dependencies ({relatedProducts.length})
                    </h3>
                    {relatedProducts.length === 0 ? (
                      <p className="text-xs text-slate-500 italic">
                        No linked accessories, consumables, or host systems recorded.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {relatedProducts.map((rel) => (
                          <div
                            key={rel.id}
                            className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#e6eef8] border border-[#bfd1ea] text-xs"
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedProductId(rel.id)}
                              className="text-left hover:underline"
                            >
                              <span className="font-mono text-slate-500 mr-1.5">{rel.sku}</span>
                              <span className="font-medium text-[#0f2544]">{rel.name}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => addProductToSolution(rel, 1)}
                              className="text-emerald-700 hover:text-emerald-900 font-semibold shrink-0"
                            >
                              + Solution
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Alternative Suggestions */}
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                      Alternative Products ({alternativeProducts.length})
                    </h3>
                    {alternativeProducts.length === 0 ? (
                      <p className="text-xs text-slate-500 italic">
                        No direct category alternatives found in the current catalog.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {alternativeProducts.map((alt) => (
                          <div
                            key={alt.id}
                            className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#e6eef8] border border-[#bfd1ea] text-xs"
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedProductId(alt.id)}
                              className="text-left hover:underline"
                            >
                              <span className="font-mono text-slate-500 mr-1.5">{alt.sku}</span>
                              <span className="font-medium text-[#0f2544]">{alt.name}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleCompare(alt.id)}
                              className="text-[#2563eb] hover:text-[#1d4ed8] font-semibold shrink-0"
                            >
                              Compare
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Supporting Manufacturer Documentation (Advisory RAG Reference Only) */}
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2 flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5 text-[#2563eb]" />
                      Supporting Knowledge Documentation ({selectedSupportingDocs.length})
                    </h3>
                    {selectedSupportingDocs.length === 0 ? (
                      <p className="text-xs text-slate-500 italic">
                        No uploaded datasheets or policies matched this SKU/model yet.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {selectedSupportingDocs.map(({ doc, matchReason, needsReviewNotice }) => (
                          <div
                            key={doc.id}
                            className="px-3 py-2 rounded-lg bg-blue-50/80 border border-[#bfd1ea] text-xs space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[#0f2544]">{doc.title}</span>
                              <span className="text-[11px] text-[#2563eb] font-medium">
                                {doc.category}
                                {doc.pageCount ? ` · ${doc.pageCount}p` : ''}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-600">
                              {matchReason}
                              {doc.version ? ` · v${doc.version}` : ''}
                              {doc.sourceUrl
                                ? doc.sourceUrlType === 'direct-pdf'
                                  ? ' · Direct PDF URL recorded'
                                  : ' · Manufacturer page URL recorded'
                                : ''}
                            </div>
                            {needsReviewNotice && (
                              <div className="text-[11px] text-amber-800">{needsReviewNotice}</div>
                            )}
                          </div>
                        ))}
                        <p className="text-[11px] text-slate-500">
                          Documentation is advisory reference only and does not override canonical Odoo catalog specifications.
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap gap-2 pt-2 border-t border-[#cad9ee]">
                    <button
                      type="button"
                      onClick={() => {
                        addProductToSolution(selectedNormalized.product, 1);
                        setActiveTab('solutions');
                      }}
                      className="flex-1 py-2 px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center justify-center gap-1.5"
                    >
                      <Plus className="w-4 h-4" />
                      Add to Solution Draft
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExplainProductWithAi(selectedNormalized.product)}
                      className="py-2 px-3 rounded-lg border border-[#b0c6e3] text-slate-700 text-xs font-semibold hover:bg-blue-50 inline-flex items-center gap-1.5"
                    >
                      <Sparkles className="w-4 h-4 text-[#2563eb]" />
                      AI Explain Specs (Advisory)
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Side-by-Side Comparison Matrix */}
          {comparedProducts.length > 0 && (
            <div className="amu-section-band rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-[#0f2544] flex items-center gap-2">
                    <ArrowLeftRight className="w-4 h-4 text-[#2563eb]" />
                    Deterministic Product Comparison ({comparedProducts.length}/4)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Shared interfaces:{' '}
                    {comparisonResult.sharedInterfaces.length > 0
                      ? comparisonResult.sharedInterfaces.join(', ')
                      : 'None confirmed'}{' '}
                    · Shared standards:{' '}
                    {comparisonResult.sharedStandards.length > 0
                      ? comparisonResult.sharedStandards.join(', ')
                      : 'None confirmed'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExplainComparisonWithAi}
                  className="py-2 px-3 rounded-lg border border-[#bfd1ea] bg-blue-50 text-[#2563eb] text-xs font-semibold hover:bg-slate-200/70 inline-flex items-center gap-1.5 self-start"
                >
                  <Sparkles className="w-4 h-4" />
                  Summarize Differences (Advisory AI)
                </button>
              </div>

              {comparisonResult.unavailableNotice && (
                <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  {comparisonResult.unavailableNotice}
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#bfd1ea] text-slate-500">
                      <th className="py-2 pr-4 font-semibold">Attribute</th>
                      {comparisonResult.products.map((item) => (
                        <th key={item.product.id} className="py-2 px-3 font-bold text-[#0f2544]">
                          <div>{item.product.name}</div>
                          <div className="font-mono text-[11px] font-normal text-slate-500">
                            {item.product.sku}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#cad9ee]">
                    {comparisonResult.rows.map((row) => (
                      <tr key={row.attribute} className={row.differs ? 'bg-amber-50/50' : ''}>
                        <td className="py-2 pr-4 font-medium text-slate-600">
                          {row.attribute}
                        </td>
                        {row.values.map((val) => (
                          <td
                            key={`${row.attribute}_${val.sku}`}
                            className={`py-2 px-3 ${
                              val.available
                                ? 'text-[#0f2544]'
                                : 'text-slate-400 italic'
                            }`}
                          >
                            {val.value}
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
      ) : (
        /* Solution Builder Workspace */
        <div className="space-y-6">
          {/* Strict Advisory Governance Banner */}
          <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs text-amber-900">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <strong>Advisory Solution Design Workspace Only:</strong> Saved drafts are stored per user via the AMU advisory draft repository. They do{' '}
                <strong>not</strong> create official Odoo 18 quotations, reserve stock, or trigger purchases.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={savingSolution}
                onClick={() => void handleSaveSolutionDraft()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563eb] font-semibold text-white hover:bg-[#1d4ed8] disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingSolution ? 'Saving…' : 'Save Draft'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraft(createEmptyDraft(branchFilter));
                  setSolutionDraftNotice('');
                }}
                className="px-3 py-1.5 rounded-lg bg-[#f4f8fd] border border-amber-300 font-semibold text-amber-900 hover:bg-amber-100"
              >
                New Draft
              </button>
            </div>
          </div>

          {solutionDraftError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
              {solutionDraftError}
            </div>
          )}
          {solutionDraftNotice && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
              {solutionDraftNotice}
            </div>
          )}

          {savedSolutions.length > 0 && (
            <div className="amu-section-band rounded-xl p-4 space-y-2">
              <div className="text-xs font-semibold text-[#0f2544]">
                Saved Solution Drafts ({savedSolutions.length})
              </div>
              <div className="divide-y divide-[#cad9ee] text-xs">
                {savedSolutions.map((record) => (
                  <div key={record.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-semibold text-[#0f2544]">{record.title}</span>
                      <span className="ml-2 text-slate-500">Branch: {record.branchId}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleLoadSolutionDraft(record)}
                        className="px-2.5 py-1 rounded border border-[#bfd1ea] bg-blue-50 text-[#2563eb] font-medium hover:bg-slate-200/70"
                      >
                        Load
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteSolutionDraft(record)}
                        className="px-2 py-1 rounded text-slate-500 hover:text-red-700"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Left Column: Draft Context, Groups & Items */}
            <div className="xl:col-span-7 space-y-5">
              {/* Customer Context & Requirements */}
              <div className="amu-section-band rounded-xl p-5 space-y-4">
                <h2 className="text-sm font-bold text-[#0f2544]">
                  1. Solution Context & Requirements
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Solution Title
                    </label>
                    <input
                      type="text"
                      value={draft.title}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          title: e.target.value,
                          updatedAt: new Date().toISOString(),
                        }))
                      }
                      className="w-full px-3 py-2 border border-[#b0c6e3] rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Customer / Account Context
                    </label>
                    <select
                      value={linkedIntakeId ? `intake:${linkedIntakeId}` : linkedCustomerId ? `customer:${linkedCustomerId}` : ''}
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
                          const match = data.customers.find((c) => c.id === cid);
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
                      className="w-full px-3 py-2 border border-[#b0c6e3] rounded-lg text-sm bg-[#f4f8fd] mb-2"
                    >
                      <option value="">Link existing customer or AMU intake (optional)...</option>
                      {data.customers.length > 0 && (
                        <optgroup label="Existing Customers">
                          {data.customers.map((c) => (
                            <option key={c.id} value={`customer:${c.id}`}>
                              {c.name} ({c.branchId})
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {availableIntakes.length > 0 && (
                        <optgroup label="AMU Customer Intakes (Pre-Odoo)">
                          {availableIntakes.map((i) => (
                            <option key={i.id} value={`intake:${i.id}`}>
                              {i.companyName} ({i.branchId})
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                    <input
                      type="text"
                      value={draft.customerName}
                      placeholder="Or enter prospect / intake name..."
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          customerName: e.target.value,
                          updatedAt: new Date().toISOString(),
                        }))
                      }
                      className="w-full px-3 py-2 border border-[#b0c6e3] rounded-lg text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Customer Environment & Technical Notes
                  </label>
                  <textarea
                    rows={2}
                    value={draft.requirementsNotes}
                    placeholder="Capture user count, rack space, UPS runtime targets, PoE cabling, or licensing constraints..."
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        requirementsNotes: e.target.value,
                        updatedAt: new Date().toISOString(),
                      }))
                    }
                    className="w-full px-3 py-2 border border-[#b0c6e3] rounded-lg text-sm"
                  />
                </div>

                <div className="flex flex-wrap gap-4 text-xs text-slate-700 pt-1">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={requireBackupPower}
                      onChange={(e) => setRequireBackupPower(e.target.checked)}
                      className="rounded border-[#b0c6e3] text-emerald-600"
                    />
                    Require UPS / power protection check for servers
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={requireRackEnclosure}
                      onChange={(e) => setRequireRackEnclosure(e.target.checked)}
                      className="rounded border-[#b0c6e3] text-emerald-600"
                    />
                    Require rack enclosure fit verification
                  </label>
                </div>
              </div>

              {/* Add Product to Solution Group */}
              <div className="amu-section-band rounded-xl p-5 space-y-4">
                <h2 className="text-sm font-bold text-[#0f2544]">
                  2. Assemble Products & Solution Groups
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
                  <select
                    value={quickAddProductId}
                    onChange={(e) => setQuickAddProductId(e.target.value)}
                    aria-label="Select product to add"
                    className="md:col-span-5 px-3 py-2 border border-[#b0c6e3] rounded-lg text-xs bg-[#f4f8fd]"
                  >
                    {data.products.map((p) => (
                      <option key={p.id} value={p.id}>
                        [{p.sku}] {p.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={quickAddGroup}
                    onChange={(e) => setQuickAddGroup(e.target.value)}
                    aria-label="Select solution group"
                    className="md:col-span-4 px-3 py-2 border border-[#b0c6e3] rounded-lg text-xs bg-[#f4f8fd]"
                  >
                    {draft.groups.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={quickAddQty}
                    onChange={(e) =>
                      setQuickAddQty(Math.max(1, Number(e.target.value) || 1))
                    }
                    aria-label="Quantity"
                    className="md:col-span-1 px-2 py-2 border border-[#b0c6e3] rounded-lg text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const p = productById.get(quickAddProductId);
                      if (p) addProductToSolution(p, quickAddQty, quickAddGroup);
                    }}
                    className="md:col-span-2 py-2 px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center justify-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                </div>

                {/* Add custom group */}
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newGroupName}
                    onChange={(e) => setNewGroupName(e.target.value)}
                    placeholder="Optional new solution group name (e.g. Branch DR Rack)"
                    className="flex-1 px-3 py-1.5 border border-[#b0c6e3] rounded-lg text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const trimmed = newGroupName.trim();
                      if (!trimmed) return;
                      setDraft((prev) => ({
                        ...prev,
                        groups: prev.groups.includes(trimmed)
                          ? prev.groups
                          : [...prev.groups, trimmed],
                      }));
                      setQuickAddGroup(trimmed);
                      setNewGroupName('');
                    }}
                    className="px-3 py-1.5 rounded-lg border border-[#b0c6e3] text-xs font-medium text-slate-700 hover:bg-blue-50"
                  >
                    Add Group
                  </button>
                </div>

                {/* Current Solution Items */}
                {draft.items.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-[#b0c6e3] rounded-lg">
                    Your solution draft is empty. Add products above or from the Product Catalog tab.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {Array.from(
                      new Set(draft.items.map((i) => i.groupName || 'Core Infrastructure')),
                    ).map((group) => (
                      <div
                        key={group}
                        className="border border-[#bfd1ea] rounded-lg overflow-hidden"
                      >
                        <div className="bg-[#e6eef8] px-3 py-2 text-xs font-bold text-slate-700 border-b border-[#bfd1ea]">
                          {group}
                        </div>
                        <div className="divide-y divide-[#cad9ee]">
                          {draft.items.map((entry, idx) => {
                            if ((entry.groupName || 'Core Infrastructure') !== group) {
                              return null;
                            }
                            const p = productById.get(entry.productId);
                            if (!p) return null;
                            return (
                              <div
                                key={`${entry.productId}_${idx}`}
                                className="px-3 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
                              >
                                <div>
                                  <div className="font-semibold text-[#0f2544]">
                                    {p.name}{' '}
                                    <span className="font-mono text-slate-500">
                                      ({p.sku})
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    {p.category} · Ref ${p.sellingPrice.toLocaleString()} each
                                    {p.provenance?.isSynthetic ? ' (Demo)' : ''}
                                  </div>
                                </div>
                                <div className="flex items-center gap-2">
                                  <input
                                    type="number"
                                    min={1}
                                    max={500}
                                    value={entry.quantity}
                                    onChange={(e) => {
                                      const qty = Math.max(
                                        1,
                                        Number(e.target.value) || 1,
                                      );
                                      setDraft((prev) => ({
                                        ...prev,
                                        items: prev.items.map((it, i) =>
                                          i === idx ? { ...it, quantity: qty } : it,
                                        ),
                                        updatedAt: new Date().toISOString(),
                                      }));
                                    }}
                                    className="w-16 px-2 py-1 border border-[#b0c6e3] rounded-md text-xs"
                                  />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDraft((prev) => ({
                                        ...prev,
                                        items: prev.items.filter((_, i) => i !== idx),
                                        updatedAt: new Date().toISOString(),
                                      }))
                                    }
                                    aria-label={`Remove ${p.sku}`}
                                    className="p-1.5 text-red-600 hover:bg-red-50 rounded-md"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Deterministic Compatibility Engine & Advisory Export */}
            <div className="xl:col-span-5 space-y-5">
              <div className="amu-section-band rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-[#0f2544] flex items-center gap-2">
                    <Wrench className="w-4 h-4 text-slate-700" />
                    Deterministic Compatibility Validation
                  </h2>
                  <span className="text-[11px] font-mono text-slate-500">
                    Rule Engine v1
                  </span>
                </div>

                {/* Overall Status Pill */}
                {(() => {
                  const style = getCompatibilityBadgeStyle(
                    solutionValidation.overallStatus,
                  );
                  return (
                    <div
                      className={`p-3.5 rounded-lg border ${style.bg} ${style.border} ${style.text} space-y-1`}
                    >
                      <div className="flex items-center gap-2 font-bold text-sm">
                        {style.icon}
                        <span>{solutionValidation.overallStatus}</span>
                      </div>
                      <p className="text-xs leading-relaxed">
                        {solutionValidation.summary}
                      </p>
                    </div>
                  );
                })()}

                {/* Power & Rack Metrics */}
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-[#e6eef8] border border-[#bfd1ea]">
                    <div className="text-slate-500">Electrical Power Budget</div>
                    <div className="font-bold text-[#0f2544] mt-0.5">
                      {solutionValidation.powerSummary.totalLoadWatts}W Load
                      {solutionValidation.powerSummary.upsCapacityWatts > 0
                        ? ` / ${solutionValidation.powerSummary.upsCapacityWatts}W UPS`
                        : ' (No UPS)'}
                    </div>
                    {solutionValidation.powerSummary.itemsMissingPowerSpec.length > 0 && (
                      <div className="text-[11px] text-amber-700 mt-0.5">
                        Missing wattage:{' '}
                        {solutionValidation.powerSummary.itemsMissingPowerSpec.join(', ')}
                      </div>
                    )}
                  </div>
                  <div className="p-3 rounded-lg bg-[#e6eef8] border border-[#bfd1ea]">
                    <div className="text-slate-500">Rack Mount Space</div>
                    <div className="font-bold text-[#0f2544] mt-0.5">
                      {solutionValidation.rackSummary.requiredRackUnits}U Required
                      {solutionValidation.rackSummary.availableCabinetUnits > 0
                        ? ` / ${solutionValidation.rackSummary.availableCabinetUnits}U Cabinet`
                        : ''}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {solutionValidation.rackSummary.rackmountSkus.length} rackmount SKU(s)
                    </div>
                  </div>
                </div>

                {/* Rule Checks List */}
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Rule Checks ({solutionValidation.checks.length})
                  </h3>
                  {solutionValidation.checks.map((chk) => {
                    const style = getCompatibilityBadgeStyle(chk.status);
                    return (
                      <div
                        key={chk.id}
                        className="p-3 rounded-lg border border-[#bfd1ea] text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#0f2544]">
                            {chk.dimension}: {chk.title}
                          </span>
                          <span
                            className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${style.bg} ${style.text} ${style.border}`}
                          >
                            {chk.status}
                          </span>
                        </div>
                        <p className="text-slate-600">{chk.detail}</p>
                      </div>
                    );
                  })}
                </div>

                {/* Missing Components */}
                {solutionValidation.missingComponents.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Missing / Dependent Components (
                      {solutionValidation.missingComponents.length})
                    </h3>
                    {solutionValidation.missingComponents.map((miss, i) => {
                      const matchedProduct = miss.sku
                        ? data.products.find((p) => p.sku === miss.sku)
                        : undefined;
                      return (
                        <div
                          key={`${miss.requiredBySku}_${i}`}
                          className="p-2.5 rounded-lg bg-amber-50/70 border border-amber-200 flex items-center justify-between gap-2 text-xs"
                        >
                          <div>
                            <div className="font-semibold text-[#0f2544]">
                              {miss.sku ? `${miss.sku} — ` : ''}
                              {miss.name}
                            </div>
                            <div className="text-[11px] text-slate-600">{miss.reason}</div>
                          </div>
                          {matchedProduct && (
                            <button
                              type="button"
                              onClick={() => addProductToSolution(matchedProduct, 1)}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700 shrink-0"
                            >
                              + Add
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Suggested Alternatives */}
                {solutionValidation.suggestedAlternatives.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Suggested Alternatives
                    </h3>
                    {solutionValidation.suggestedAlternatives.map((group) => (
                      <div
                        key={group.forSku}
                        className="p-3 rounded-lg bg-blue-50 border border-[#bfd1ea] space-y-2 text-xs"
                      >
                        <div className="font-semibold text-[#1d4ed8]">
                          Replace {group.forSku}: {group.reason}
                        </div>
                        <div className="space-y-1">
                          {group.alternatives.map((alt) => (
                            <div
                              key={alt.id}
                              className="flex items-center justify-between gap-2 bg-[#f4f8fd] px-2.5 py-1.5 rounded-lg border border-[#bfd1ea]"
                            >
                              <span>
                                <span className="font-mono text-slate-500 mr-1">
                                  {alt.sku}
                                </span>
                                <span className="font-medium text-[#0f2544]">
                                  {alt.name}
                                </span>
                              </span>
                              <button
                                type="button"
                                onClick={() => swapSolutionProduct(group.forSku, alt)}
                                className="text-[#2563eb] hover:text-[#1d4ed8] font-semibold shrink-0"
                              >
                                Swap
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Supporting Documentation Referenced (Informational Only) */}
                {solutionSupportingDocs.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-[#cad9ee]">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5 text-[#2563eb]" />
                      Supporting Technical Documentation ({solutionSupportingDocs.length})
                    </h3>
                    <div className="space-y-1.5">
                      {solutionSupportingDocs.map(({ doc, matchReason }) => (
                        <div
                          key={doc.id}
                          className="p-2.5 rounded-lg bg-blue-50/80 border border-[#bfd1ea] text-xs"
                        >
                          <div className="font-semibold text-[#0f2544]">{doc.title}</div>
                          <div className="text-[11px] text-slate-600">
                            {doc.category} · {matchReason}
                            {doc.pageCount ? ` · ${doc.pageCount} page(s)` : ''}
                          </div>
                        </div>
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Documentation references provide technical context only; deterministic compatibility rules remain authoritative.
                    </p>
                  </div>
                )}

                {/* Export & Advisory AI Actions */}
                <div className="pt-3 border-t border-[#cad9ee] space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadAdvisoryMarkdown}
                      className="flex-1 py-2 px-3 rounded-lg bg-[#2563eb] text-white text-xs font-semibold hover:bg-[#1d4ed8] inline-flex items-center justify-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export Advisory Summary (.md)
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyMarkdown}
                      className="py-2 px-3 rounded-lg border border-[#b0c6e3] text-slate-700 text-xs font-semibold hover:bg-blue-50 inline-flex items-center gap-1.5"
                    >
                      <ClipboardCopy className="w-3.5 h-3.5" />
                      Copy
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowMarkdownPreview((v) => !v)}
                      className="py-2 px-3 rounded-lg border border-[#b0c6e3] text-slate-700 text-xs font-semibold hover:bg-blue-50 inline-flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      {showMarkdownPreview ? 'Hide Preview' : 'Preview'}
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={draft.items.length === 0}
                    onClick={handleExplainValidationWithAi}
                    className="w-full py-2 px-3 rounded-lg border border-[#bfd1ea] bg-blue-50 text-[#2563eb] text-xs font-semibold hover:bg-slate-200/70 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                  >
                    <Sparkles className="w-4 h-4" />
                    AI Copilot: Explain Findings & Customer Discovery Questions (Advisory)
                  </button>

                  {onSendSolutionToQuotation && perms.createQuotations && (
                    <div className="space-y-1">
                      <button
                        type="button"
                        disabled={draft.items.length === 0}
                        onClick={handleHandoffToQuotation}
                        className="w-full py-2 px-3 rounded-lg bg-[#2563eb] text-white text-xs font-semibold hover:bg-[#1d4ed8] disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                      >
                        Send to Quotation Draft
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                      {solutionValidation.overallStatus === 'Incompatible' && draft.items.length > 0 && (
                        <p className="text-[11px] text-red-700">
                          Warning: This solution currently has incompatibility flags. Findings will carry over to the quotation notes.
                        </p>
                      )}
                    </div>
                  )}

                  {copyFeedback && (
                    <div className="text-[11px] text-emerald-700 font-medium">
                      {copyFeedback}
                    </div>
                  )}

                  {showMarkdownPreview && (
                    <pre className="p-3 rounded-lg bg-[#e6eef8] border border-[#bfd1ea] text-slate-800 text-[11px] overflow-x-auto whitespace-pre-wrap max-h-72">
                      {advisoryMarkdown}
                    </pre>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
