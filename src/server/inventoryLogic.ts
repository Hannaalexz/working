import type {
  Branch,
  DiscoveredOpportunityRecord,
  InventoryImportMode,
  InventoryItem,
  InventorySerialUnit,
  Product,
} from '../types/enterprise.ts';
import { normalizeDepartmentId } from '../lib/departments.ts';

export interface StockImportRawRow {
  sku?: unknown;
  productName?: unknown;
  branch?: unknown;
  warehouseLocation?: unknown;
  quantity?: unknown;
  countedQuantity?: unknown;
  serialNumber?: unknown;
  serialNumbers?: unknown;
  stockReference?: unknown;
  transactionDate?: unknown;
  manufacturerWarrantyStart?: unknown;
  manufacturerWarrantyMonths?: unknown;
  notes?: unknown;
}

export interface PlannedStockImportRow {
  rowNum: number;
  sku: string;
  productId?: string;
  productName: string;
  isSerialized: boolean;
  branchId?: string;
  branchLabel: string;
  warehouseLocation: string;
  qtyBefore: number;
  inputQty: number;
  qtyDelta: number;
  qtyAfter: number;
  serialNumbers: string[];
  stockReference: string;
  transactionDate: string;
  manufacturerWarrantyStart?: string;
  manufacturerWarrantyMonths?: number;
  notes: string;
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export interface StockImportPlanResult {
  mode: InventoryImportMode;
  rows: PlannedStockImportRow[];
  validRows: PlannedStockImportRow[];
  invalidRows: PlannedStockImportRow[];
  summary: {
    totalRows: number;
    validCount: number;
    invalidCount: number;
    totalUnitsDelta: number;
    serialUnitCount: number;
  };
}

export function parseSerialNumbers(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .flatMap((v) => parseSerialNumbers(v))
      .filter(Boolean);
  }
  if (typeof raw !== 'string') return [];
  return raw
    .split(/[\r\n,;|]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function addMonthsIso(startIso: string, months: number): string | undefined {
  if (!isValidIsoDate(startIso) || !Number.isInteger(months) || months <= 0) return undefined;
  const d = new Date(`${startIso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

function resolveBranch(rawBranch: string, branches: Branch[], fallbackBranchId: string): Branch | undefined {
  const clean = rawBranch.trim();
  if (!clean) {
    const normFallback = normalizeDepartmentId(fallbackBranchId);
    return branches.find((b) => normalizeDepartmentId(b.id) === normFallback);
  }
  const lower = clean.toLowerCase();
  const norm = normalizeDepartmentId(clean);
  return branches.find(
    (b) =>
      b.id.toLowerCase() === lower ||
      normalizeDepartmentId(b.id) === norm ||
      b.name.toLowerCase() === lower ||
      (b.city && b.city.toLowerCase() === lower) ||
      b.name.toLowerCase().includes(lower),
  );
}

export function validateAndPlanStockImportRows(params: {
  mode: InventoryImportMode;
  rawRows: StockImportRawRow[];
  products: Product[];
  branches: Branch[];
  inventory: InventoryItem[];
  existingSerials: InventorySerialUnit[];
  defaultBranchId: string;
  authorizedBranchIds?: string[]; // undefined = all branches allowed
  todayIso?: string;
}): StockImportPlanResult {
  const todayIso = params.todayIso && isValidIsoDate(params.todayIso)
    ? params.todayIso
    : new Date().toISOString().slice(0, 10);
  const productBySku = new Map<string, Product>();
  for (const p of params.products) {
    productBySku.set(p.sku.trim().toUpperCase(), p);
  }
  const invByKey = new Map<string, InventoryItem>();
  for (const inv of params.inventory) {
    invByKey.set(`${inv.sku.trim().toUpperCase()}::${normalizeDepartmentId(inv.branchId)}`, inv);
  }
  const serialByUpper = new Map<string, InventorySerialUnit>();
  for (const unit of params.existingSerials) {
    serialByUpper.set(unit.serialNumber.trim().toUpperCase(), unit);
  }

  const seenSerialsInBatch = new Map<string, number>();
  // Track running balance if the same SKU + branch appears on multiple rows in one CSV
  const runningBalance = new Map<string, number>();
  const rows: PlannedStockImportRow[] = [];

  const str = (v: unknown) =>
    typeof v === 'string' ? v.trim() : v != null ? String(v).trim() : '';

  for (let i = 0; i < params.rawRows.length; i += 1) {
    const rowNum = i + 1;
    const raw = params.rawRows[i] && typeof params.rawRows[i] === 'object' ? params.rawRows[i] : {};
    const errors: string[] = [];
    const warnings: string[] = [];

    const sku = str(raw.sku).toUpperCase().replace(/\s+/g, '-');
    const suppliedName = str(raw.productName);
    const rawBranch = str(raw.branch);
    const warehouseLocation = str(raw.warehouseLocation).slice(0, 120);
    const stockReference = str(raw.stockReference).slice(0, 100);
    const rawDate = str(raw.transactionDate);
    const transactionDate = rawDate || todayIso;
    const notes = str(raw.notes).slice(0, 300);

    const product = sku ? productBySku.get(sku) : undefined;
    if (!sku) {
      errors.push('Missing SKU.');
    } else if (!product) {
      errors.push(`Unknown SKU "${sku}". Add it to Product Catalogue first — stock import never creates duplicate products.`);
    } else if (
      suppliedName &&
      !product.name.toLowerCase().includes(suppliedName.toLowerCase()) &&
      !suppliedName.toLowerCase().includes(product.name.toLowerCase())
    ) {
      warnings.push(`Product name "${suppliedName}" differs from catalogue "${product.name}".`);
    }

    const branch = resolveBranch(rawBranch, params.branches, params.defaultBranchId);
    const normBranch = branch ? normalizeDepartmentId(branch.id) : '';
    if (!branch) {
      errors.push(`Unknown branch "${rawBranch || params.defaultBranchId}".`);
    } else if (
      params.authorizedBranchIds &&
      !params.authorizedBranchIds.some((id) => normalizeDepartmentId(id) === normBranch)
    ) {
      errors.push(`Branch "${branch.name}" is outside your authorized scope.`);
    }

    if (rawDate && !isValidIsoDate(rawDate)) {
      errors.push(`Invalid transaction date "${rawDate}". Use YYYY-MM-DD.`);
    }

    const rawMfrStart = str(raw.manufacturerWarrantyStart);
    let manufacturerWarrantyStart: string | undefined;
    if (rawMfrStart) {
      if (!isValidIsoDate(rawMfrStart)) {
        errors.push(`Invalid manufacturer warranty start date "${rawMfrStart}". Use YYYY-MM-DD.`);
      } else {
        manufacturerWarrantyStart = rawMfrStart;
      }
    }

    const rawMfrMonths = str(raw.manufacturerWarrantyMonths);
    let manufacturerWarrantyMonths = product?.manufacturerWarrantyMonths ?? product?.warrantyMonths;
    if (rawMfrMonths !== '') {
      const m = Number(rawMfrMonths);
      if (!Number.isInteger(m) || m < 0 || m > 600) {
        errors.push('Manufacturer warranty months must be a whole number between 0 and 600.');
      } else {
        manufacturerWarrantyMonths = m;
      }
    }

    const rawQtyVal =
      params.mode === 'stocktake' && raw.countedQuantity !== undefined && str(raw.countedQuantity) !== ''
        ? str(raw.countedQuantity)
        : str(raw.quantity);
    const parsedQty = rawQtyVal === '' ? NaN : Number(rawQtyVal.replace(/[^0-9.-]/g, ''));
    if (!Number.isFinite(parsedQty) || !Number.isInteger(parsedQty)) {
      errors.push(
        params.mode === 'stocktake'
          ? 'Counted Quantity must be a whole number (0 or greater).'
          : 'Quantity must be a whole number.',
      );
    } else if (params.mode === 'receipt' && parsedQty <= 0) {
      errors.push('Stock receipt quantity must be greater than 0.');
    } else if (parsedQty < 0 || parsedQty > 1e8) {
      errors.push('Quantity must be between 0 and 100,000,000.');
    }

    const serialNumbers = [
      ...parseSerialNumbers(raw.serialNumber),
      ...parseSerialNumbers(raw.serialNumbers),
    ];
    const uniqueRowSerials = new Set<string>();
    for (const sn of serialNumbers) {
      if (uniqueRowSerials.has(sn)) {
        errors.push(`Duplicate serial number "${sn}" inside this row.`);
        continue;
      }
      uniqueRowSerials.add(sn);
      const prevRow = seenSerialsInBatch.get(sn);
      if (prevRow !== undefined) {
        errors.push(`Duplicate serial number "${sn}" (already listed on row ${prevRow}).`);
      } else {
        seenSerialsInBatch.set(sn, rowNum);
      }
      const existingUnit = serialByUpper.get(sn);
      if (existingUnit) {
        if (product && existingUnit.productId !== product.id && existingUnit.sku.toUpperCase() !== product.sku.toUpperCase()) {
          errors.push(`Serial "${sn}" is already assigned to another product (${existingUnit.sku}).`);
        } else if (params.mode !== 'stocktake') {
          errors.push(`Serial "${sn}" already exists (${existingUnit.status}) and cannot be silently overwritten.`);
        }
      }
    }

    if (product?.isSerialized && params.mode !== 'stocktake') {
      if (serialNumbers.length === 0) {
        errors.push(`Serialized product "${sku}" requires serial numbers matching quantity.`);
      } else if (Number.isInteger(parsedQty) && serialNumbers.length !== parsedQty) {
        errors.push(
          `Serial count mismatch: quantity is ${parsedQty}, but ${serialNumbers.length} serial number(s) provided.`,
        );
      }
    } else if (!product?.isSerialized && serialNumbers.length > 0 && Number.isInteger(parsedQty) && serialNumbers.length !== parsedQty) {
      errors.push(
        `Serial count mismatch: quantity is ${parsedQty}, but ${serialNumbers.length} serial number(s) provided.`,
      );
    }

    const key = sku && normBranch ? `${sku}::${normBranch}` : '';
    const existingInv = key ? invByKey.get(key) : undefined;
    const qtyBefore = key
      ? runningBalance.has(key)
        ? runningBalance.get(key)!
        : existingInv?.availableQty ?? 0
      : 0;

    let qtyDelta = 0;
    let qtyAfter = qtyBefore;
    if (Number.isInteger(parsedQty) && parsedQty >= 0) {
      if (params.mode === 'opening-balance') {
        qtyAfter = parsedQty;
        qtyDelta = qtyAfter - qtyBefore;
        if (qtyBefore > 0 && existingInv) {
          warnings.push(`Replaces existing balance (${qtyBefore} → ${qtyAfter}).`);
        }
      } else if (params.mode === 'receipt') {
        qtyDelta = parsedQty;
        qtyAfter = qtyBefore + parsedQty;
      } else {
        // stocktake: counted quantity sets physical balance; delta = counted - system balance
        qtyAfter = parsedQty;
        qtyDelta = parsedQty - qtyBefore;
      }
    }

    const valid = errors.length === 0;
    if (valid && key) {
      runningBalance.set(key, qtyAfter);
    }

    rows.push({
      rowNum,
      sku: product?.sku || sku,
      productId: product?.id,
      productName: product?.name || suppliedName || '—',
      isSerialized: Boolean(product?.isSerialized),
      branchId: branch?.id,
      branchLabel: branch ? branch.city || branch.name : rawBranch || '—',
      warehouseLocation,
      qtyBefore,
      inputQty: Number.isInteger(parsedQty) ? parsedQty : 0,
      qtyDelta,
      qtyAfter,
      serialNumbers,
      stockReference,
      transactionDate,
      manufacturerWarrantyStart,
      manufacturerWarrantyMonths,
      notes,
      valid,
      errors,
      warnings,
    });
  }

  const validRows = rows.filter((r) => r.valid);
  const invalidRows = rows.filter((r) => !r.valid);

  return {
    mode: params.mode,
    rows,
    validRows,
    invalidRows,
    summary: {
      totalRows: rows.length,
      validCount: validRows.length,
      invalidCount: invalidRows.length,
      totalUnitsDelta: validRows.reduce((sum, r) => sum + r.qtyDelta, 0),
      serialUnitCount: validRows.reduce((sum, r) => sum + r.serialNumbers.length, 0),
    },
  };
}

export interface DualWarrantyResult {
  manufacturerWarrantyMonths: number;
  manufacturerWarrantyStart?: string;
  manufacturerWarrantyExpiry?: string;
  manufacturerWarrantyStatus: 'Active' | 'Expired' | 'Unknown / Needs Verification' | 'None';
  companyWarrantyMonths: number;
  companyWarrantyStart?: string;
  companyWarrantyExpiry?: string;
  customerWarrantyStatus: 'Pending Invoice' | 'Active' | 'Expired' | 'Not Applicable';
  effectiveExpiry?: string;
}

/**
 * Computes Manufacturer Warranty and Customer Warranty STRICTLY SEPARATELY:
 * - Manufacturer warranty uses ONLY recorded supplier/receipt start date; NEVER restarts on sale/invoice date.
 * - Customer warranty starts ONLY on a confirmed issued invoice date; otherwise status is 'Pending Invoice'.
 */
export function computeDualWarrantyDates(params: {
  invoiceDate?: string | null;
  manufacturerWarrantyStart?: string | null;
  manufacturerWarrantyExpiry?: string | null;
  manufacturerWarrantyMonths?: number | null;
  companyWarrantyMonths?: number | null;
  referenceDate?: string;
}): DualWarrantyResult {
  const ref = params.referenceDate && isValidIsoDate(params.referenceDate)
    ? params.referenceDate
    : new Date().toISOString().slice(0, 10);

  const mfrMonths = Math.max(0, Math.min(600, Number(params.manufacturerWarrantyMonths) || 0));
  const coMonths = Math.max(0, Math.min(600, Number(params.companyWarrantyMonths) || 0));

  const mfrStart = params.manufacturerWarrantyStart && isValidIsoDate(params.manufacturerWarrantyStart)
    ? params.manufacturerWarrantyStart
    : undefined;
  const providedMfrExpiry = params.manufacturerWarrantyExpiry && isValidIsoDate(params.manufacturerWarrantyExpiry)
    ? params.manufacturerWarrantyExpiry
    : undefined;
  const mfrExpiry = providedMfrExpiry || (mfrStart && mfrMonths > 0 ? addMonthsIso(mfrStart, mfrMonths) : undefined);

  let mfrStatus: DualWarrantyResult['manufacturerWarrantyStatus'] = 'None';
  if (mfrMonths > 0 || mfrStart || mfrExpiry) {
    if (!mfrExpiry) {
      mfrStatus = 'Unknown / Needs Verification';
    } else {
      mfrStatus = mfrExpiry < ref ? 'Expired' : 'Active';
    }
  }

  const confirmedInvoiceDate = params.invoiceDate && isValidIsoDate(params.invoiceDate)
    ? params.invoiceDate
    : undefined;

  let companyWarrantyStart: string | undefined;
  let companyWarrantyExpiry: string | undefined;
  let customerWarrantyStatus: DualWarrantyResult['customerWarrantyStatus'];

  if (coMonths <= 0) {
    customerWarrantyStatus = 'Not Applicable';
  } else if (!confirmedInvoiceDate) {
    customerWarrantyStatus = 'Pending Invoice';
  } else {
    companyWarrantyStart = confirmedInvoiceDate;
    companyWarrantyExpiry = addMonthsIso(confirmedInvoiceDate, coMonths);
    customerWarrantyStatus = companyWarrantyExpiry && companyWarrantyExpiry < ref ? 'Expired' : 'Active';
  }

  const effectiveExpiry =
    companyWarrantyExpiry && (!mfrExpiry || companyWarrantyExpiry > mfrExpiry)
      ? companyWarrantyExpiry
      : mfrExpiry;

  return {
    manufacturerWarrantyMonths: mfrMonths,
    ...(mfrStart ? { manufacturerWarrantyStart: mfrStart } : {}),
    ...(mfrExpiry ? { manufacturerWarrantyExpiry: mfrExpiry } : {}),
    manufacturerWarrantyStatus: mfrStatus,
    companyWarrantyMonths: coMonths,
    ...(companyWarrantyStart ? { companyWarrantyStart } : {}),
    ...(companyWarrantyExpiry ? { companyWarrantyExpiry } : {}),
    customerWarrantyStatus,
    ...(effectiveExpiry ? { effectiveExpiry } : {}),
  };
}

/**
 * Deterministic tender/opportunity deduplication using source reference, procuring organization, and URL.
 */
export function buildOpportunityDedupKey(opp: Pick<DiscoveredOpportunityRecord, 'referenceNumber' | 'procuringOrganization' | 'originalLink' | 'sourceUrl' | 'title'>): string {
  const ref = (opp.referenceNumber || '').trim().toLowerCase().replace(/\s+/g, '');
  const org = (opp.procuringOrganization || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const url = (opp.originalLink || opp.sourceUrl || '').trim().toLowerCase().replace(/\/+$/, '');
  if (ref && org) return `ref:${ref}|org:${org}`;
  if (url) return `url:${url}|title:${(opp.title || '').trim().toLowerCase().slice(0, 60)}`;
  return `org:${org}|title:${(opp.title || '').trim().toLowerCase()}`;
}

export function deduplicateOpportunities<T extends Pick<DiscoveredOpportunityRecord, 'referenceNumber' | 'procuringOrganization' | 'originalLink' | 'sourceUrl' | 'title'>>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const key = buildOpportunityDedupKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
