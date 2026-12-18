import type {
  FilteredProduct,
  InventoryItem,
  KnowledgeDoc,
  ProductCategory,
  ProductLifecycleStatus,
  ProductRecordProvenance,
  ProductType,
} from '../types/enterprise.ts';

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

export interface MissingSolutionComponent {
  sku?: string;
  name: string;
  reason: string;
  requiredBySku: string;
  recommendedCategory: ProductCategory;
  severity: 'Required' | 'Advisory';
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
  items: SolutionItemInput[];
  requirementsNotes: string;
  updatedAt: string;
  advisoryOnly: true;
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
    totalLoadWatts: number;
    upsCapacityWatts: number;
    upsHeadroomWatts: number | null;
    itemsMissingPowerSpec: string[];
  };
  rackSummary: {
    requiredRackUnits: number;
    availableCabinetUnits: number;
    rackmountSkus: string[];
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
      : 'Synthetic Demo Catalog (Not Authoritative AMU Data)',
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
      text: n.provenance.isSynthetic ? 'Synthetic Demo' : 'Odoo 18 Authoritative',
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
    buildRow('Warranty', (n) => ({
      text: n.product.warrantyMonths > 0 ? `${n.product.warrantyMonths} months` : 'Unavailable',
      available: n.product.warrantyMonths > 0,
    })),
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
    ? 'Deterministic validation evaluated against Synthetic Demo product metadata (not authoritative AMU live Odoo specifications).'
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
        totalLoadWatts: 0,
        upsCapacityWatts: 0,
        upsHeadroomWatts: null,
        itemsMissingPowerSpec: [],
      },
      rackSummary: {
        requiredRackUnits: 0,
        availableCabinetUnits: 0,
        rackmountSkus: [],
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

  // 3. Consumables & explicit compatibility cross-check
  const hardwareSkus = resolvedItems
    .filter((i) => i.norm.productType === 'Hardware' || i.norm.productType === 'Infrastructure')
    .map((i) => i.product.sku);

  for (const item of resolvedItems) {
    if (item.norm.productType === 'Consumable') {
      const refs = getAllCompatibleSkuRefs(item.product);
      if (refs.length === 0) {
        checks.push({
          id: `chk_cons_unknown_${item.product.sku}`,
          dimension: 'Required Accessories & Consumables',
          status: 'Incomplete Information',
          title: `Compatible host hardware unconfirmed for ${item.product.sku}`,
          detail: `${item.product.name} lacks compatible host SKU metadata.`,
          affectedSkus: [item.product.sku],
        });
      } else if (hardwareSkus.length > 0 && !refs.some((sku) => selectedSkuSet.has(sku))) {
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
  }

  // 4. Required accessories & software dependencies
  for (const item of resolvedItems) {
    const reqAccessories = item.product.specifications?.requiredAccessories ?? [];
    for (const accSku of reqAccessories) {
      if (!selectedSkuSet.has(accSku)) {
        const accProduct = bySku.get(accSku);
        missingComponents.push({
          sku: accSku,
          name: accProduct ? accProduct.name : accSku,
          reason: `Listed in requiredAccessories for ${item.product.sku}.`,
          requiredBySku: item.product.sku,
          recommendedCategory: accProduct?.category ?? 'Accessories & Peripherals',
          severity: 'Advisory',
        });
      }
    }

    const softDeps = item.product.specifications?.softwareDependencies ?? [];
    for (const depSku of softDeps) {
      if (!selectedSkuSet.has(depSku)) {
        const depProduct = bySku.get(depSku);
        missingComponents.push({
          sku: depSku,
          name: depProduct ? depProduct.name : depSku,
          reason: `Listed in softwareDependencies for ${item.product.sku}.`,
          requiredBySku: item.product.sku,
          recommendedCategory: depProduct?.category ?? 'Software & Licensing',
          severity: 'Required',
        });
      }
    }
  }

  if (missingComponents.length > 0) {
    const hasRequired = missingComponents.some((m) => m.severity === 'Required');
    checks.push({
      id: 'chk_missing_deps',
      dimension: hasRequired ? 'Software & Licensing' : 'Required Accessories & Consumables',
      status: 'Requires Manual Verification',
      title: `${missingComponents.length} dependent component(s) absent from solution`,
      detail: missingComponents
        .map((m) => `${m.sku ?? m.name} required/recommended by ${m.requiredBySku}`)
        .join('; '),
      affectedSkus: Array.from(new Set(missingComponents.map((m) => m.requiredBySku))),
    });
  }

  // 5. Power & UPS capacity checks
  const upsItems = resolvedItems.filter(
    (i) => i.product.category === 'Power Protection & UPS',
  );
  const nonUpsConsumers = resolvedItems.filter(
    (i) => i.product.category !== 'Power Protection & UPS',
  );

  let totalLoadWatts = 0;
  const itemsMissingPowerSpec: string[] = [];
  for (const item of nonUpsConsumers) {
    const watts = item.product.specifications?.powerRequirementWatts;
    if (watts !== undefined) {
      totalLoadWatts += watts * item.quantity;
    } else if (
      item.norm.productType === 'Hardware' ||
      item.norm.productType === 'Infrastructure'
    ) {
      if (item.product.category !== 'Infrastructure Components') {
        itemsMissingPowerSpec.push(item.product.sku);
      }
    }
  }

  let upsCapacityWatts = 0;
  for (const ups of upsItems) {
    upsCapacityWatts += (ups.product.specifications?.powerOutputWatts ?? 0) * ups.quantity;
  }

  const rackServersOrSwitches = nonUpsConsumers.filter((i) =>
    (i.product.specifications?.formFactor ?? '').toLowerCase().includes('rackmount'),
  );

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
      checks.push({
        id: 'chk_ups_spec_missing',
        dimension: 'Power & UPS Capacity',
        status: 'Incomplete Information',
        title: 'UPS output wattage specification missing',
        detail: 'Selected UPS lacks powerOutputWatts metadata.',
        affectedSkus: upsItems.map((u) => u.product.sku),
        missingDataFields: ['powerOutputWatts'],
      });
    } else if (totalLoadWatts > upsCapacityWatts) {
      const deficit = totalLoadWatts - upsCapacityWatts;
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
      checks.push({
        id: 'chk_ups_partial_load',
        dimension: 'Power & UPS Capacity',
        status: 'Incomplete Information',
        title: 'UPS capacity check incomplete due to missing device wattage',
        detail: `Rated UPS capacity (${upsCapacityWatts}W) covers known load (${totalLoadWatts}W), but wattage is unavailable for: ${itemsMissingPowerSpec.join(', ')}.`,
        affectedSkus: itemsMissingPowerSpec,
        missingDataFields: ['powerRequirementWatts'],
      });
    } else {
      checks.push({
        id: 'chk_ups_ok',
        dimension: 'Power & UPS Capacity',
        status: 'Compatible',
        title: 'UPS output covers total rated load',
        detail: `UPS continuous output (${upsCapacityWatts}W) covers total rated load (${totalLoadWatts}W) with ${upsCapacityWatts - totalLoadWatts}W headroom.`,
        affectedSkus: upsItems.map((u) => u.product.sku),
      });
    }
  } else if (
    requirements.requireBackupPower ||
    resolvedItems.some((i) => i.product.category === 'Servers & Storage')
  ) {
    const recUps = catalog.find((p) => p.sku === 'PWR-UPS-2200R');
    missingComponents.push({
      sku: recUps?.sku,
      name: recUps?.name ?? 'Online Rack UPS (>= rated load)',
      reason: 'Server/storage infrastructure or customer power-protection requirement lacks a UPS unit.',
      requiredBySku: resolvedItems.find((i) => i.product.category === 'Servers & Storage')?.product.sku ?? 'Solution',
      recommendedCategory: 'Power Protection & UPS',
      severity: 'Advisory',
    });
    checks.push({
      id: 'chk_ups_absent',
      dimension: 'Power & UPS Capacity',
      status: 'Requires Manual Verification',
      title: 'No UPS / power protection included for critical hardware',
      detail: `Estimated electrical draw is ${totalLoadWatts}W across selected items, with no UPS included in the draft.`,
      affectedSkus: resolvedItems.map((i) => i.product.sku),
    });
  }

  // 6. Rack space & cabinet check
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
  const requiredRackUnits = rackEquipment.reduce(
    (sum, item) => sum + (item.product.specifications?.rackUnits ?? 0) * item.quantity,
    0,
  );
  const availableCabinetUnits = cabinetItems.reduce(
    (sum, cab) => sum + (cab.product.specifications?.rackUnits ?? 0) * cab.quantity,
    0,
  );

  if (rackEquipment.length > 0 && cabinetItems.length > 0) {
    if (requiredRackUnits > availableCabinetUnits) {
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
    checks.push({
      id: 'chk_rack_missing',
      dimension: 'Form Factor & Rack Space',
      status: 'Requires Manual Verification',
      title: `Rack cabinet omitted for ${requiredRackUnits}U of rackmount equipment`,
      detail: 'Verify whether customer already has an EIA-310-E 19-inch rack enclosure.',
      affectedSkus: rackEquipment.map((i) => i.product.sku),
    });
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

  return {
    overallStatus,
    summary: summaryByStatus[overallStatus],
    checks,
    missingComponents,
    suggestedAlternatives,
    powerSummary: {
      totalLoadWatts,
      upsCapacityWatts,
      upsHeadroomWatts: upsItems.length > 0 ? upsCapacityWatts - totalLoadWatts : null,
      itemsMissingPowerSpec,
    },
    rackSummary: {
      requiredRackUnits,
      availableCabinetUnits,
      rackmountSkus: rackEquipment.map((i) => i.product.sku),
    },
    provenanceNotice,
    evaluatedAt,
  };
}

export function formatAdvisorySolutionMarkdown(
  draft: SolutionDraft,
  catalog: FilteredProduct[],
  validation: SolutionValidationResult,
  includeReferencePricing: boolean,
): string {
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const lines: string[] = [
    '# AMU Advisory Solution Summary',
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
    if (doc.status === 'failed' || seen.has(doc.id)) continue;
    const docSku = (doc.productSku || '').trim().toLowerCase();
    const docModel = (doc.model || '').trim().toLowerCase();
    const docMfg = (doc.manufacturer || '').trim().toLowerCase();
    const docHay = `${doc.title} ${doc.contentText}`.toLowerCase();

    for (const p of targetProducts) {
      const pSku = p.sku.toLowerCase();
      const pModel = p.model.toLowerCase();
      const pBrand = p.brand.toLowerCase();
      let reason: string | null = null;

      if (docSku && docSku === pSku) {
        reason = `Matched SKU ${p.sku}`;
      } else if (docModel && (pModel.includes(docModel) || docModel.includes(pModel))) {
        reason = `Matched model ${p.model}`;
      } else if (docHay.includes(pSku) || (pModel.length >= 5 && docHay.includes(pModel))) {
        reason = `References ${p.sku} / ${p.model}`;
      } else if (docMfg && docMfg === pBrand && doc.category === 'Warranty Policy') {
        reason = `Manufacturer warranty policy (${p.brand})`;
      }

      if (reason) {
        seen.add(doc.id);
        results.push({
          doc,
          matchReason: reason,
          needsReviewNotice:
            doc.status === 'outdated'
              ? 'Indexed against an earlier embedding/model configuration; reprocess recommended before quoting.'
              : undefined,
        });
        break;
      }
    }
  }

  return results;
}
