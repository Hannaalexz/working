import type {
  ComplianceMatrixRow,
  ComplianceStatus,
  ExtractedRequirementItem,
  FilteredProduct,
  IndividualProductComplianceEntry,
  InventoryItem,
  KnowledgeDoc,
  ProductCategory,
  ProductLifecycleStatus,
  ProductRecordProvenance,
  ProductType,
  SolutionComplianceAssessment,
  SolutionWorkflowSourceType,
} from '../types/enterprise.ts';
import type { SubmissionDocument } from '../lib/submissionPackage.ts';

export type CompatibilityOverallStatus =
  | 'Compatible'
  | 'Incompatible'
  | 'Incomplete Information'
  | 'Requires Manual Verification';

export type CompatibilityDimension =
  | 'Catalog Completeness'
  | 'Lifecycle & Support'
  | 'Power & UPS Capacity'
  | 'Form Factor & Rack Space'
  | 'Network & PoE Connectivity'
  | 'Interfaces & Standards'
  | 'Required Accessories & Consumables'
  | 'Software & Licensing';

export interface CompatibilityCheckResult {
  id: string;
  dimension: CompatibilityDimension;
  status: CompatibilityOverallStatus;
  title: string;
  detail: string;
  affectedSkus: string[];
  missingDataFields?: string[];
}

export type DependencyClassification =
  | 'mandatory-component'
  | 'required-accessory'
  | 'recommended-accessory'
  | 'consumable'
  | 'optional-spare'
  | 'maintenance-component';

export interface MissingSolutionComponent {
  sku?: string;
  name: string;
  reason: string;
  requiredBySku: string;
  parentSku?: string;
  parentName?: string;
  recommendedCategory: ProductCategory;
  severity: 'Required' | 'Advisory';
  classification: DependencyClassification;
  requiredForInitialOperation: boolean | 'unknown';
  isRecurringConsumable: boolean;
  quantitySufficiency: 'sufficient' | 'insufficient' | 'not-applicable' | 'unverified';
  quantityNote?: string;
  suggestedQuantity?: number;
}

export interface ProductStockSummary {
  productId: string;
  sku: string;
  availableQty: number;
  committedQty: number;
  netAvailableQty: number;
  onOrderQty: number;
  branchCount: number;
  stockStatus: 'In Stock' | 'Low Stock' | 'Out of Stock' | 'No Inventory Record';
}

export interface NormalizedCatalogProduct {
  product: FilteredProduct;
  lifecycleStatus: ProductLifecycleStatus;
  productType: ProductType;
  provenance: ProductRecordProvenance;
  hasStructuredSpecs: boolean;
  missingSpecFields: string[];
}

export interface ProductCatalogFilterOptions {
  query?: string;
  category?: ProductCategory | 'ALL';
  brand?: string | 'ALL';
  lifecycleStatus?: ProductLifecycleStatus | 'ALL';
  productType?: ProductType | 'ALL';
  inStockOnly?: boolean;
  branchId?: string;
}

export interface ProductComparisonRow {
  attribute: string;
  values: Array<{
    sku: string;
    value: string;
    available: boolean;
  }>;
  differs: boolean;
}

export interface ProductComparisonResult {
  products: NormalizedCatalogProduct[];
  rows: ProductComparisonRow[];
  sharedStandards: string[];
  sharedInterfaces: string[];
  unavailableNotice?: string;
}

export interface SolutionItemInput {
  productId: string;
  quantity: number;
  groupName?: string;
  notes?: string;
  isOptional?: boolean;
  origin?: 'user' | 'ai-suggestion';
  recommendationReason?: string;
  addressedRequirementCode?: string;
}

export interface SolutionRequirementEntry {
  id: string;
  requirementCode: string;
  title: string;
  specification: string;
  category: ExtractedRequirementItem['category'];
  mandatory: boolean;
  source: 'user-input' | 'extracted-document' | 'ai-suggestion';
  reviewStatus: 'needs-review' | 'confirmed' | 'rejected';
  sourceDocumentId?: string;
  sourceDocumentTitle?: string;
  sourcePage?: number;
}

export interface SolutionRequirements {
  customerContext?: string;
  targetBranchId?: string;
  requireBackupPower?: boolean;
  requireRackEnclosure?: boolean;
  minPortSpeedGbps?: number;
  notes?: string;
}

export interface SolutionDraft {
  id: string;
  title: string;
  customerName: string;
  customerContext: string;
  targetBranchId: string;
  groups: string[];
  useProductGroups?: boolean;
  groupOrigins?: Record<string, 'user-defined' | 'ai-suggested'>;
  items: SolutionItemInput[];
  requirements?: SolutionRequirementEntry[];
  requirementsNotes: string;
  updatedAt: string;
  createdAt?: string;
  ownerName?: string;
  linkedCustomerId?: string;
  linkedIntakeId?: string;
  linkedOpportunityId?: string;
  linkedOpportunityRef?: string;
  workflowSourceType?: SolutionWorkflowSourceType;
  allowQuotation?: boolean;
  approvalStatus?: 'draft' | 'needs-review' | 'approved';
  approvedAt?: string;
  approvedByName?: string;
  aiPreparationSummary?: string;
  aiPreparationMode?: 'gemini-live' | 'deterministic-fallback';
  aiMissingInfo?: string[];
  requireBackupPower?: boolean;
  requireRackEnclosure?: boolean;
  lifecycleState?: 'active' | 'archived';
  archivedAt?: string;
  supportingDocIds?: string[];
  lastValidation?: SolutionValidationResult;
  lastValidationFingerprint?: string;
  lastComplianceSummary?: {
    assessmentId?: string;
    overallStatus: string;
    reviewStatus: string;
    evaluatedAt: string;
    fingerprint: string;
  };
  submissionDocuments?: SubmissionDocument[];
  advisoryOnly: true;
}

export interface PowerBreakdownItem {
  sku: string;
  name: string;
  category: ProductCategory;
  quantity: number;
  perUnitWatts: number | null;
  powerType: 'rated-maximum' | 'typical-operating' | 'estimated' | 'unverified-demo' | 'unavailable';
  lineWatts: number | null;
  sourceNote: string;
}

export interface SolutionValidationResult {
  overallStatus: CompatibilityOverallStatus;
  summary: string;
  checks: CompatibilityCheckResult[];
  missingComponents: MissingSolutionComponent[];
  suggestedAlternatives: Array<{
    forSku: string;
    reason: string;
    alternatives: FilteredProduct[];
  }>;
  powerSummary: {
    totalLoadWatts: number | null;
    ratedMaxTotalWatts: number | null;
    typicalOperatingTotalWatts: number | null;
    calculationStatus: 'complete-verified' | 'qualified-estimate' | 'incomplete' | 'not-applicable';
    calculationBasis: string;
    perProductBreakdown: PowerBreakdownItem[];
    assumptions: string[];
    upsCapacityWatts: number;
    upsPowerFactor: number | null;
    upsHeadroomWatts: number | null;
    itemsMissingPowerSpec: string[];
    containsHighInrushLaserPrinters: boolean;
    containsServerOrStorage: boolean;
    backupPowerAssessment: string;
  };
  rackSummary: {
    applicable: boolean;
    requiredRackUnits: number;
    availableCabinetUnits: number;
    rackmountSkus: string[];
    unverifiedPhysicalFitSkus: string[];
    statusNote: string;
  };
  provenanceNotice: string;
  evaluatedAt: string;
}

export function deriveDefaultProductType(category: ProductCategory): ProductType {
  switch (category) {
    case 'Toner Cartridge':
    case 'Ink & Supplies':
    case 'Maintenance Kit':
      return 'Consumable';
    case 'Software & Licensing':
      return 'Software';
    case 'Accessories & Peripherals':
      return 'Accessory';
    case 'Networking Equipment':
    case 'Power Protection & UPS':
    case 'Infrastructure Components':
      return 'Infrastructure';
    default:
      return 'Hardware';
  }
}

export function normalizeCatalogProduct(
  product: FilteredProduct,
): NormalizedCatalogProduct {
  const lifecycleStatus: ProductLifecycleStatus =
    product.lifecycleStatus ?? (product.active ? 'Active' : 'End of Sale');
  const productType: ProductType =
    product.productType ?? deriveDefaultProductType(product.category);
  const provenance: ProductRecordProvenance = product.provenance ?? {
    source: product.id.startsWith('odoo_') ? 'odoo-live' : 'synthetic-demo',
    isSynthetic: !product.id.startsWith('odoo_'),
    authoritativeForBusinessOps: product.id.startsWith('odoo_'),
    label: product.id.startsWith('odoo_')
      ? 'Odoo 18 Authoritative Catalog'
      : 'Synthetic Demo Catalog (Not Authoritative Data)',
  };

  const specs = product.specifications;
  const missingSpecFields: string[] = [];

  if (productType === 'Hardware' || productType === 'Infrastructure') {
    if (
      product.category !== 'Infrastructure Components' &&
      product.category !== 'Power Protection & UPS' &&
      !specs?.interfaces?.length &&
      !specs?.connectivity?.length
    ) {
      missingSpecFields.push('interfaces/connectivity');
    }
    if (!specs?.formFactor) {
      missingSpecFields.push('formFactor');
    }
    if (
      product.category !== 'Infrastructure Components' &&
      specs?.powerRequirementWatts === undefined &&
      specs?.powerOutputWatts === undefined
    ) {
      missingSpecFields.push('powerSpecWatts');
    }
  }

  const hasStructuredSpecs = Boolean(
    specs &&
      (specs.interfaces?.length ||
        specs.connectivity?.length ||
        specs.ports ||
        specs.formFactor ||
        specs.capacity ||
        specs.powerRequirementWatts !== undefined ||
        specs.powerOutputWatts !== undefined ||
        specs.supportedStandards?.length ||
        specs.requiredAccessories?.length ||
        specs.softwareDependencies?.length ||
        specs.compatibleWithSkus?.length),
  );

  return {
    product,
    lifecycleStatus,
    productType,
    provenance,
    hasStructuredSpecs,
    missingSpecFields,
  };
}

export function getProductStockSummary(
  product: Pick<FilteredProduct, 'id' | 'sku'>,
  inventory: InventoryItem[],
  branchId?: string,
): ProductStockSummary {
  const scoped = inventory.filter(
    (item) =>
      item.productId === product.id &&
      (!branchId || branchId === 'ALL' || item.branchId === branchId),
  );

  if (scoped.length === 0) {
    return {
      productId: product.id,
      sku: product.sku,
      availableQty: 0,
      committedQty: 0,
      netAvailableQty: 0,
      onOrderQty: 0,
      branchCount: 0,
      stockStatus: 'No Inventory Record',
    };
  }

  let availableQty = 0;
  let committedQty = 0;
  let onOrderQty = 0;
  const branches = new Set<string>();

  for (const row of scoped) {
    availableQty += row.availableQty;
    committedQty += row.committedQty;
    onOrderQty += row.onOrderQty;
    branches.add(row.branchId);
  }

  const netAvailableQty = Math.max(0, availableQty - committedQty);
  const stockStatus: ProductStockSummary['stockStatus'] =
    netAvailableQty <= 0
      ? 'Out of Stock'
      : scoped.some(
          (row) =>
            row.reorderPoint !== undefined &&
            row.availableQty - row.committedQty <= row.reorderPoint,
        )
        ? 'Low Stock'
        : 'In Stock';

  return {
    productId: product.id,
    sku: product.sku,
    availableQty,
    committedQty,
    netAvailableQty,
    onOrderQty,
    branchCount: branches.size,
    stockStatus,
  };
}

export function searchAndFilterProducts(
  products: FilteredProduct[],
  inventory: InventoryItem[],
  filters: ProductCatalogFilterOptions = {},
): NormalizedCatalogProduct[] {
  const query = (filters.query ?? '').trim().toLowerCase();

  return products
    .map(normalizeCatalogProduct)
    .filter(({ product, lifecycleStatus, productType }) => {
      if (filters.category && filters.category !== 'ALL' && product.category !== filters.category) {
        return false;
      }
      if (filters.brand && filters.brand !== 'ALL' && product.brand !== filters.brand) {
        return false;
      }
      if (
        filters.lifecycleStatus &&
        filters.lifecycleStatus !== 'ALL' &&
        lifecycleStatus !== filters.lifecycleStatus
      ) {
        return false;
      }
      if (
        filters.productType &&
        filters.productType !== 'ALL' &&
        productType !== filters.productType
      ) {
        return false;
      }
      if (filters.inStockOnly) {
        const stock = getProductStockSummary(product, inventory, filters.branchId);
        if (stock.netAvailableQty <= 0) {
          return false;
        }
      }
      if (!query) return true;

      const haystack = [
        product.name,
        product.sku,
        product.brand,
        product.manufacturer ?? '',
        product.model,
        product.variant ?? '',
        product.category,
        product.subcategory ?? '',
        product.specsSummary,
        ...(product.specifications?.interfaces ?? []),
        ...(product.specifications?.connectivity ?? []),
        ...(product.specifications?.supportedStandards ?? []),
      ]
        .join(' ')
        .toLowerCase();

      return haystack.includes(query);
    });
}

function formatListOrUnavailable(values?: string[]): { text: string; available: boolean } {
  if (!values || values.length === 0) {
    return { text: 'Unavailable', available: false };
  }
  return { text: values.join(', '), available: true };
}

export function compareProductsDeterministic(
  products: FilteredProduct[],
  inventory: InventoryItem[],
  branchId?: string,
): ProductComparisonResult {
  const normalized = products.map(normalizeCatalogProduct);
  if (normalized.length === 0) {
    return {
      products: [],
      rows: [],
      sharedStandards: [],
      sharedInterfaces: [],
      unavailableNotice: 'Select up to 4 products to run a side-by-side specification comparison.',
    };
  }

  const buildRow = (
    attribute: string,
    extractor: (item: NormalizedCatalogProduct) => { text: string; available: boolean },
  ): ProductComparisonRow => {
    const values = normalized.map((item) => {
      const extracted = extractor(item);
      return {
        sku: item.product.sku,
        value: extracted.text,
        available: extracted.available,
      };
    });
    const distinct = new Set(values.map((v) => v.value));
    return {
      attribute,
      values,
      differs: distinct.size > 1,
    };
  };

  const rows: ProductComparisonRow[] = [
    buildRow('Category / Type', (n) => ({
      text: `${n.product.category} (${n.productType})`,
      available: true,
    })),
    buildRow('Brand / Manufacturer', (n) => ({
      text: n.product.manufacturer && n.product.manufacturer !== n.product.brand
        ? `${n.product.brand} (${n.product.manufacturer})`
        : n.product.brand,
      available: Boolean(n.product.brand),
    })),
    buildRow('Variant / Model', (n) => ({
      text: n.product.variant || n.product.model || 'Unavailable',
      available: Boolean(n.product.variant || n.product.model),
    })),
    buildRow('Lifecycle Status', (n) => ({
      text: n.lifecycleStatus,
      available: true,
    })),
    buildRow('Provenance', (n) => ({
      text: n.product.localBranchId ? 'Department local' : n.provenance.isSynthetic ? 'Synthetic Demo' : 'Odoo 18 Authoritative',
      available: true,
    })),
    buildRow('Reference List Price', (n) => ({
      text:
        n.product.sellingPrice > 0
          ? `$${n.product.sellingPrice.toLocaleString()}${n.provenance.isSynthetic ? ' (Demo)' : ''}`
          : 'Unavailable',
      available: n.product.sellingPrice > 0,
    })),
    buildRow('Net Available Stock', (n) => {
      const s = getProductStockSummary(n.product, inventory, branchId);
      return {
        text:
          s.stockStatus === 'No Inventory Record'
            ? 'Unavailable (No inventory row)'
            : `${s.netAvailableQty} net (${s.availableQty} on-hand / ${s.onOrderQty} on-order)`,
        available: s.stockStatus !== 'No Inventory Record',
      };
    }),
    buildRow('Manufacturer Warranty', (n) => {
      const months = n.product.manufacturerWarrantyMonths ?? n.product.warrantyMonths;
      return {
        text: months > 0 ? `${months} months` : 'Unavailable',
        available: months > 0,
      };
    }),
    buildRow('Company Warranty (optional)', (n) => {
      const months = n.product.companyWarrantyMonths ?? 0;
      return {
        text: months > 0 ? `${months} months` : 'Not included',
        available: months > 0,
      };
    }),
    buildRow('Form Factor', (n) => ({
      text: n.product.specifications?.formFactor || 'Unavailable',
      available: Boolean(n.product.specifications?.formFactor),
    })),
    buildRow('Power Draw / Output', (n) => {
      const draw = n.product.specifications?.powerRequirementWatts;
      const out = n.product.specifications?.powerOutputWatts;
      if (out !== undefined) {
        return { text: `${out}W output capacity`, available: true };
      }
      if (draw !== undefined) {
        return { text: `${draw}W load draw`, available: true };
      }
      return { text: 'Unavailable', available: false };
    }),
    buildRow('Interfaces', (n) => formatListOrUnavailable(n.product.specifications?.interfaces)),
    buildRow('Connectivity', (n) => formatListOrUnavailable(n.product.specifications?.connectivity)),
    buildRow('Supported Standards', (n) =>
      formatListOrUnavailable(n.product.specifications?.supportedStandards),
    ),
    buildRow('Capacity / Duty', (n) => ({
      text:
        n.product.specifications?.capacity ||
        (n.product.monthlyDutyCycle ? `${n.product.monthlyDutyCycle.toLocaleString()} pages/mo` : '') ||
        (n.product.yieldPages ? `${n.product.yieldPages.toLocaleString()} pages yield` : '') ||
        'Unavailable',
      available: Boolean(
        n.product.specifications?.capacity || n.product.monthlyDutyCycle || n.product.yieldPages,
      ),
    })),
    buildRow('Supplier Reference', (n) => ({
      text: n.product.supplierName || 'Unavailable',
      available: Boolean(n.product.supplierName && !n.product.supplierName.includes('Unassigned')),
    })),
  ];

  const interfaceSets = normalized.map(
    (n) => new Set(n.product.specifications?.interfaces ?? []),
  );
  const standardSets = normalized.map(
    (n) => new Set(n.product.specifications?.supportedStandards ?? []),
  );

  const intersect = (sets: Set<string>[]): string[] => {
    if (sets.length < 2) return [];
    const [first, ...rest] = sets;
    return Array.from(first).filter((item) => rest.every((set) => set.has(item)));
  };

  const anyMissingSpecs = normalized.some((n) => !n.hasStructuredSpecs);

  return {
    products: normalized,
    rows,
    sharedInterfaces: intersect(interfaceSets),
    sharedStandards: intersect(standardSets),
    unavailableNotice: anyMissingSpecs
      ? 'One or more compared products lack full structured technical specifications. Missing values are marked Unavailable.'
      : undefined,
  };
}

export function findAlternativeProducts(
  target: FilteredProduct,
  catalog: FilteredProduct[],
  inventory: InventoryItem[],
  branchId?: string,
  limit = 4,
): FilteredProduct[] {
  const targetNorm = normalizeCatalogProduct(target);
  const targetInterfaces = new Set(target.specifications?.interfaces ?? []);

  return catalog
    .filter((candidate) => candidate.id !== target.id)
    .map((candidate) => {
      const norm = normalizeCatalogProduct(candidate);
      let score = 0;
      if (candidate.category === target.category) score += 50;
      if (norm.productType === targetNorm.productType) score += 20;
      if (norm.lifecycleStatus === 'Active') score += 25;
      else if (norm.lifecycleStatus === 'End of Sale' || norm.lifecycleStatus === 'Deprecated') {
        score -= 40;
      }
      if (candidate.specifications?.formFactor && candidate.specifications.formFactor === target.specifications?.formFactor) {
        score += 10;
      }
      const overlap = (candidate.specifications?.interfaces ?? []).filter((i) =>
        targetInterfaces.has(i),
      ).length;
      score += overlap * 8;

      const stock = getProductStockSummary(candidate, inventory, branchId);
      if (stock.netAvailableQty > 0) score += 15;

      return { candidate, score };
    })
    .filter(({ score, candidate }) => score >= 30 || candidate.category === target.category)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ candidate }) => candidate);
}

export function findRelatedProducts(
  target: FilteredProduct,
  catalog: FilteredProduct[],
  limit = 6,
): FilteredProduct[] {
  const directSkus = new Set<string>([
    ...(target.compatibleSkus ?? []),
    ...(target.specifications?.compatibleWithSkus ?? []),
    ...(target.specifications?.requiredAccessories ?? []),
    ...(target.specifications?.recommendedAccessories ?? []),
    ...(target.specifications?.consumableSkus ?? []),
    ...(target.specifications?.optionalSpares ?? []),
    ...(target.specifications?.maintenanceComponents ?? []),
    ...(target.specifications?.softwareDependencies ?? []),
  ]);

  const related: FilteredProduct[] = [];
  const seenIds = new Set<string>([target.id]);

  for (const item of catalog) {
    if (seenIds.has(item.id)) continue;
    const reverseMatch =
      (item.compatibleSkus ?? []).includes(target.sku) ||
      (item.specifications?.compatibleWithSkus ?? []).includes(target.sku);
    if (directSkus.has(item.sku) || reverseMatch) {
      related.push(item);
      seenIds.add(item.id);
    }
  }

  return related.slice(0, limit);
}

function getAllCompatibleSkuRefs(product: FilteredProduct): string[] {
  return Array.from(
    new Set([
      ...(product.compatibleSkus ?? []),
      ...(product.specifications?.compatibleWithSkus ?? []),
    ]),
  );
}

export function validateSolutionCompatibility(
  items: SolutionItemInput[],
  catalog: FilteredProduct[],
  requirements: SolutionRequirements = {},
): SolutionValidationResult {
  const evaluatedAt = new Date().toISOString();
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const bySku = new Map(catalog.map((p) => [p.sku, p]));

  const resolvedItems = items
    .filter((entry) => entry.quantity > 0)
    .map((entry) => {
      const product = byId.get(entry.productId);
      return product ? { ...entry, product, norm: normalizeCatalogProduct(product) } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const hasSynthetic = resolvedItems.some((i) => i.norm.provenance.isSynthetic);
  const provenanceNotice = hasSynthetic
    ? 'Deterministic validation evaluated against Synthetic Demo product metadata (not authoritative live Odoo specifications).'
    : 'Deterministic validation evaluated against mapped Odoo 18 catalog specifications.';

  if (resolvedItems.length === 0) {
    return {
      overallStatus: 'Incomplete Information',
      summary: 'No valid products are currently in the solution draft.',
      checks: [
        {
          id: 'chk_empty',
          dimension: 'Catalog Completeness',
          status: 'Incomplete Information',
          title: 'Solution draft is empty',
          detail: 'Add one or more products to evaluate compatibility, power capacity, rack fit, and dependencies.',
          affectedSkus: [],
        },
      ],
      missingComponents: [],
      suggestedAlternatives: [],
      powerSummary: {
        totalLoadWatts: null,
        ratedMaxTotalWatts: null,
        typicalOperatingTotalWatts: null,
        calculationStatus: 'not-applicable',
        calculationBasis: 'No products selected.',
        perProductBreakdown: [],
        assumptions: [],
        upsCapacityWatts: 0,
        upsPowerFactor: null,
        upsHeadroomWatts: null,
        itemsMissingPowerSpec: [],
        containsHighInrushLaserPrinters: false,
        containsServerOrStorage: false,
        backupPowerAssessment: 'Add products to assess electrical load and backup power needs.',
      },
      rackSummary: {
        applicable: false,
        requiredRackUnits: 0,
        availableCabinetUnits: 0,
        rackmountSkus: [],
        unverifiedPhysicalFitSkus: [],
        statusNote: 'Not applicable — no products selected.',
      },
      provenanceNotice,
      evaluatedAt,
    };
  }

  const checks: CompatibilityCheckResult[] = [];
  const missingComponents: MissingSolutionComponent[] = [];
  const suggestedAlternatives: SolutionValidationResult['suggestedAlternatives'] = [];
  const selectedSkuSet = new Set(resolvedItems.map((i) => i.product.sku));

  // 1. Lifecycle & Active status check
  const inactiveOrDeprecated = resolvedItems.filter(
    (i) => !i.product.active || i.norm.lifecycleStatus === 'Deprecated',
  );
  if (inactiveOrDeprecated.length > 0) {
    checks.push({
      id: 'chk_lifecycle_deprecated',
      dimension: 'Lifecycle & Support',
      status: 'Incompatible',
      title: 'Deprecated or inactive products included',
      detail: `${inactiveOrDeprecated.map((i) => i.product.sku).join(', ')} marked inactive or Deprecated and should be replaced before solution finalization.`,
      affectedSkus: inactiveOrDeprecated.map((i) => i.product.sku),
    });
  }

  const endOfSaleItems = resolvedItems.filter(
    (i) =>
      i.norm.lifecycleStatus === 'End of Sale' ||
      i.norm.lifecycleStatus === 'End of Support',
  );
  if (endOfSaleItems.length > 0) {
    checks.push({
      id: 'chk_lifecycle_eos',
      dimension: 'Lifecycle & Support',
      status: 'Requires Manual Verification',
      title: 'End-of-Sale / End-of-Support lifecycle items',
      detail: `${endOfSaleItems.map((i) => i.product.sku).join(', ')} carried as ${endOfSaleItems.map((i) => i.norm.lifecycleStatus).join(', ')}. Confirm remaining stock and support coverage.`,
      affectedSkus: endOfSaleItems.map((i) => i.product.sku),
    });
    for (const eos of endOfSaleItems) {
      const alts = findAlternativeProducts(eos.product, catalog, [], requirements.targetBranchId, 3);
      if (alts.length > 0) {
        suggestedAlternatives.push({
          forSku: eos.product.sku,
          reason: `${eos.product.sku} is ${eos.norm.lifecycleStatus}`,
          alternatives: alts,
        });
      }
    }
  }

  // 2. Specification Completeness check (never claim Compatible if key specs missing)
  const incompleteItems = resolvedItems.filter(
    (i) => !i.norm.hasStructuredSpecs || i.norm.missingSpecFields.length > 0,
  );
  if (incompleteItems.length > 0) {
    checks.push({
      id: 'chk_specs_incomplete',
      dimension: 'Catalog Completeness',
      status: 'Incomplete Information',
      title: 'Missing structured technical specifications',
      detail: `${incompleteItems.map((i) => `${i.product.sku} (${i.norm.missingSpecFields.join(', ') || 'all structured specs'})`).join('; ')}. Compatibility cannot be automatically guaranteed without complete attributes.`,
      affectedSkus: incompleteItems.map((i) => i.product.sku),
      missingDataFields: Array.from(
        new Set(incompleteItems.flatMap((i) => i.norm.missingSpecFields)),
      ),
    });
  } else {
    checks.push({
      id: 'chk_specs_complete',
      dimension: 'Catalog Completeness',
      status: 'Compatible',
      title: 'Structured specifications available for all items',
      detail: 'All selected products include structured interface, form factor, or dependency metadata.',
      affectedSkus: resolvedItems.map((i) => i.product.sku),
    });
  }

  // 3. Cross-product model, consumable, maintenance kit & interface compatibility check
  const hardwareSkus = resolvedItems
    .filter((i) => i.norm.productType === 'Hardware' || i.norm.productType === 'Infrastructure')
    .map((i) => i.product.sku);

  const resolvedPairKeys = new Set<string>();
  const registerPair = (a: string, b: string) => {
    const [first, second] = [a, b].sort();
    resolvedPairKeys.add(`${first}::${second}`);
  };
  const hasPair = (a: string, b: string) => {
    const [first, second] = [a, b].sort();
    return resolvedPairKeys.has(`${first}::${second}`);
  };

  for (const item of resolvedItems) {
    const refs = getAllCompatibleSkuRefs(item.product);
    const isConsumable = item.norm.productType === 'Consumable';
    const isMaintKit =
      item.product.category === 'Maintenance Kit' ||
      /maintenance kit|fuser|drum|roller/i.test(`${item.product.name} ${item.product.subcategory ?? ''}`);
    const isAccessory =
      !isConsumable &&
      !isMaintKit &&
      (item.product.category === 'Accessories & Peripherals' ||
        /dock|adapter|charger|mount|rail|transceiver/i.test(`${item.product.name} ${item.product.subcategory ?? ''}`));

    if (isConsumable) {
      if (refs.length === 0) {
        checks.push({
          id: `chk_cons_unknown_${item.product.sku}`,
          dimension: 'Required Accessories & Consumables',
          status: 'Incomplete Information',
          title: `Compatible host hardware unconfirmed for ${item.product.sku}`,
          detail: `${item.product.name} lacks compatible host SKU metadata.`,
          affectedSkus: [item.product.sku],
        });
      } else {
        const matchedHosts = refs.filter((sku) => selectedSkuSet.has(sku));
        if (matchedHosts.length > 0) {
          for (const h of matchedHosts) registerPair(item.product.sku, h);
          const matchedLabels = matchedHosts.map((sku) => {
            const p = bySku.get(sku);
            return p ? `${sku} (${p.name})` : sku;
          });
          checks.push({
            id: `chk_cons_match_${item.product.sku}`,
            dimension: 'Required Accessories & Consumables',
            status: 'Compatible',
            title: `${item.product.sku} matches ${matchedHosts.join(', ')}`,
            detail: `${item.product.name} is rated as compatible with ${matchedLabels.join(', ')}.`,
            affectedSkus: [item.product.sku, ...matchedHosts],
          });
        } else if (hardwareSkus.length > 0) {
          const printerPresent = resolvedItems.some(
            (h) =>
              h.product.category === 'Multifunction Printer' ||
              h.product.category === 'Office Printer',
          );
          checks.push({
            id: `chk_cons_mismatch_${item.product.sku}`,
            dimension: 'Required Accessories & Consumables',
            status: printerPresent ? 'Incompatible' : 'Requires Manual Verification',
            title: printerPresent
              ? `Consumable ${item.product.sku} does not match selected printer(s)`
              : `Host hardware ${refs.join(' / ')} not present for ${item.product.sku}`,
            detail: `${item.product.sku} (${item.product.name}) is rated only for ${refs.join(', ')}.`,
            affectedSkus: [item.product.sku, ...hardwareSkus],
          });
        }
      }
    } else if (isMaintKit || isAccessory || refs.length > 0) {
      if (refs.length === 0) continue;
      const matchedHosts = refs.filter((sku) => selectedSkuSet.has(sku));
      if (matchedHosts.length > 0) {
        // Only emit one positive check per pair to avoid duplicate reverse confirmations
        const newHosts = matchedHosts.filter((h) => !hasPair(item.product.sku, h));
        if (newHosts.length > 0) {
          for (const h of newHosts) registerPair(item.product.sku, h);
          const matchedLabels = newHosts.map((sku) => {
            const p = bySku.get(sku);
            return p ? `${sku} (${p.name})` : sku;
          });
          checks.push({
            id: `chk_model_match_${item.product.sku}`,
            dimension: 'Required Accessories & Consumables',
            status: 'Compatible',
            title: `${item.product.sku} works with ${newHosts.join(', ')}`,
            detail: `Catalog model compatibility confirms ${item.product.name} works with ${matchedLabels.join(', ')}.`,
            affectedSkus: [item.product.sku, ...newHosts],
          });
        }
      } else if (isMaintKit || isAccessory) {
        const refCategories = new Set(
          refs
            .map((sku) => bySku.get(sku)?.category)
            .filter((c): c is FilteredProduct['category'] => Boolean(c)),
        );
        const competingHosts = resolvedItems.filter(
          (other) =>
            other.product.id !== item.product.id &&
            (refCategories.has(other.product.category) ||
              (isMaintKit &&
                (other.product.category === 'Multifunction Printer' ||
                  other.product.category === 'Office Printer'))),
        );
        if (competingHosts.length > 0) {
          checks.push({
            id: `chk_model_mismatch_${item.product.sku}`,
            dimension: 'Required Accessories & Consumables',
            status: 'Incompatible',
            title: `${item.product.sku} does not match selected ${competingHosts.map((c) => c.product.sku).join(', ')}`,
            detail: `${item.product.sku} (${item.product.name}) lists compatibility only for ${refs.join(', ')}. Verify model fit with ${competingHosts.map((c) => `${c.product.sku} (${c.product.name})`).join(', ')}.`,
            affectedSkus: [item.product.sku, ...competingHosts.map((c) => c.product.sku)],
          });
        }
      }
    }
  }

  // 3b. Cross-product interface/port compatibility (docks & monitors vs laptops/desktops)
  const extractInterfaceTokens = (product: FilteredProduct): Map<string, string> => {
    const raw = [
      ...(product.specifications?.interfaces ?? []),
      ...(product.specifications?.connectivity ?? []),
      ...Object.keys(product.specifications?.ports ?? {}),
    ]
      .join(' ')
      .toLowerCase();
    const found = new Map<string, string>();
    const patterns: Array<[string, string, RegExp]> = [
      ['thunderbolt', 'Thunderbolt', /thunderbolt|\btb[34]\b/],
      ['usb-c', 'USB-C', /usb[\s-]?c|type[\s-]?c/],
      ['displayport', 'DisplayPort', /display\s?port|\bdp\s?\d|\bdp mst\b/],
      ['hdmi', 'HDMI', /\bhdmi\b/],
      ['vga', 'VGA', /\bvga\b/],
      ['rj45', 'Ethernet RJ45', /rj[\s-]?45|1gbe|10gbe|ethernet/],
      ['usb-a', 'USB-A', /usb[\s-]?a|usb\s?3\.\d/],
    ];
    for (const [key, label, regex] of patterns) {
      if (regex.test(raw)) found.set(key, label);
    }
    return found;
  };

  const computeHosts = resolvedItems.filter((i) =>
    /laptop|notebook|desktop|workstation|client|pc/i.test(
      `${i.product.category} ${i.product.subcategory ?? ''} ${i.product.name}`,
    ),
  );
  const peripherals = resolvedItems.filter((i) =>
    /dock|monitor|display/i.test(
      `${i.product.category} ${i.product.subcategory ?? ''} ${i.product.name}`,
    ),
  );

  for (const host of computeHosts) {
    const hostPorts = extractInterfaceTokens(host.product);
    if (hostPorts.size === 0) continue;
    for (const periph of peripherals) {
      if (host.product.id === periph.product.id) continue;
      if (hasPair(host.product.sku, periph.product.sku)) continue;
      const periphPorts = extractInterfaceTokens(periph.product);
      if (periphPorts.size === 0) continue;

      const isDock = /dock/i.test(`${periph.product.name} ${periph.product.subcategory ?? ''}`);
      const relevantKeys = isDock
        ? ['thunderbolt', 'usb-c']
        : ['thunderbolt', 'usb-c', 'displayport', 'hdmi', 'vga'];
      const sharedLabels = relevantKeys
        .filter((k) => hostPorts.has(k) && periphPorts.has(k))
        .map((k) => hostPorts.get(k)!);

      registerPair(host.product.sku, periph.product.sku);
      if (sharedLabels.length > 0) {
        checks.push({
          id: `chk_iface_match_${host.product.sku}_${periph.product.sku}`,
          dimension: 'Required Accessories & Consumables',
          status: 'Compatible',
          title: `${periph.product.sku} connects with ${host.product.sku} (${sharedLabels.join(', ')})`,
          detail: `Shared interface(s) confirmed: ${sharedLabels.join(', ')} between ${host.product.name} and ${periph.product.name}.`,
          affectedSkus: [host.product.sku, periph.product.sku],
        });
      } else {
        const hostList = Array.from(hostPorts.values()).join(', ');
        const periphList = Array.from(periphPorts.values()).join(', ');
        checks.push({
          id: `chk_iface_mismatch_${host.product.sku}_${periph.product.sku}`,
          dimension: 'Required Accessories & Consumables',
          status: 'Incompatible',
          title: `Port mismatch between ${periph.product.sku} and ${host.product.sku}`,
          detail: `${host.product.sku} lists [${hostList}], while ${periph.product.sku} lists [${periphList}]. Confirm adapter or select a compatible model.`,
          affectedSkus: [host.product.sku, periph.product.sku],
        });
      }
    }
  }

  // 4. Dependencies & missing components (classified distinctly!)
  const pushDependency = (
    parent: (typeof resolvedItems)[number],
    depSku: string,
    classification: DependencyClassification,
    fallbackReason: string,
  ) => {
    if (selectedSkuSet.has(depSku)) return;
    if (
      missingComponents.some(
        (m) => m.sku === depSku && m.requiredBySku === parent.product.sku && m.classification === classification,
      )
    ) {
      return;
    }
    const depProduct = bySku.get(depSku);
    const depType = depProduct ? normalizeCatalogProduct(depProduct).productType : 'Unknown';
    // Reclassify consumables even if a legacy/Odoo record listed them under requiredAccessories
    const effectiveClass: DependencyClassification =
      classification === 'required-accessory' && depType === 'Consumable'
        ? 'consumable'
        : classification;

    const isConsumable = effectiveClass === 'consumable';
    const isMaintenance = effectiveClass === 'maintenance-component';
    const isMandatory = effectiveClass === 'mandatory-component' || effectiveClass === 'required-accessory';

    let requiredForInitialOperation: boolean | 'unknown' = isMandatory;
    let quantityNote: string | undefined;
    if (isConsumable) {
      const starterFlag = parent.product.specifications?.shipsWithStarterConsumable;
      if (starterFlag === false) {
        requiredForInitialOperation = true;
        quantityNote = `Catalog indicates ${parent.product.sku} does not ship with starter consumable; verify required initial quantity (do not assume 1:1 without confirming customer usage).`;
      } else if (starterFlag === true) {
        requiredForInitialOperation = false;
        quantityNote = `Starter consumable ships in-box; treat ${depSku} as a spare or recurring supply based on monthly print volume.`;
      } else {
        requiredForInitialOperation = 'unknown';
        quantityNote =
          parent.product.specifications?.starterConsumableNote ||
          `Verify whether a starter cartridge ships in the box with ${parent.product.sku} before adding ${parent.quantity} unit(s).`;
      }
    }

    missingComponents.push({
      sku: depSku,
      name: depProduct ? depProduct.name : depSku,
      reason: isConsumable
        ? `Compatible recurring consumable for ${parent.product.sku} (${depProduct?.yieldPages ? `${depProduct.yieldPages.toLocaleString()}-page rated yield` : 'yield not specified'}). Not automatically mandatory for initial operation unless box contents exclude starter toner.`
        : fallbackReason,
      requiredBySku: parent.product.sku,
      parentSku: parent.product.sku,
      parentName: parent.product.name,
      recommendedCategory:
        depProduct?.category ??
        (effectiveClass === 'mandatory-component' ? 'Software & Licensing' : isConsumable ? 'Toner Cartridge' : 'Accessories & Peripherals'),
      severity: effectiveClass === 'mandatory-component' ? 'Required' : 'Advisory',
      classification: effectiveClass,
      requiredForInitialOperation,
      isRecurringConsumable: isConsumable || isMaintenance,
      quantitySufficiency: isConsumable || isMaintenance ? 'unverified' : 'not-applicable',
      quantityNote,
    });
  };

  for (const item of resolvedItems) {
    for (const accSku of item.product.specifications?.requiredAccessories ?? []) {
      pushDependency(
        item,
        accSku,
        'required-accessory',
        `Listed in required accessories for ${item.product.sku}.`,
      );
    }
    for (const recSku of item.product.specifications?.recommendedAccessories ?? []) {
      pushDependency(
        item,
        recSku,
        'recommended-accessory',
        `Recommended accessory for ${item.product.sku}. Confirm with customer whether required.`,
      );
    }
    for (const consSku of item.product.specifications?.consumableSkus ?? []) {
      pushDependency(
        item,
        consSku,
        'consumable',
        `Compatible consumable for ${item.product.sku}.`,
      );
    }
    for (const spareSku of item.product.specifications?.optionalSpares ?? []) {
      pushDependency(
        item,
        spareSku,
        'optional-spare',
        `Optional spare component for ${item.product.sku}.`,
      );
    }
    for (const maintSku of item.product.specifications?.maintenanceComponents ?? []) {
      pushDependency(
        item,
        maintSku,
        'maintenance-component',
        `Maintenance component for ${item.product.sku} based on duty cycle / service interval.`,
      );
    }
    for (const depSku of item.product.specifications?.softwareDependencies ?? []) {
      pushDependency(
        item,
        depSku,
        'mandatory-component',
        `Listed in software dependencies for ${item.product.sku}. Required for operation unless already licensed.`,
      );
    }
  }

  if (missingComponents.length > 0) {
    const hasMandatory = missingComponents.some(
      (m) => m.classification === 'mandatory-component' || m.classification === 'required-accessory',
    );
    const hasConsumableOnly = missingComponents.every((m) => m.classification === 'consumable');
    checks.push({
      id: 'chk_missing_deps',
      dimension: hasMandatory && missingComponents.some((m) => m.classification === 'mandatory-component')
        ? 'Software & Licensing'
        : 'Required Accessories & Consumables',
      status: 'Requires Manual Verification',
      title: hasConsumableOnly
        ? `${missingComponents.length} compatible consumable(s) not included — verify starter/spare needs`
        : `${missingComponents.length} related/dependent component(s) absent from solution`,
      detail: missingComponents
        .map((m) => `${m.sku ?? m.name} (${m.classification.replace(/-/g, ' ')}) for ${m.requiredBySku}`)
        .join('; '),
      affectedSkus: Array.from(new Set(missingComponents.map((m) => m.requiredBySku))),
    });
  }

  // 5. Power & UPS capacity checks (traceable, honest, category-aware)
  const upsItems = resolvedItems.filter(
    (i) => i.product.category === 'Power Protection & UPS',
  );
  const nonUpsConsumers = resolvedItems.filter(
    (i) => i.product.category !== 'Power Protection & UPS',
  );

  const containsServerOrStorage = nonUpsConsumers.some(
    (i) => i.product.category === 'Servers & Storage',
  );
  const containsHighInrushLaserPrinters = nonUpsConsumers.some(
    (i) =>
      (i.product.category === 'Multifunction Printer' || i.product.category === 'Office Printer') &&
      !/inkjet|workforce|eco-tank/i.test(`${i.product.name} ${i.product.subcategory ?? ''} ${i.product.specsSummary}`),
  );
  const isPrintersOnlySolution =
    nonUpsConsumers.length > 0 &&
    nonUpsConsumers.every(
      (i) =>
        i.product.category === 'Multifunction Printer' ||
        i.product.category === 'Office Printer' ||
        i.norm.productType === 'Consumable' ||
        i.product.category === 'Maintenance Kit',
    );

  const perProductBreakdown: PowerBreakdownItem[] = [];
  let knownLineWattsTotal = 0;
  let ratedMaxSum = 0;
  let hasRatedMax = false;
  let typicalSum = 0;
  let hasTypical = false;
  let hasUnverifiedDemoPower = false;
  let anyPowerValuePresent = false;
  const itemsMissingPowerSpec: string[] = [];

  for (const item of nonUpsConsumers) {
    const sp = item.product.specifications;
    const isElectricalDevice =
      item.norm.productType === 'Hardware' ||
      (item.norm.productType === 'Infrastructure' && item.product.category !== 'Infrastructure Components');

    let perUnitWatts: number | null = null;
    let powerType: PowerBreakdownItem['powerType'] = 'unavailable';
    let sourceNote = 'No electrical wattage specification recorded.';

    if (sp?.typicalOperatingWatts !== undefined) {
      perUnitWatts = sp.typicalOperatingWatts;
      powerType = 'typical-operating';
      sourceNote = sp.powerSourceNote || 'Typical operating wattage from catalog metadata.';
      typicalSum += sp.typicalOperatingWatts * item.quantity;
      hasTypical = true;
      if (sp.maxPowerWatts !== undefined) {
        ratedMaxSum += sp.maxPowerWatts * item.quantity;
        hasRatedMax = true;
      }
      anyPowerValuePresent = true;
    } else if (sp?.maxPowerWatts !== undefined) {
      perUnitWatts = sp.maxPowerWatts;
      powerType = sp.powerBasis === 'unverified-demo' || item.norm.provenance.isSynthetic
        ? 'unverified-demo'
        : 'rated-maximum';
      sourceNote = sp.powerSourceNote || 'Maximum rated wattage (peak draw, not continuous average).';
      ratedMaxSum += sp.maxPowerWatts * item.quantity;
      hasRatedMax = true;
      if (powerType === 'unverified-demo') hasUnverifiedDemoPower = true;
      anyPowerValuePresent = true;
    } else if (sp?.powerRequirementWatts !== undefined) {
      perUnitWatts = sp.powerRequirementWatts;
      powerType =
        sp.powerBasis === 'unverified-demo'
          ? 'unverified-demo'
          : sp.powerBasis === 'typical-operating'
            ? 'typical-operating'
            : sp.powerBasis === 'estimated'
              ? 'estimated'
              : 'rated-maximum';
      sourceNote =
        sp.powerSourceNote ||
        (item.norm.provenance.isSynthetic
          ? 'Synthetic demo catalog powerRequirementWatts (verify against official manufacturer datasheet).'
          : 'Catalog powerRequirementWatts specification.');
      if (powerType === 'unverified-demo') {
        hasUnverifiedDemoPower = true;
        ratedMaxSum += sp.powerRequirementWatts * item.quantity;
        hasRatedMax = true;
      } else {
        ratedMaxSum += sp.powerRequirementWatts * item.quantity;
        hasRatedMax = true;
      }
      anyPowerValuePresent = true;
    } else if (isElectricalDevice) {
      itemsMissingPowerSpec.push(item.product.sku);
    }

    const lineWatts = perUnitWatts !== null ? perUnitWatts * item.quantity : null;
    if (lineWatts !== null) knownLineWattsTotal += lineWatts;

    if (isElectricalDevice || perUnitWatts !== null) {
      perProductBreakdown.push({
        sku: item.product.sku,
        name: item.product.name,
        category: item.product.category,
        quantity: item.quantity,
        perUnitWatts,
        powerType,
        lineWatts,
        sourceNote,
      });
    }
  }

  let upsCapacityWatts = 0;
  let upsPowerFactor: number | null = null;
  for (const ups of upsItems) {
    upsCapacityWatts += (ups.product.specifications?.powerOutputWatts ?? 0) * ups.quantity;
    if (ups.product.specifications?.powerFactor !== undefined) {
      upsPowerFactor = ups.product.specifications.powerFactor;
    }
  }

  const calculationStatus: SolutionValidationResult['powerSummary']['calculationStatus'] =
    perProductBreakdown.length === 0
      ? 'not-applicable'
      : itemsMissingPowerSpec.length > 0 || !anyPowerValuePresent
        ? 'incomplete'
        : hasUnverifiedDemoPower
          ? 'qualified-estimate'
          : 'complete-verified';

  // Never report a numeric total as verified when no power specs exist or devices are missing specs
  const totalLoadWatts: number | null = anyPowerValuePresent ? knownLineWattsTotal : null;

  const powerAssumptions: string[] = [];
  if (hasUnverifiedDemoPower) {
    powerAssumptions.push(
      'One or more devices rely on unverified demo catalog peak wattage — confirm actual active/standby/peak ratings from manufacturer datasheets before sizing electrical protection.',
    );
  }
  if (itemsMissingPowerSpec.length > 0) {
    powerAssumptions.push(
      `Missing power specifications were NOT treated as zero for: ${itemsMissingPowerSpec.join(', ')}.`,
    );
  }
  if (containsHighInrushLaserPrinters) {
    powerAssumptions.push(
      'Laser printers/MFPs have intermittent fuser peak/inrush draw much higher than standby or average print draw; standard office/server UPS sizing should NOT simply sum peak wattage without verifying branch layout and manufacturer UPS guidance.',
    );
  }
  if (upsItems.length > 0 && upsPowerFactor === null) {
    powerAssumptions.push('UPS power factor metadata is not recorded; confirm VA-to-Watts rating from datasheet.');
  }

  const rackServersOrSwitches = nonUpsConsumers.filter((i) =>
    (i.product.specifications?.formFactor ?? '').toLowerCase().includes('rackmount'),
  );

  let backupPowerAssessment = '';

  if (upsItems.length > 0) {
    const rackUpsCount = upsItems.filter((u) =>
      (u.product.specifications?.formFactor ?? '').toLowerCase().includes('rack'),
    ).length;

    if (rackServersOrSwitches.length > 0 && rackUpsCount === 0) {
      checks.push({
        id: 'chk_ups_form_mismatch',
        dimension: 'Form Factor & Rack Space',
        status: 'Incompatible',
        title: 'Desktop UPS selected for rackmount infrastructure',
        detail: `Rackmount equipment (${rackServersOrSwitches.map((i) => i.product.sku).join(', ')}) paired only with non-rack UPS (${upsItems.map((u) => u.product.sku).join(', ')}).`,
        affectedSkus: [
          ...rackServersOrSwitches.map((i) => i.product.sku),
          ...upsItems.map((u) => u.product.sku),
        ],
      });
    }

    if (upsCapacityWatts <= 0) {
      backupPowerAssessment = 'Selected UPS lacks verified output wattage; sizing cannot be completed.';
      checks.push({
        id: 'chk_ups_spec_missing',
        dimension: 'Power & UPS Capacity',
        status: 'Incomplete Information',
        title: 'UPS output wattage specification missing',
        detail: 'Selected UPS lacks powerOutputWatts metadata.',
        affectedSkus: upsItems.map((u) => u.product.sku),
        missingDataFields: ['powerOutputWatts'],
      });
    } else if (totalLoadWatts !== null && totalLoadWatts > upsCapacityWatts) {
      const deficit = totalLoadWatts - upsCapacityWatts;
      backupPowerAssessment = `Configured load (${totalLoadWatts.toLocaleString()}W) exceeds UPS continuous output (${upsCapacityWatts.toLocaleString()}W) by ${deficit.toLocaleString()}W.`;
      checks.push({
        id: 'chk_ups_overload',
        dimension: 'Power & UPS Capacity',
        status: 'Incompatible',
        title: `Total hardware load (${totalLoadWatts}W) exceeds UPS capacity (${upsCapacityWatts}W)`,
        detail: `Solution power demand exceeds configured UPS capacity by ${deficit}W. Upgrade UPS sizing or add additional UPS units.`,
        affectedSkus: [
          ...upsItems.map((u) => u.product.sku),
          ...nonUpsConsumers
            .filter((i) => (i.product.specifications?.powerRequirementWatts ?? 0) > 0)
            .map((i) => i.product.sku),
        ],
      });
      for (const undersizedUps of upsItems) {
        const biggerUps = findAlternativeProducts(
          undersizedUps.product,
          catalog,
          [],
          requirements.targetBranchId,
          3,
        ).filter(
          (alt) =>
            (alt.specifications?.powerOutputWatts ?? 0) >= totalLoadWatts,
        );
        if (biggerUps.length > 0) {
          suggestedAlternatives.push({
            forSku: undersizedUps.product.sku,
            reason: `Insufficient UPS output (${upsCapacityWatts}W < ${totalLoadWatts}W load)`,
            alternatives: biggerUps,
          });
        }
      }
    } else if (itemsMissingPowerSpec.length > 0) {
      backupPowerAssessment = `UPS output (${upsCapacityWatts}W) covers known load (${totalLoadWatts ?? 0}W), but wattage is missing for ${itemsMissingPowerSpec.join(', ')}.`;
      checks.push({
        id: 'chk_ups_partial_load',
        dimension: 'Power & UPS Capacity',
        status: 'Incomplete Information',
        title: 'UPS capacity check incomplete due to missing device wattage',
        detail: `Rated UPS capacity (${upsCapacityWatts}W) covers known load (${totalLoadWatts ?? 0}W), but wattage is unavailable for: ${itemsMissingPowerSpec.join(', ')}.`,
        affectedSkus: itemsMissingPowerSpec,
        missingDataFields: ['powerRequirementWatts'],
      });
    } else {
      const headroom = upsCapacityWatts - (totalLoadWatts ?? 0);
      backupPowerAssessment = `UPS output (${upsCapacityWatts}W) covers calculated load (${totalLoadWatts ?? 0}W) with ${headroom}W headroom${hasUnverifiedDemoPower ? ' (based on demo metadata — verify datasheet)' : ''}.`;
      checks.push({
        id: 'chk_ups_ok',
        dimension: 'Power & UPS Capacity',
        status: 'Compatible',
        title: 'UPS output covers total rated load',
        detail: `UPS continuous output (${upsCapacityWatts}W) covers total rated load (${totalLoadWatts ?? 0}W) with ${headroom}W headroom.`,
        affectedSkus: upsItems.map((u) => u.product.sku),
      });
    }
  } else if (requirements.requireBackupPower || containsServerOrStorage) {
    if (containsServerOrStorage) {
      const recUps = catalog.find(
        (p) =>
          p.sku === 'PWR-UPS-2200R' &&
          (totalLoadWatts === null || (p.specifications?.powerOutputWatts ?? 0) >= totalLoadWatts),
      );
      if (recUps) {
        missingComponents.push({
          sku: recUps.sku,
          name: recUps.name,
          reason: `Server/storage infrastructure requires backup power protection; ${recUps.sku} (${recUps.specifications?.powerOutputWatts ?? 'unverified'}W rackmount) is rated for rack environments.`,
          requiredBySku: resolvedItems.find((i) => i.product.category === 'Servers & Storage')?.product.sku ?? 'Solution',
          parentSku: resolvedItems.find((i) => i.product.category === 'Servers & Storage')?.product.sku,
          recommendedCategory: 'Power Protection & UPS',
          severity: 'Advisory',
          classification: 'recommended-accessory',
          requiredForInitialOperation: false,
          isRecurringConsumable: false,
          quantitySufficiency: 'unverified',
          quantityNote: 'Verify runtime target, voltage, and growth headroom before finalizing UPS quantity.',
        });
      }
      backupPowerAssessment = totalLoadWatts !== null
        ? `Backup power needed for server/storage hardware (known load: ${totalLoadWatts}W). No UPS selected yet.`
        : 'Backup power needed for server/storage hardware, but wattage data is incomplete.';
      checks.push({
        id: 'chk_ups_absent',
        dimension: 'Power & UPS Capacity',
        status: 'Requires Manual Verification',
        title: 'No UPS / power protection included for server/storage hardware',
        detail:
          totalLoadWatts !== null
            ? `Known hardware load is ${totalLoadWatts}W across selected items, with no UPS included in the solution.`
            : 'No UPS is included and power load cannot be calculated reliably due to missing specifications.',
        affectedSkus: resolvedItems.map((i) => i.product.sku),
      });
    } else if (isPrintersOnlySolution && containsHighInrushLaserPrinters) {
      const primaryPrinter = nonUpsConsumers[0];
      backupPowerAssessment =
        'No UPS included. Because this solution contains laser printers/MFPs only (no server/storage hardware), a rackmount server UPS is NOT automatically recommended. Laser fuser peak draw, per-location deployment, voltage, and runtime requirements must be verified before selecting surge protection or UPS units.';
      checks.push({
        id: 'chk_ups_absent',
        dimension: 'Power & UPS Capacity',
        status: 'Requires Manual Verification',
        title: 'Backup power requested for laser printer/MFP deployment — verify site protection needs',
        detail: `Backup power is marked required for ${nonUpsConsumers.map((i) => `${i.quantity}× ${i.product.sku}`).join(', ')}. ${
          hasUnverifiedDemoPower
            ? 'Current wattage values are unverified demo peak estimates — do not size a single central server UPS from summed peak numbers.'
            : 'Verify continuous vs peak fuser draw, branch/room distribution, and required runtime before selecting power protection.'
        } No rackmount server UPS has been automatically recommended.`,
        affectedSkus: primaryPrinter ? nonUpsConsumers.map((i) => i.product.sku) : [],
        missingDataFields: hasUnverifiedDemoPower
          ? ['typicalOperatingWatts', 'verified datasheet peak/inrush draw', 'runtime target']
          : ['runtime target', 'deployment distribution'],
      });
    } else {
      backupPowerAssessment =
        totalLoadWatts !== null
          ? `Backup power was requested, with no UPS currently selected (known catalog load: ${totalLoadWatts}W — verify datasheet ratings and runtime targets).`
          : 'Backup power was requested, with no UPS currently selected and incomplete device wattage metadata.';
      checks.push({
        id: 'chk_ups_absent',
        dimension: 'Power & UPS Capacity',
        status: 'Requires Manual Verification',
        title: 'Backup power requested — no UPS included yet',
        detail:
          'Confirm which selected devices require battery runtime vs surge protection, installation locations, voltage, and datasheet wattage before selecting a UPS.',
        affectedSkus: nonUpsConsumers.map((i) => i.product.sku),
      });
    }
  } else {
    backupPowerAssessment =
      totalLoadWatts !== null
        ? `Backup power was not requested. Known catalog load: ${totalLoadWatts}W${hasUnverifiedDemoPower ? ' (unverified demo estimate)' : ''}.`
        : 'Backup power was not requested and device wattage metadata is incomplete.';
  }

  // 6. Rack space & cabinet check (ONLY applicable when verified rackmount items exist!)
  const cabinetItems = resolvedItems.filter(
    (i) =>
      i.product.category === 'Infrastructure Components' &&
      (i.product.specifications?.rackUnits ?? 0) >= 6,
  );
  const rackEquipment = resolvedItems.filter(
    (i) =>
      !cabinetItems.some((cab) => cab.product.id === i.product.id) &&
      (i.product.specifications?.rackUnits ?? 0) > 0,
  );
  const unverifiedPhysicalFitSkus = nonUpsConsumers
    .filter(
      (i) =>
        (i.product.category === 'Servers & Storage' || i.product.category === 'Networking Equipment') &&
        !(i.product.specifications?.rackUnits ?? 0) &&
        !(i.product.specifications?.formFactor ?? '').toLowerCase().includes('ceiling') &&
        !(i.product.specifications?.formFactor ?? '').toLowerCase().includes('desktop'),
    )
    .map((i) => i.product.sku);

  const requiredRackUnits = rackEquipment.reduce(
    (sum, item) => sum + (item.product.specifications?.rackUnits ?? 0) * item.quantity,
    0,
  );
  const availableCabinetUnits = cabinetItems.reduce(
    (sum, cab) => sum + (cab.product.specifications?.rackUnits ?? 0) * cab.quantity,
    0,
  );
  const rackApplicable = rackEquipment.length > 0 || cabinetItems.length > 0;
  let rackStatusNote = 'Not applicable — no selected products require rack mounting.';

  if (rackEquipment.length > 0 && cabinetItems.length > 0) {
    if (requiredRackUnits > availableCabinetUnits) {
      rackStatusNote = `Rack overflow: ${requiredRackUnits}U required exceeds ${availableCabinetUnits}U cabinet capacity.`;
      checks.push({
        id: 'chk_rack_overflow',
        dimension: 'Form Factor & Rack Space',
        status: 'Incompatible',
        title: `Rack space overflow (${requiredRackUnits}U required > ${availableCabinetUnits}U cabinet)`,
        detail: 'Selected rackmount servers/switches/UPS exceed enclosure U capacity.',
        affectedSkus: [
          ...rackEquipment.map((i) => i.product.sku),
          ...cabinetItems.map((i) => i.product.sku),
        ],
      });
    } else {
      rackStatusNote = `${requiredRackUnits}U of ${availableCabinetUnits}U allocated (${availableCabinetUnits - requiredRackUnits}U spare).`;
      checks.push({
        id: 'chk_rack_ok',
        dimension: 'Form Factor & Rack Space',
        status: 'Compatible',
        title: `Rack enclosure accommodates ${requiredRackUnits}U of ${availableCabinetUnits}U`,
        detail: `${availableCabinetUnits - requiredRackUnits}U spare rack capacity remains for airflow and cable management.`,
        affectedSkus: [
          ...rackEquipment.map((i) => i.product.sku),
          ...cabinetItems.map((i) => i.product.sku),
        ],
      });
    }
  } else if (rackEquipment.length > 0 && requirements.requireRackEnclosure) {
    rackStatusNote = `${requiredRackUnits}U of rackmount equipment selected with no rack cabinet included.`;
    checks.push({
      id: 'chk_rack_missing',
      dimension: 'Form Factor & Rack Space',
      status: 'Requires Manual Verification',
      title: `Rack cabinet omitted for ${requiredRackUnits}U of rackmount equipment`,
      detail: 'Verify whether customer already has an EIA-310-E 19-inch rack enclosure.',
      affectedSkus: rackEquipment.map((i) => i.product.sku),
    });
  } else if (rackEquipment.length > 0) {
    rackStatusNote = `${requiredRackUnits}U of rackmount equipment selected (no cabinet included; rack enclosure not marked required).`;
  } else if (cabinetItems.length > 0) {
    rackStatusNote = `${availableCabinetUnits}U cabinet selected with no rackmount devices assigned yet.`;
  }

  // 7. Network & PoE check
  const poeEndpoints = resolvedItems.filter((i) =>
    (i.product.specifications?.connectivity ?? []).some((c) =>
      c.toLowerCase().includes('poe'),
    ) && i.product.category !== 'Networking Equipment',
  );
  const poeApEndpoints = resolvedItems.filter(
    (i) =>
      i.product.sku === 'NET-AP6-PRO' ||
      ((i.product.specifications?.connectivity ?? []).some((c) =>
        c.toLowerCase().includes('poe'),
      ) &&
        !String(i.product.specifications?.capacity ?? '')
          .toLowerCase()
          .includes('poe+ budget')),
  );
  const poeSwitches = resolvedItems.filter((i) =>
    String(i.product.specifications?.capacity ?? '')
      .toLowerCase()
      .includes('poe+ budget'),
  );

  const uniquePoeClients = Array.from(new Set([...poeEndpoints, ...poeApEndpoints]));
  if (uniquePoeClients.length > 0 && poeSwitches.length > 0) {
    const totalPoeDraw = uniquePoeClients.reduce(
      (sum, client) =>
        sum + (client.product.specifications?.powerRequirementWatts ?? 20) * client.quantity,
      0,
    );
    const totalSwitchPorts = poeSwitches.reduce(
      (sum, sw) => sum + (sw.product.specifications?.ports?.['1GbE RJ45 PoE+'] ?? 24) * sw.quantity,
      0,
    );
    const neededPorts = uniquePoeClients.reduce((sum, c) => sum + c.quantity, 0);
    if (neededPorts > totalSwitchPorts || totalPoeDraw > 370 * poeSwitches.reduce((s, x) => s + x.quantity, 0)) {
      checks.push({
        id: 'chk_poe_capacity',
        dimension: 'Network & PoE Connectivity',
        status: 'Incompatible',
        title: 'PoE+ endpoints exceed switch PoE budget or port count',
        detail: `${neededPorts} PoE endpoints (~${totalPoeDraw}W) exceed switch capacity (${totalSwitchPorts} ports).`,
        affectedSkus: [
          ...uniquePoeClients.map((c) => c.product.sku),
          ...poeSwitches.map((s) => s.product.sku),
        ],
      });
    } else {
      checks.push({
        id: 'chk_poe_ok',
        dimension: 'Network & PoE Connectivity',
        status: 'Compatible',
        title: 'PoE+ switch ports and budget support connected access points',
        detail: `${neededPorts} PoE+ endpoint(s) (~${totalPoeDraw}W) fit within ${totalSwitchPorts} PoE+ port(s).`,
        affectedSkus: [
          ...uniquePoeClients.map((c) => c.product.sku),
          ...poeSwitches.map((s) => s.product.sku),
        ],
      });
    }
  } else if (uniquePoeClients.length > 0 && poeSwitches.length === 0) {
    checks.push({
      id: 'chk_poe_switch_missing',
      dimension: 'Network & PoE Connectivity',
      status: 'Requires Manual Verification',
      title: 'PoE+ access point requires PoE+ switch or injector',
      detail: `${uniquePoeClients.map((c) => c.product.sku).join(', ')} require 802.3at PoE+ power; confirm customer switch supports PoE+.`,
      affectedSkus: uniquePoeClients.map((c) => c.product.sku),
    });
  }

  // Overall deterministic aggregation
  let overallStatus: CompatibilityOverallStatus = 'Compatible';
  if (checks.some((c) => c.status === 'Incompatible')) {
    overallStatus = 'Incompatible';
  } else if (checks.some((c) => c.status === 'Incomplete Information')) {
    overallStatus = 'Incomplete Information';
  } else if (checks.some((c) => c.status === 'Requires Manual Verification')) {
    overallStatus = 'Requires Manual Verification';
  }

  const summaryByStatus: Record<CompatibilityOverallStatus, string> = {
    Compatible: `All ${checks.length} deterministic checks passed across specifications, power capacity, rack fit, and connectivity.`,
    Incompatible: `Blocking compatibility issue(s) detected across ${checks.filter((c) => c.status === 'Incompatible').length} rule check(s). Resolve before preparing an official quotation.`,
    'Incomplete Information': `Compatibility cannot be guaranteed because required product specifications are unavailable on one or more items.`,
    'Requires Manual Verification': `No hard conflict detected, but ${checks.filter((c) => c.status === 'Requires Manual Verification').length} engineering/dependency check(s) require manual confirmation.`,
  };

  const calculationBasis =
    calculationStatus === 'not-applicable'
      ? 'No electrical devices selected.'
      : calculationStatus === 'incomplete'
        ? `Incomplete — ${itemsMissingPowerSpec.length} device(s) lack power specifications (missing values not counted as 0W).`
        : hasUnverifiedDemoPower
          ? 'Qualified estimate from synthetic demo peak/rated wattage metadata — not verified against manufacturer datasheet.'
          : hasTypical
            ? 'Calculated from typical operating wattage specifications.'
            : 'Calculated from catalog maximum rated wattage specifications.';

  return {
    overallStatus,
    summary: summaryByStatus[overallStatus],
    checks,
    missingComponents,
    suggestedAlternatives,
    powerSummary: {
      totalLoadWatts,
      ratedMaxTotalWatts: hasRatedMax ? ratedMaxSum : null,
      typicalOperatingTotalWatts: hasTypical ? typicalSum : null,
      calculationStatus,
      calculationBasis,
      perProductBreakdown,
      assumptions: powerAssumptions,
      upsCapacityWatts,
      upsPowerFactor,
      upsHeadroomWatts:
        upsItems.length > 0 && totalLoadWatts !== null && itemsMissingPowerSpec.length === 0
          ? upsCapacityWatts - totalLoadWatts
          : null,
      itemsMissingPowerSpec,
      containsHighInrushLaserPrinters,
      containsServerOrStorage,
      backupPowerAssessment,
    },
    rackSummary: {
      applicable: rackApplicable,
      requiredRackUnits,
      availableCabinetUnits,
      rackmountSkus: rackEquipment.map((i) => i.product.sku),
      unverifiedPhysicalFitSkus,
      statusNote: rackStatusNote,
    },
    provenanceNotice,
    evaluatedAt,
  };
}

/**
 * Computes a stable fingerprint of a solution's items, customer context,
 * requirements notes, and engineering flags so any material edit marks
 * previously saved compatibility/compliance checks as outdated.
 */
export function computeSolutionConfigFingerprint(input: {
  items: SolutionItemInput[];
  customerName?: string;
  requirementsNotes?: string;
  requireBackupPower?: boolean;
  requireRackEnclosure?: boolean;
}): string {
  const sortedItems = [...input.items]
    .map((i) => `${i.productId}:${i.quantity}`)
    .sort()
    .join('|');
  const raw = [
    sortedItems,
    (input.customerName || '').trim().toLowerCase(),
    (input.requirementsNotes || '').trim(),
    input.requireBackupPower ? 'bp1' : 'bp0',
    input.requireRackEnclosure ? 'rk1' : 'rk0',
  ].join('::');
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `cfg_${(hash >>> 0).toString(16)}`;
}

/**
 * Generates exactly 4 context-aware clarifying questions grounded in the
 * actual selected product categories, quantities, and unresolved findings.
 */
export function generateContextualClarifyingQuestions(
  items: SolutionItemInput[],
  catalog: FilteredProduct[],
  validation: SolutionValidationResult,
  options: {
    customerName?: string;
    requireBackupPower?: boolean;
    requireRackEnclosure?: boolean;
  } = {},
): string[] {
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const resolved = items
    .map((entry) => ({ ...entry, product: byId.get(entry.productId) }))
    .filter((entry): entry is SolutionItemInput & { product: FilteredProduct } => Boolean(entry.product));

  const customerRaw = (options.customerName || '').trim();
  const hasCustomer = customerRaw.length > 0 && customerRaw.toLowerCase() !== 'the customer';
  const customerPhrase = hasCustomer ? `for **${customerRaw}**` : '(customer context has not been provided)';

  const totalUnits = resolved.reduce((s, r) => s + r.quantity, 0);
  const printers = resolved.filter(
    (r) => r.product.category === 'Multifunction Printer' || r.product.category === 'Office Printer',
  );
  const totalPrinters = printers.reduce((s, r) => s + r.quantity, 0);
  const servers = resolved.filter((r) => r.product.category === 'Servers & Storage');
  const network = resolved.filter((r) => r.product.category === 'Networking Equipment');
  const hasConsumablesFlagged = validation.missingComponents.some((m) => m.classification === 'consumable');
  const hasConsumablesSelected = resolved.some((r) => normalizeCatalogProduct(r.product).productType === 'Consumable');

  const questions: string[] = [];

  if (printers.length > 0 && servers.length === 0) {
    questions.push(
      `Are the **${totalPrinters} printer(s)** ${customerPhrase} intended for a single site or multiple branches/floors?`,
    );
    questions.push(
      `What are the expected monthly print volumes per device and the color vs. monochrome requirements ${customerPhrase}?`,
    );
    if (hasConsumablesFlagged || hasConsumablesSelected) {
      questions.push(
        `Is toner/consumable supply expected for initial deployment, and what spare or replenishment quantity should be included (do not assume 1:1 without confirming starter cartridges)?`,
      );
    } else {
      questions.push(
        `Which network connections (Ethernet, Wi-Fi), security standards, and warranty/maintenance terms are required for the printers?`,
      );
    }
    if (options.requireBackupPower) {
      questions.push(
        `What backup power protection (surge vs. battery runtime) and expected operating duration are needed at each printer installation location?`,
      );
    } else {
      questions.push(
        `Are there any site power stability or warranty/service-level expectations at each installation location before quoting?`,
      );
    }
    return questions.slice(0, 4);
  }

  if (servers.length > 0) {
    questions.push(
      `Where will the server/storage hardware ${customerPhrase} be installed, and is there an existing 19-inch rack with sufficient U space, cooling, and airflow?`,
    );
    questions.push(
      options.requireBackupPower || validation.powerSummary.upsCapacityWatts === 0
        ? `What target UPS runtime (minutes), site input voltage, and redundancy level are required for the server load ${customerPhrase}?`
        : `Do the power circuits and existing UPS units at the site have verified capacity and headroom for the planned server load?`,
    );
    questions.push(
      `What operating system, virtualization, backup, or support licenses are already owned vs. needed with this deployment?`,
    );
    questions.push(
      `What network uplink speed, port count, and PoE requirements must connect to this server/storage solution ${customerPhrase}?`,
    );
    return questions.slice(0, 4);
  }

  if (network.length > 0) {
    questions.push(
      `How many floors, users, or wireless access points must the networking equipment ${customerPhrase} cover?`,
    );
    questions.push(
      `Which connected devices require PoE/PoE+ power, and what total power budget and uplink speeds are needed?`,
    );
    questions.push(
      options.requireRackEnclosure || validation.rackSummary.applicable
        ? `Is rack enclosure space already available at each wiring closet, and what mounting depth or cable management is needed?`
        : `How will the networking devices be mounted (wall, ceiling, desktop, or existing cabinet) at each location?`,
    );
    questions.push(
      options.requireBackupPower
        ? `What backup power protection and target runtime are needed for the core switch and network gear at each closet?`
        : `What warranty coverage, support SLA, and deployment timeline apply ${customerPhrase}?`,
    );
    return questions.slice(0, 4);
  }

  questions.push(
    `Are the **${totalUnits} selected unit(s)** ${customerPhrase} for a single location or distributed across multiple sites?`,
  );
  questions.push(
    `Which existing systems, interfaces, or accessories must these products connect to ${customerPhrase}?`,
  );
  questions.push(
    options.requireBackupPower
      ? `Which specific devices need backup power runtime vs. surge protection, and for how many minutes per site?`
      : `Are there any power, mounting, or environmental constraints at the installation site(s)?`,
  );
  questions.push(
    `Which missing specifications or datasheet items should be confirmed with the technical reviewer before preparing a quotation?`,
  );
  return questions.slice(0, 4);
}

export function formatAdvisorySolutionMarkdown(
  draft: SolutionDraft,
  catalog: FilteredProduct[],
  validation: SolutionValidationResult,
  includeReferencePricing: boolean,
): string {
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const lines: string[] = [
    '# Advisory Solution Summary',
    '> **ADVISORY ONLY**: Local working solution draft. This is **NOT** an official Odoo 18 quotation, sales order, or price commitment.',
    '',
    `- **Solution Title:** ${draft.title || 'Untitled Solution Draft'}`,
    `- **Customer / Context:** ${draft.customerName || 'Unspecified'} — ${draft.customerContext || 'No context notes'}`,
    `- **Compatibility Result:** ${validation.overallStatus}`,
    `- **Data Provenance:** ${validation.provenanceNotice}`,
    `- **Evaluated At:** ${validation.evaluatedAt}`,
    '',
    '## Solution Bill of Materials (Grouped)',
  ];

  const grouped = new Map<string, SolutionItemInput[]>();
  for (const item of draft.items) {
    const group = item.groupName || 'Core Infrastructure';
    const arr = grouped.get(group) ?? [];
    arr.push(item);
    grouped.set(group, arr);
  }

  for (const [group, items] of grouped.entries()) {
    lines.push(`### ${group}`);
    for (const entry of items) {
      const p = byId.get(entry.productId);
      if (!p) continue;
      const priceNote =
        includeReferencePricing && p.sellingPrice > 0
          ? ` — Ref List: $${(p.sellingPrice * entry.quantity).toLocaleString()}`
          : '';
      lines.push(`- ${entry.quantity}x **${p.name}** (\`${p.sku}\`)${priceNote}${entry.notes ? ` — _${entry.notes}_` : ''}`);
    }
    lines.push('');
  }

  lines.push('## Deterministic Compatibility Findings');
  for (const chk of validation.checks) {
    lines.push(`- **[${chk.status}] ${chk.dimension} — ${chk.title}:** ${chk.detail}`);
  }

  if (validation.missingComponents.length > 0) {
    lines.push('', '## Missing or Dependent Components');
    for (const miss of validation.missingComponents) {
      lines.push(`- **${miss.sku ?? miss.name}** (${miss.severity}): ${miss.reason}`);
    }
  }

  if (draft.requirementsNotes.trim()) {
    lines.push('', '## Customer Requirements & Notes', draft.requirementsNotes.trim());
  }

  return lines.join('\n');
}

export interface SupportingKnowledgeReference {
  doc: KnowledgeDoc;
  matchReason: string;
  matchScope: 'verified-product' | 'category-reference' | 'supplier-reference' | 'general-reference';
  needsReviewNotice?: string;
}

export function findSupportingKnowledgeDocs(
  targetProducts: FilteredProduct[],
  knowledgeDocs: KnowledgeDoc[],
): SupportingKnowledgeReference[] {
  if (targetProducts.length === 0 || knowledgeDocs.length === 0) return [];
  const results: SupportingKnowledgeReference[] = [];
  const seen = new Set<string>();

  for (const doc of knowledgeDocs) {
    if (doc.status === 'failed' || doc.isArchived || seen.has(doc.id)) continue;
    const docSku = (doc.productSku || '').trim().toLowerCase();
    const docModel = (doc.model || '').trim().toLowerCase();
    const docMfg = (doc.manufacturer || '').trim().toLowerCase();
    const docHay = `${doc.title} ${doc.contentText}`.toLowerCase();
    const applicableCatsLower = (doc.applicableCategories ?? []).map((c) => c.trim().toLowerCase());
    const verifiedAssocIds = new Set(
      (doc.productAssociations ?? [])
        .filter((a) => a.verificationStatus === 'verified')
        .map((a) => a.productId),
    );
    const rejectedAssocIds = new Set(
      (doc.productAssociations ?? [])
        .filter((a) => a.verificationStatus === 'rejected')
        .map((a) => a.productId),
    );

    for (const p of targetProducts) {
      if (rejectedAssocIds.has(p.id)) continue;
      const pSku = p.sku.toLowerCase();
      const pModel = p.model.toLowerCase();
      const pBrand = p.brand.toLowerCase();
      const pCat = p.category.toLowerCase();
      const linkedIds = (doc.linkedProductIds ?? []).map((id) => id.trim());
      const linkedSkus = (doc.linkedSkus ?? []).map((s) => s.trim().toLowerCase());
      let reason: string | null = null;
      let matchScope: SupportingKnowledgeReference['matchScope'] = 'general-reference';
      let reviewNote: string | undefined;

      if (verifiedAssocIds.has(p.id) || linkedIds.includes(p.id)) {
        reason = `Verified link to product ${p.sku} (${p.id})`;
        matchScope = 'verified-product';
      } else if (linkedSkus.includes(pSku) || (docSku && docSku === pSku)) {
        reason = `Matched SKU ${p.sku}`;
        matchScope = 'verified-product';
      } else if (
        doc.documentScope === 'product-category' &&
        applicableCatsLower.includes(pCat)
      ) {
        reason = `Category reference (${p.category})`;
        matchScope = 'category-reference';
        reviewNote = 'Category-level reference — verify applicability to this exact model.';
      } else if (
        docMfg &&
        docMfg === pBrand &&
        !docModel &&
        !docSku &&
        (doc.category === 'Warranty Policy' || doc.documentScope === 'supplier-portfolio')
      ) {
        reason = `Supplier reference (${p.brand})`;
        matchScope = 'supplier-reference';
        reviewNote = 'Supplier/manufacturer-level document — verify model-specific terms.';
      } else if (docModel && (pModel.includes(docModel) || docModel.includes(pModel))) {
        reason = `Mentions model ${p.model} (unverified link)`;
        matchScope = 'general-reference';
        reviewNote = 'Model mentioned in text but product link is not verified yet.';
      } else if (docHay.includes(pSku) || (pModel.length >= 5 && docHay.includes(pModel))) {
        reason = `Mentions ${p.sku} / ${p.model} (unverified link)`;
        matchScope = 'general-reference';
        reviewNote = 'Product mentioned in text — confirm association in Product Documentation.';
      }

      if (reason) {
        seen.add(doc.id);
        const outdatedNote =
          doc.status === 'outdated'
            ? 'Indexed against an earlier embedding/model configuration; reprocess recommended before quoting.'
            : undefined;
        results.push({
          doc,
          matchReason: reason,
          matchScope,
          needsReviewNotice: outdatedNote ?? reviewNote,
        });
        break;
      }
    }
  }

  return results;
}

export interface MultiProductComplianceInput {
  solutionId?: string;
  solutionTitle?: string;
  customerName?: string;
  linkedCustomerId?: string;
  linkedIntakeId?: string;
  linkedOpportunityRef?: string;
  items: SolutionItemInput[];
  catalog: FilteredProduct[];
  requirements: Array<
    Pick<
      ExtractedRequirementItem,
      'id' | 'requirementCode' | 'title' | 'specification' | 'category' | 'mandatory' | 'sourceDocumentId' | 'sourceDocumentTitle' | 'sourcePage'
    >
  >;
  knowledgeDocs: KnowledgeDoc[];
  solutionRequirements?: SolutionRequirements;
  branchId?: string;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'must', 'shall', 'should',
  'have', 'include', 'including', 'minimum', 'least', 'support', 'required', 'require',
  'compatible', 'system', 'solution', 'each', 'all', 'per', 'unit', 'units', 'provide',
]);

function extractKeywords(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9+/".-]+/g, ' ')
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 3 && !STOP_WORDS.has(t)),
    ),
  );
}

function buildProductEvidenceText(
  product: FilteredProduct,
  supportingDocs: SupportingKnowledgeReference[],
): string {
  const parts = [
    product.name,
    product.sku,
    product.brand,
    product.manufacturer ?? '',
    product.model,
    product.category,
    product.specsSummary,
    (product.manufacturerWarrantyMonths ?? product.warrantyMonths) > 0
      ? `${product.manufacturerWarrantyMonths ?? product.warrantyMonths} month manufacturer warranty`
      : '',
    (product.companyWarrantyMonths ?? 0) > 0
      ? `${product.companyWarrantyMonths} month company warranty`
      : '',
    ...(product.specifications?.interfaces ?? []),
    ...(product.specifications?.connectivity ?? []),
    ...(product.specifications?.supportedStandards ?? []),
    product.specifications?.formFactor ?? '',
    product.specifications?.capacity ?? '',
    product.specifications?.powerRequirementWatts !== undefined
      ? `${product.specifications.powerRequirementWatts}W`
      : '',
    product.specifications?.powerOutputWatts !== undefined
      ? `${product.specifications.powerOutputWatts}W`
      : '',
  ];
  for (const ref of supportingDocs) {
    parts.push(ref.doc.title);
    if (ref.doc.extractedSpecs?.length) {
      parts.push(...ref.doc.extractedSpecs.map((s) => `${s.key} ${s.value}`));
    }
    parts.push(ref.doc.contentText.slice(0, 1800));
  }
  return parts.join(' ').toLowerCase();
}

function findBestDocEvidence(
  keywords: string[],
  supportingDocs: SupportingKnowledgeReference[],
): {
  docId?: string;
  docTitle?: string;
  pageRef?: number;
  excerpt?: string;
  matchScope?: SupportingKnowledgeReference['matchScope'];
} {
  // Prefer verified product-specific references before category/supplier/general references
  const ordered = [...supportingDocs].sort((a, b) => {
    const rank = (s: SupportingKnowledgeReference['matchScope']) =>
      s === 'verified-product' ? 0 : s === 'category-reference' ? 1 : s === 'supplier-reference' ? 2 : 3;
    return rank(a.matchScope) - rank(b.matchScope);
  });
  for (const ref of ordered) {
    if (ref.doc.extractedSpecs?.length) {
      for (const spec of ref.doc.extractedSpecs) {
        const hay = `${spec.key} ${spec.value} ${spec.evidenceSnippet}`.toLowerCase();
        if (keywords.some((kw) => hay.includes(kw))) {
          return {
            docId: ref.doc.id,
            docTitle: ref.doc.title,
            pageRef: spec.pageNumber,
            excerpt: spec.evidenceSnippet,
            matchScope: ref.matchScope,
          };
        }
      }
    }
    const lowerContent = ref.doc.contentText.toLowerCase();
    const matchKw = keywords.find((kw) => lowerContent.includes(kw));
    if (matchKw) {
      const idx = lowerContent.indexOf(matchKw);
      const excerpt = ref.doc.contentText
        .slice(Math.max(0, idx - 30), Math.min(ref.doc.contentText.length, idx + 110))
        .replace(/\s+/g, ' ')
        .trim();
      return {
        docId: ref.doc.id,
        docTitle: ref.doc.title,
        pageRef: 1,
        excerpt,
        matchScope: ref.matchScope,
      };
    }
  }
  return {};
}

function evaluateCrossProductRequirement(
  req: MultiProductComplianceInput['requirements'][number],
  resolvedProducts: Array<{ product: FilteredProduct; quantity: number }>,
  compatValidation: SolutionValidationResult,
  supportingByProductId: Map<string, SupportingKnowledgeReference[]>,
): {
  status: ComplianceStatus;
  explanation: string;
  matchedProductIds: string[];
  matchedSkus: string[];
  gapOrLimitation?: string;
  recommendedAction?: string;
  evidenceDocId?: string;
  evidenceDocTitle?: string;
  evidencePage?: number;
  evidenceExcerpt?: string;
} {
  const lowerSpec = `${req.title} ${req.specification}`.toLowerCase();
  const totalQty = resolvedProducts.reduce((sum, p) => sum + p.quantity, 0);
  const allNames = resolvedProducts.map((p) => `${p.product.name} ${p.product.category}`.toLowerCase()).join(' ');
  const allInterfaces = new Set(
    resolvedProducts.flatMap((p) => [
      ...(p.product.specifications?.interfaces ?? []),
      ...(p.product.specifications?.connectivity ?? []),
    ]).map((i) => i.toLowerCase()),
  );

  // Warranty coverage check
  if (req.category === 'warranty' || /\bwarranty\b/.test(lowerSpec)) {
    const monthsMatch = lowerSpec.match(/(\d+)\s*(?:year|yr|month|mo)/);
    let requiredMonths = 0;
    if (monthsMatch) {
      const num = Number(monthsMatch[1]);
      requiredMonths = /year|yr/.test(monthsMatch[0]) ? num * 12 : num;
    }
    const effectiveMonths = (p: FilteredProduct) =>
      Math.max(p.manufacturerWarrantyMonths ?? p.warrantyMonths ?? 0, p.companyWarrantyMonths ?? 0);
    const productsWithWarranty = resolvedProducts.filter((p) => effectiveMonths(p.product) > 0);
    if (productsWithWarranty.length === 0) {
      return {
        status: 'Requires clarification',
        explanation: 'No warranty duration is recorded on the selected products or linked documents.',
        matchedProductIds: [],
        matchedSkus: [],
        gapOrLimitation: 'Missing verified warranty duration evidence.',
        recommendedAction: 'Attach manufacturer warranty policy document or confirm warranty term in Odoo.',
      };
    }
    const minWarranty = Math.min(...productsWithWarranty.map((p) => effectiveMonths(p.product)));
    const maxWarranty = Math.max(...productsWithWarranty.map((p) => effectiveMonths(p.product)));
    const missingSome = productsWithWarranty.length < resolvedProducts.length;
    if (requiredMonths > 0 && minWarranty < requiredMonths) {
      return {
        status: 'Partially compliant',
        explanation: `Selected products include ${minWarranty}–${maxWarranty} month warranty, below the requested ${requiredMonths} months.`,
        matchedProductIds: productsWithWarranty.map((p) => p.product.id),
        matchedSkus: productsWithWarranty.map((p) => p.product.sku),
        gapOrLimitation: `Minimum warranty (${minWarranty} mo) is shorter than requested ${requiredMonths} mo.`,
        recommendedAction: 'Add an optional company warranty or extended manufacturer warranty.',
      };
    }
    if (missingSome) {
      return {
        status: 'Partially compliant',
        explanation: 'Warranty terms are verified on some products, but missing on others in the bundle.',
        matchedProductIds: productsWithWarranty.map((p) => p.product.id),
        matchedSkus: productsWithWarranty.map((p) => p.product.sku),
        gapOrLimitation: 'Not all bundle items carry recorded warranty coverage.',
        recommendedAction: 'Verify warranty duration for the remaining items before quoting.',
      };
    }
    const firstWithDocs = productsWithWarranty.find((p) => (supportingByProductId.get(p.product.id) ?? []).length > 0);
    const ev = firstWithDocs
      ? findBestDocEvidence(['warranty', 'support'], supportingByProductId.get(firstWithDocs.product.id) ?? [])
      : {};
    return {
      status: 'Compliant',
      explanation: `All ${productsWithWarranty.length} selected product(s) carry recorded warranty coverage (min ${minWarranty} months).`,
      matchedProductIds: productsWithWarranty.map((p) => p.product.id),
      matchedSkus: productsWithWarranty.map((p) => p.product.sku),
      evidenceDocId: ev.docId,
      evidenceDocTitle: ev.docTitle,
      evidencePage: ev.pageRef,
      evidenceExcerpt: ev.excerpt,
    };
  }

  // Dual display + dock check
  if (/(?:dual|two|2)\s*(?:monitor|display|screen)/i.test(lowerSpec)) {
    const displays = resolvedProducts.filter((p) => /monitor|display/.test(`${p.product.name} ${p.product.category}`.toLowerCase()));
    const displayCount = displays.reduce((s, d) => s + d.quantity, 0);
    const hasDock = /dock/.test(allNames);
    if (displayCount >= 2 && hasDock) {
      const dockInterfaceOk =
        Array.from(allInterfaces).some((i) => /hdmi|displayport|usb-?c|thunderbolt/.test(i));
      if (!dockInterfaceOk) {
        return {
          status: 'Requires clarification',
          explanation: 'Bundle includes 2+ displays and a dock, but verified video output port specs (HDMI/DisplayPort/USB-C) are missing.',
          matchedProductIds: displays.map((d) => d.product.id),
          matchedSkus: displays.map((d) => d.product.sku),
          gapOrLimitation: 'Missing dock/display interface evidence to prove dual-display compatibility.',
          recommendedAction: 'Upload manufacturer datasheet verifying dual video output ports and resolution.',
        };
      }
      return {
        status: 'Compliant',
        explanation: `${displayCount} display(s) and docking hardware with video interface metadata are included.`,
        matchedProductIds: displays.map((d) => d.product.id),
        matchedSkus: displays.map((d) => d.product.sku),
      };
    }
    return {
      status: displayCount > 0 ? 'Partially compliant' : 'Non-compliant',
      explanation: `Found ${displayCount} display(s) and ${hasDock ? '1 dock' : 'no dock'} in the current solution.`,
      matchedProductIds: displays.map((d) => d.product.id),
      matchedSkus: displays.map((d) => d.product.sku),
      gapOrLimitation: displayCount < 2 ? 'Dual display quantity not met.' : 'Docking station missing for single-cable dual display.',
      recommendedAction: 'Add required displays and compatible USB-C/Thunderbolt dock to the solution.',
    };
  }

  // Power / UPS cross-product check
  if (req.category === 'power' || /\b(?:ups|backup power|watt|charging|power protection)\b/.test(lowerSpec)) {
    const upsCheck = compatValidation.checks.find((c) => c.dimension === 'Power & UPS Capacity');
    if (upsCheck) {
      if (upsCheck.status === 'Compatible') {
        return {
          status: 'Compliant',
          explanation: upsCheck.detail,
          matchedProductIds: resolvedProducts.filter((p) => upsCheck.affectedSkus.includes(p.product.sku)).map((p) => p.product.id),
          matchedSkus: upsCheck.affectedSkus,
        };
      }
      if (upsCheck.status === 'Incompatible') {
        return {
          status: 'Non-compliant',
          explanation: upsCheck.detail,
          matchedProductIds: [],
          matchedSkus: upsCheck.affectedSkus,
          gapOrLimitation: upsCheck.title,
          recommendedAction: 'Upgrade UPS wattage capacity or reduce total hardware power draw.',
        };
      }
      return {
        status: 'Requires clarification',
        explanation: upsCheck.detail,
        matchedProductIds: [],
        matchedSkus: upsCheck.affectedSkus,
        gapOrLimitation: upsCheck.title,
        recommendedAction: 'Confirm power wattage specs on all devices and add UPS if backup power is mandatory.',
      };
    }
  }

  // Quantity check
  if (req.category === 'quantity') {
    const qtyMatch = lowerSpec.match(/\b(\d+)\s*(?:units?|pcs|pieces|sets?|laptops?|monitors?|printers?)\b/);
    if (qtyMatch) {
      const targetQty = Number(qtyMatch[1]);
      if (totalQty >= targetQty) {
        return {
          status: 'Compliant',
          explanation: `Total solution quantity (${totalQty}) meets requested count (${targetQty}).`,
          matchedProductIds: resolvedProducts.map((p) => p.product.id),
          matchedSkus: resolvedProducts.map((p) => p.product.sku),
        };
      }
      return {
        status: totalQty > 0 ? 'Partially compliant' : 'Non-compliant',
        explanation: `Current solution quantity (${totalQty}) is below requested count (${targetQty}).`,
        matchedProductIds: resolvedProducts.map((p) => p.product.id),
        matchedSkus: resolvedProducts.map((p) => p.product.sku),
        gapOrLimitation: `Short by ${targetQty - totalQty} unit(s).`,
        recommendedAction: 'Adjust line item quantities to meet customer requirement.',
      };
    }
  }

  // OS / Driver check — never mark compliant without explicit evidence
  if (req.category === 'software' && /\b(windows|linux|macos|driver|os)\b/.test(lowerSpec)) {
    const keywords = extractKeywords(req.specification).filter((k) =>
      /windows|linux|macos|driver|11|10|ubuntu/.test(k),
    );
    const matching = resolvedProducts.filter((p) => {
      const text = buildProductEvidenceText(p.product, supportingByProductId.get(p.product.id) ?? []);
      return keywords.some((kw) => text.includes(kw));
    });
    if (matching.length === 0) {
      return {
        status: 'Requires clarification',
        explanation: 'No verified OS or driver compatibility evidence was found in catalog specs or linked datasheets.',
        matchedProductIds: [],
        matchedSkus: [],
        gapOrLimitation: 'Unsupported/missing OS & driver evidence — cannot claim Compliant.',
        recommendedAction: 'Attach manufacturer datasheet or driver support matrix confirming OS compatibility.',
      };
    }
    const ev = findBestDocEvidence(keywords, supportingByProductId.get(matching[0].product.id) ?? []);
    if (!ev.docId) {
      return {
        status: 'Requires clarification',
        explanation: 'OS term matched summary text only; no linked datasheet/page citation verifies full driver compatibility.',
        matchedProductIds: matching.map((m) => m.product.id),
        matchedSkus: matching.map((m) => m.product.sku),
        gapOrLimitation: 'Missing document evidence citation for OS/driver compatibility.',
        recommendedAction: 'Link manufacturer datasheet or confirm driver support manually.',
      };
    }
    return {
      status: 'Compliant',
      explanation: `Verified OS/driver reference found in ${ev.docTitle} (p.${ev.pageRef ?? 1}).`,
      matchedProductIds: matching.map((m) => m.product.id),
      matchedSkus: matching.map((m) => m.product.sku),
      evidenceDocId: ev.docId,
      evidenceDocTitle: ev.docTitle,
      evidencePage: ev.pageRef,
      evidenceExcerpt: ev.excerpt,
    };
  }

  // General keyword + document evidence check across all selected products (many-to-many)
  const keywords = extractKeywords(`${req.title} ${req.specification}`);
  const individualMatches: IndividualProductComplianceEntry[] = [];
  let bestDocEv: { docId?: string; docTitle?: string; pageRef?: number; excerpt?: string } = {};

  for (const entry of resolvedProducts) {
    const refs = supportingByProductId.get(entry.product.id) ?? [];
    const hay = buildProductEvidenceText(entry.product, refs);
    const hits = keywords.filter((kw) => hay.includes(kw));
    if (hits.length === 0) continue;
    const ratio = hits.length / Math.max(1, keywords.length);
    const ev = findBestDocEvidence(hits, refs);
    if (!bestDocEv.docId && ev.docId) bestDocEv = ev;

    // Strict rule: never falsely mark Compliant without strong match AND doc/structured evidence
    const hasStructuredOrDocEvidence = Boolean(ev.docId) || Boolean(entry.product.specifications);
    const pStatus: ComplianceStatus =
      ratio >= 0.65 && hasStructuredOrDocEvidence
        ? 'Compliant'
        : ratio >= 0.35
          ? 'Partially compliant'
          : 'Requires clarification';

    individualMatches.push({
      productId: entry.product.id,
      sku: entry.product.sku,
      productName: entry.product.name,
      status: pStatus,
      explanation:
        pStatus === 'Compliant'
          ? `Matched ${hits.length}/${keywords.length} requirement terms with verified evidence.`
          : `Matched ${hits.length}/${keywords.length} terms (${hits.slice(0, 4).join(', ')}).`,
      evidenceDocId: ev.docId,
      evidenceDocTitle: ev.docTitle,
      evidencePage: ev.pageRef,
      evidenceExcerpt: ev.excerpt,
    });
  }

  if (individualMatches.length === 0) {
    return {
      status: 'Requires clarification',
      explanation: 'No selected product or linked datasheet provides verified evidence for this requirement.',
      matchedProductIds: [],
      matchedSkus: [],
      gapOrLimitation: 'Missing technical evidence — never assumed Compliant.',
      recommendedAction: 'Add a matching product/accessory, link manufacturer datasheet, or confirm manually with vendor.',
    };
  }

  const anyCompliant = individualMatches.some((m) => m.status === 'Compliant');
  const combinedStatus: ComplianceStatus = anyCompliant
    ? 'Compliant'
    : individualMatches.some((m) => m.status === 'Partially compliant')
      ? 'Partially compliant'
      : 'Requires clarification';

  return {
    status: combinedStatus,
    explanation: anyCompliant
      ? `Satisfied across ${individualMatches.map((m) => m.sku).join(', ')} with supporting specification/document evidence.`
      : `Partial evidence found on ${individualMatches.map((m) => m.sku).join(', ')}; full compliance requires verification.`,
    matchedProductIds: individualMatches.map((m) => m.productId),
    matchedSkus: individualMatches.map((m) => m.sku),
    gapOrLimitation:
      combinedStatus === 'Compliant'
        ? undefined
        : 'Partial keyword/spec coverage or missing datasheet page citation.',
    recommendedAction:
      combinedStatus === 'Compliant'
        ? 'Confirm requirement sign-off during human technical review.'
        : 'Attach manufacturer datasheet or verify missing specification manually.',
    evidenceDocId: bestDocEv.docId,
    evidenceDocTitle: bestDocEv.docTitle,
    evidencePage: bestDocEv.pageRef,
    evidenceExcerpt: bestDocEv.excerpt,
  };
}

/**
 * Evaluates all 3 levels of compliance for a multi-product solution:
 *   A. Individual product compliance
 *   B. Cross-product compatibility (delegates to validateSolutionCompatibility)
 *   C. Complete solution-level compliance matrix (many-to-many product <-> requirement)
 * Never fabricates specs or marks missing evidence as `Compliant`.
 * Always initializes `reviewStatus: 'pending-review'` for human technical verification.
 */
export function evaluateMultiProductCompliance(
  input: MultiProductComplianceInput,
): SolutionComplianceAssessment {
  const evaluatedAt = new Date().toISOString();
  const byId = new Map(input.catalog.map((p) => [p.id, p]));
  const resolvedProducts = input.items
    .filter((i) => i.quantity > 0)
    .map((i) => {
      const product = byId.get(i.productId);
      return product ? { product, quantity: i.quantity } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const compatibilityValidation = validateSolutionCompatibility(
    input.items,
    input.catalog,
    { ...(input.solutionRequirements ?? {}), targetBranchId: input.branchId },
  );

  const supportingByProductId = new Map<string, SupportingKnowledgeReference[]>();
  for (const entry of resolvedProducts) {
    supportingByProductId.set(
      entry.product.id,
      findSupportingKnowledgeDocs([entry.product], input.knowledgeDocs),
    );
  }

  const matrixRows: ComplianceMatrixRow[] = [];

  for (const req of input.requirements) {
    const individualEvaluations: IndividualProductComplianceEntry[] = [];
    const reqKeywords = extractKeywords(`${req.title} ${req.specification}`);

    for (const entry of resolvedProducts) {
      const refs = supportingByProductId.get(entry.product.id) ?? [];
      const hay = buildProductEvidenceText(entry.product, refs);
      const hits = reqKeywords.filter((kw) => hay.includes(kw));
      const ev = findBestDocEvidence(hits.length > 0 ? hits : reqKeywords, refs);
      if (hits.length === 0) continue;
      const ratio = hits.length / Math.max(1, reqKeywords.length);
      const hasVerifiedEvidence =
        (Boolean(ev.docId) && ev.matchScope === 'verified-product') ||
        Boolean(entry.product.specifications);
      const scopeHint =
        ev.docId && ev.matchScope && ev.matchScope !== 'verified-product'
          ? ` (Cited doc is a ${ev.matchScope.replace(/-/g, ' ')} — verify product-specific datasheet.)`
          : '';
      individualEvaluations.push({
        productId: entry.product.id,
        sku: entry.product.sku,
        productName: entry.product.name,
        status:
          ratio >= 0.65 && hasVerifiedEvidence
            ? 'Compliant'
            : ratio >= 0.35
              ? 'Partially compliant'
              : 'Requires clarification',
        explanation: `Matched ${hits.length}/${reqKeywords.length} requirement terms (${hits.slice(0, 4).join(', ')}).${scopeHint}`,
        evidenceDocId: ev.docId,
        evidenceDocTitle: ev.docTitle,
        evidencePage: ev.pageRef,
        evidenceExcerpt: ev.excerpt,
      });
    }

    const cross = evaluateCrossProductRequirement(
      req,
      resolvedProducts,
      compatibilityValidation,
      supportingByProductId,
    );

    matrixRows.push({
      id: `row_${req.id}`,
      requirementId: req.id,
      requirementCode: req.requirementCode,
      requirementTitle: req.title,
      requirementText: req.specification,
      sourceDocumentId: req.sourceDocumentId,
      sourceDocumentTitle: req.sourceDocumentTitle,
      sourcePage: req.sourcePage,
      mandatory: req.mandatory,
      overallStatus: cross.status,
      level: cross.matchedProductIds.length > 1 || req.category === 'power' || req.category === 'display' || req.category === 'warranty'
        ? 'cross-product'
        : individualEvaluations.length > 0
          ? 'individual'
          : 'solution-level',
      matchedProductIds: cross.matchedProductIds,
      matchedSkus: cross.matchedSkus,
      individualEvaluations,
      explanation: cross.explanation,
      evidenceDocId: cross.evidenceDocId,
      evidenceDocTitle: cross.evidenceDocTitle,
      evidencePage: cross.evidencePage,
      evidenceExcerpt: cross.evidenceExcerpt,
      gapOrLimitation: cross.gapOrLimitation,
      recommendedAction: cross.recommendedAction,
    });
  }

  // Always include deterministic cross-product compatibility checks in the matrix as Level B rows
  for (const chk of compatibilityValidation.checks) {
    if (chk.dimension === 'Catalog Completeness' && chk.status === 'Compatible') continue;
    const mappedStatus: ComplianceStatus =
      chk.status === 'Compatible'
        ? 'Compliant'
        : chk.status === 'Incompatible'
          ? 'Non-compliant'
          : 'Requires clarification';
    matrixRows.push({
      id: `compat_${chk.id}`,
      requirementId: chk.id,
      requirementCode: 'COMPAT',
      requirementTitle: `${chk.dimension}: ${chk.title}`,
      requirementText: chk.detail,
      mandatory: chk.status === 'Incompatible',
      overallStatus: mappedStatus,
      level: 'cross-product',
      matchedProductIds: resolvedProducts
        .filter((p) => chk.affectedSkus.includes(p.product.sku))
        .map((p) => p.product.id),
      matchedSkus: chk.affectedSkus,
      individualEvaluations: [],
      explanation: chk.detail,
      gapOrLimitation: mappedStatus === 'Compliant' ? undefined : chk.title,
      recommendedAction:
        mappedStatus === 'Compliant'
          ? 'No action required.'
          : chk.missingDataFields?.length
            ? `Supply missing technical fields (${chk.missingDataFields.join(', ')}) or upload datasheet.`
            : 'Resolve cross-product compatibility finding before final quotation approval.',
    });
  }

  let overallStatus: ComplianceStatus = 'Compliant';
  if (matrixRows.length === 0) {
    overallStatus = 'Requires clarification';
  } else if (matrixRows.some((r) => r.overallStatus === 'Non-compliant' && r.mandatory)) {
    overallStatus = 'Non-compliant';
  } else if (matrixRows.some((r) => r.overallStatus === 'Non-compliant')) {
    overallStatus = 'Partially compliant';
  } else if (matrixRows.some((r) => r.overallStatus === 'Requires clarification')) {
    overallStatus = 'Requires clarification';
  } else if (matrixRows.some((r) => r.overallStatus === 'Partially compliant')) {
    overallStatus = 'Partially compliant';
  }

  const compliantCount = matrixRows.filter((r) => r.overallStatus === 'Compliant').length;
  const nonCompliantCount = matrixRows.filter((r) => r.overallStatus === 'Non-compliant').length;
  const clarificationCount = matrixRows.filter((r) => r.overallStatus === 'Requires clarification').length;
  const partialCount = matrixRows.filter((r) => r.overallStatus === 'Partially compliant').length;

  const summary =
    `Solution compliance: ${overallStatus} — ${compliantCount} Compliant, ${partialCount} Partially compliant, ` +
    `${clarificationCount} Requires clarification, ${nonCompliantCount} Non-compliant. ` +
    `Human technical review is required before final approval.`;

  return {
    id: `cmp_${Date.now().toString(36)}`,
    solutionId: input.solutionId || 'draft_current',
    solutionTitle: input.solutionTitle || 'Untitled Solution',
    customerName: input.customerName,
    linkedCustomerId: input.linkedCustomerId,
    linkedIntakeId: input.linkedIntakeId,
    linkedOpportunityRef: input.linkedOpportunityRef,
    branchId: input.branchId,
    productIds: resolvedProducts.map((p) => p.product.id),
    productSkus: resolvedProducts.map((p) => p.product.sku),
    overallStatus,
    summary,
    matrixRows,
    compatibilitySummary: compatibilityValidation.summary,
    missingComponents: compatibilityValidation.missingComponents.map(
      (m) => `${m.sku ?? m.name} (${m.severity}): ${m.reason}`,
    ),
    recommendedActions: Array.from(
      new Set(
        matrixRows
          .filter((r) => r.overallStatus !== 'Compliant' && r.recommendedAction)
          .map((r) => r.recommendedAction!),
      ),
    ).slice(0, 8),
    reviewStatus: 'pending-review',
    evaluatedAt,
    updatedAt: evaluatedAt,
  };
}

