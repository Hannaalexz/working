import { randomUUID, createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Express, RequestHandler } from 'express';
import {
  PRODUCT_CATEGORIES,
  type Asset,
  type AuthContext,
  type InventoryImportBatchRecord,
  type InventoryImportMode,
  type InventoryItem,
  type InventoryMovementRecord,
  type InventorySerialUnit,
  type Product,
} from '../types/enterprise.ts';
import { normalizeDepartmentId } from '../lib/departments.ts';
import { isBranchAuthorized, type AuthRequest } from './authMiddleware.ts';
import { getSharedPostgresPool, isPostgresConfigured } from './db/postgresPool.ts';
import type { DomainDataSource } from './domainDataSource.ts';
import {
  addMonthsIso,
  computeDualWarrantyDates,
  isValidIsoDate,
  parseSerialNumbers,
  validateAndPlanStockImportRows,
  type StockImportRawRow,
} from './inventoryLogic.ts';

export function workspaceDirectory() {
  const workspace = createHash('sha256').update(process.cwd()).digest('hex').slice(0, 16);
  return process.env.AMU_WORKSPACE_DIR || join(homedir(), '.amu', workspace);
}

export function writeRecord(path: string, value: unknown) {
  mkdirSync(workspaceDirectory(), { recursive: true, mode: 0o700 });
  const temp = path + '.' + randomUUID();
  writeFileSync(temp, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
  renameSync(temp, path);
}

type Entry = { product: Product; stock?: InventoryItem };

function catalogPath(source: DomainDataSource) {
  return join(workspaceDirectory(), 'catalog-' + encodeURIComponent(source.sourceId) + '.json');
}
function readCatalog(source: DomainDataSource): Entry[] {
  const file = catalogPath(source);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
}

function warrantiesPath(source: DomainDataSource) {
  return join(workspaceDirectory(), 'warranties-' + encodeURIComponent(source.sourceId) + '.json');
}
function readWarranties(source: DomainDataSource): Asset[] {
  const file = warrantiesPath(source);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
}

function serialsPath(source: DomainDataSource) {
  return join(workspaceDirectory(), 'serial-units-' + encodeURIComponent(source.sourceId) + '.json');
}
export function readSerials(source: DomainDataSource): InventorySerialUnit[] {
  const file = serialsPath(source);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
}

function movementsPath(source: DomainDataSource) {
  return join(workspaceDirectory(), 'inventory-movements-' + encodeURIComponent(source.sourceId) + '.json');
}
export function readMovements(source: DomainDataSource): InventoryMovementRecord[] {
  const file = movementsPath(source);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
}

function batchesPath(source: DomainDataSource) {
  return join(workspaceDirectory(), 'inventory-batches-' + encodeURIComponent(source.sourceId) + '.json');
}
export function readBatches(source: DomainDataSource): InventoryImportBatchRecord[] {
  const file = batchesPath(source);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
}

export interface DemoInvoiceLineRecord {
  id: string;
  productId: string;
  sku: string;
  brand: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  serialNumber: string;
  serialNumbers: string[];
  manufacturerWarrantyMonths: number;
  manufacturerWarrantyStart?: string;
  manufacturerWarrantyExpiry?: string;
  manufacturerWarrantyStatus: 'Active' | 'Expired' | 'Unknown / Needs Verification' | 'None';
  companyWarrantyMonths: number;
  companyWarrantyStart?: string;
  companyWarrantyExpiry?: string;
  customerWarrantyStatus: 'Pending Invoice' | 'Active' | 'Expired' | 'Not Applicable';
  warrantyAssetId: string;
  warrantyAssetIds: string[];
}

export interface DemoInvoiceRecord {
  id: string;
  invoiceNumber: string;
  sourceReference?: string;
  idempotencyKey?: string;
  quotationDraftId?: string;
  isDemo: true;
  status: 'Issued (Demo)';
  customerId: string;
  customerName: string;
  branchId: string;
  invoiceDate: string;
  location: string;
  notes?: string;
  totalAmount: number;
  lines: DemoInvoiceLineRecord[];
  createdByUid: string;
  createdAt: string;
}

function demoInvoicesPath(source: DomainDataSource) {
  return join(workspaceDirectory(), 'demo-invoices-' + encodeURIComponent(source.sourceId) + '.json');
}
export function readDemoInvoices(source: DomainDataSource): DemoInvoiceRecord[] {
  const file = demoInvoicesPath(source);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
}

interface StockOverride {
  sku: string;
  productId: string;
  branchId: string;
  warehouseLocation?: string;
  availableQty: number;
  committedQty: number;
  onOrderQty: number;
  soldQty?: number;
  manufacturerWarrantyStart?: string;
  manufacturerWarrantyExpiry?: string;
  updatedBy: string;
  updatedAt: string;
}
function stockOverridesPath(source: DomainDataSource) {
  return join(workspaceDirectory(), 'stock-overrides-' + encodeURIComponent(source.sourceId) + '.json');
}
function readStockOverrides(source: DomainDataSource): StockOverride[] {
  const file = stockOverridesPath(source);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
}

function isPostgresSource(source: DomainDataSource): boolean {
  return source.sourceId.includes('postgres') && isPostgresConfigured();
}

export function withLocalCatalog(source: DomainDataSource): DomainDataSource {
  const load = async (ctx: AuthContext) => {
    const base = await source.loadDomainDataset(ctx);
    const existing = new Set(base.products.map((p) => p.sku.trim().toUpperCase()));
    const rawEntries = readCatalog(source);
    const entries = rawEntries
      .map(({ product, stock }) => {
        const deptId = normalizeDepartmentId(product.localBranchId || stock?.branchId || ctx.branchId);
        return {
          product: { ...product, localBranchId: deptId },
          stock: stock
            ? {
                ...stock,
                branchId: normalizeDepartmentId(stock.branchId),
                isSerialized: Boolean(product.isSerialized),
              }
            : undefined,
        };
      })
      .filter(({ product }) => {
        if (existing.has(product.sku.trim().toUpperCase())) return false;
        const pBranch = product.localBranchId || '';
        return (
          (!pBranch || isBranchAuthorized(ctx, pBranch)) &&
          (!pBranch || base.branches.some((branch) => normalizeDepartmentId(branch.id) === pBranch))
        );
      });

    const existingAssetIds = new Set(base.assets.map((a) => a.id));
    const localAssets = readWarranties(source)
      .map((asset) => ({ ...asset, branchId: normalizeDepartmentId(asset.branchId) }))
      .filter(
        (asset) =>
          !existingAssetIds.has(asset.id) &&
          isBranchAuthorized(ctx, asset.branchId) &&
          base.branches.some((branch) => normalizeDepartmentId(branch.id) === asset.branchId),
      );

    const overrides = readStockOverrides(source).filter(
      (ov) =>
        isBranchAuthorized(ctx, ov.branchId) &&
        base.branches.some(
          (branch) => normalizeDepartmentId(branch.id) === normalizeDepartmentId(ov.branchId),
        ),
    );
    const overrideByKey = new Map<string, StockOverride>();
    for (const ov of overrides) {
      overrideByKey.set(`${ov.sku.trim().toUpperCase()}::${normalizeDepartmentId(ov.branchId)}`, ov);
    }

    const serialsByKey = new Map<string, InventorySerialUnit[]>();
    for (const unit of readSerials(source)) {
      const k = `${unit.sku.trim().toUpperCase()}::${normalizeDepartmentId(unit.branchId)}`;
      const list = serialsByKey.get(k) ?? [];
      list.push(unit);
      serialsByKey.set(k, list);
    }

    const allProducts = [...entries.map((e) => e.product), ...base.products];
    const productById = new Map(allProducts.map((p) => [p.id, p]));

    const enrichStock = (inv: InventoryItem): InventoryItem => {
      const key = `${inv.sku.trim().toUpperCase()}::${normalizeDepartmentId(inv.branchId)}`;
      const prod = productById.get(inv.productId);
      const ov = overrideByKey.get(key);
      const units = serialsByKey.get(key) ?? [];
      const earliestUnit = units.find((u) => u.manufacturerWarrantyStart);
      if (ov) overrideByKey.delete(key);
      return {
        ...inv,
        ...(ov
          ? {
              availableQty: ov.availableQty,
              committedQty: ov.committedQty,
              onOrderQty: ov.onOrderQty,
              ...(ov.soldQty !== undefined ? { soldQty: ov.soldQty } : {}),
              ...(ov.warehouseLocation ? { warehouseLocation: ov.warehouseLocation } : {}),
              ...(ov.manufacturerWarrantyStart ? { manufacturerWarrantyStart: ov.manufacturerWarrantyStart } : {}),
              ...(ov.manufacturerWarrantyExpiry ? { manufacturerWarrantyExpiry: ov.manufacturerWarrantyExpiry } : {}),
              updatedBy: ov.updatedBy,
            }
          : {}),
        isSerialized: Boolean(prod?.isSerialized || inv.isSerialized || units.length > 0),
        manufacturerWarrantyStart:
          ov?.manufacturerWarrantyStart ||
          inv.manufacturerWarrantyStart ||
          earliestUnit?.manufacturerWarrantyStart,
        manufacturerWarrantyExpiry:
          ov?.manufacturerWarrantyExpiry ||
          inv.manufacturerWarrantyExpiry ||
          earliestUnit?.manufacturerWarrantyExpiry,
      };
    };

    const localStocks: InventoryItem[] = entries.flatMap((e) =>
      e.stock && isBranchAuthorized(ctx, e.stock.branchId) ? [enrichStock(e.stock)] : [],
    );

    const baseInventory = base.inventory.map(enrichStock);
    const addedInventory: InventoryItem[] = Array.from(overrideByKey.values()).map((ov) => ({
      id: `inv_ov_${ov.productId}_${normalizeDepartmentId(ov.branchId)}`,
      productId: ov.productId,
      sku: ov.sku,
      branchId: normalizeDepartmentId(ov.branchId),
      ...(ov.warehouseLocation ? { warehouseLocation: ov.warehouseLocation } : {}),
      availableQty: ov.availableQty,
      committedQty: ov.committedQty,
      onOrderQty: ov.onOrderQty,
      ...(ov.soldQty !== undefined ? { soldQty: ov.soldQty } : {}),
      ...(ov.manufacturerWarrantyStart ? { manufacturerWarrantyStart: ov.manufacturerWarrantyStart } : {}),
      ...(ov.manufacturerWarrantyExpiry ? { manufacturerWarrantyExpiry: ov.manufacturerWarrantyExpiry } : {}),
      isSerialized: Boolean(productById.get(ov.productId)?.isSerialized),
      updatedBy: ov.updatedBy,
    }));

    return {
      ...base,
      products: allProducts,
      inventory: [...localStocks, ...addedInventory, ...baseInventory],
      assets: [...localAssets, ...base.assets],
    };
  };

  return new Proxy(source, {
    get(target, key) {
      if (key === 'loadDomainDataset') return load;
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

function allowedCatalogOrInventory(ctx: AuthContext) {
  return (
    ctx.active &&
    ctx.permissions.manageInventory &&
    (!ctx.allowedAgents || ctx.allowedAgents.includes('inventory'))
  );
}

function allowedProductEdit(ctx: AuthContext) {
  return (
    ctx.active &&
    ctx.permissions.manageInventory &&
    (!ctx.allowedAgents || ctx.allowedAgents.includes('product'))
  );
}

function upsertLocalStockOverride(
  source: DomainDataSource,
  record: StockOverride,
) {
  const normBranch = normalizeDepartmentId(record.branchId);
  const existingOverrides = readStockOverrides(source).filter(
    (ov) =>
      !(
        ov.sku.trim().toUpperCase() === record.sku.trim().toUpperCase() &&
        normalizeDepartmentId(ov.branchId) === normBranch
      ),
  );
  existingOverrides.unshift({ ...record, branchId: record.branchId });
  writeRecord(stockOverridesPath(source), existingOverrides);
}

export function registerCatalog(app: Express, auth: RequestHandler, resolve: () => DomainDataSource) {
  // 1. Add a single Product Catalogue definition (does NOT auto-create stock unless opening qty > 0)
  app.post('/api/catalog/products', auth, async (req: AuthRequest, res) => {
    const ctx = req.authContext;
    if (!ctx || !allowedProductEdit(ctx)) {
      res.status(403).json({ error: 'Product catalogue management access required.' });
      return;
    }
    const body = req.body ?? {};
    const text = (key: string) => (typeof body[key] === 'string' ? body[key].trim() : '');
    const sku = text('sku').toUpperCase();
    const stockCode = text('stockCode').slice(0, 64) || undefined;
    const barcode = text('barcode').slice(0, 64) || undefined;
    const isSerialized = Boolean(body.isSerialized);
    const branchId = normalizeDepartmentId(text('branchId') || ctx.branchId);
    const { category, sellingPrice, costPrice } = body;
    const quantity = body.quantity === undefined || body.quantity === '' ? 0 : Number(body.quantity);
    const rawMfrWarranty =
      body.manufacturerWarrantyMonths !== undefined && body.manufacturerWarrantyMonths !== ''
        ? body.manufacturerWarrantyMonths
        : body.warrantyMonths;
    const manufacturerWarrantyMonths =
      rawMfrWarranty === undefined || rawMfrWarranty === '' ? 0 : Number(rawMfrWarranty);
    const rawCompanyWarranty = body.companyWarrantyMonths;
    const hasCompanyWarranty =
      rawCompanyWarranty !== undefined && rawCompanyWarranty !== null && rawCompanyWarranty !== '';
    const companyWarrantyMonths = hasCompanyWarranty ? Number(rawCompanyWarranty) : 0;
    const money = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1e10;

    if (!isBranchAuthorized(ctx, branchId)) {
      res.status(403).json({ error: 'Choose your authorized department group.' });
      return;
    }
    if (
      !/^[A-Z0-9][A-Z0-9._/-]{0,63}$/.test(sku) ||
      !text('name') ||
      ['name', 'brand', 'model'].some((key) => text(key).length > 120) ||
      text('specsSummary').length > 1000 ||
      !PRODUCT_CATEGORIES.includes(category) ||
      !Number.isSafeInteger(quantity) ||
      quantity < 0 ||
      quantity > 1e8 ||
      !Number.isInteger(manufacturerWarrantyMonths) ||
      manufacturerWarrantyMonths < 0 ||
      manufacturerWarrantyMonths > 600 ||
      !Number.isInteger(companyWarrantyMonths) ||
      companyWarrantyMonths < 0 ||
      companyWarrantyMonths > 600 ||
      !money(sellingPrice) ||
      sellingPrice <= 0 ||
      (costPrice !== undefined && (!ctx.permissions.viewCostsAndMargins || !money(costPrice)))
    ) {
      res.status(400).json({ error: 'Check the SKU, name, category, prices, and warranty terms.' });
      return;
    }

    try {
      const source = resolve();
      const data = await source.loadDomainDataset(ctx);
      if (!data.branches.some((b) => normalizeDepartmentId(b.id) === branchId)) {
        res.status(400).json({ error: 'Unknown department group.' });
        return;
      }
      const entries = readCatalog(source);
      if (
        data.products.some((p) => p.sku.trim().toUpperCase() === sku) ||
        entries.some((e) => e.product.sku.trim().toUpperCase() === sku)
      ) {
        res.status(409).json({ error: 'This SKU already exists in Product Catalogue.' });
        return;
      }

      const id = 'prod_local_' + randomUUID();
      const product: Product = {
        id,
        sku,
        ...(stockCode ? { stockCode } : {}),
        ...(barcode ? { barcode } : {}),
        isSerialized,
        name: text('name'),
        brand: text('brand'),
        model: text('model') || sku,
        category,
        sellingPrice,
        costUnknown: costPrice === undefined,
        costPrice: costPrice ?? 0,
        maxDiscountPct: 0,
        warrantyMonths: manufacturerWarrantyMonths,
        manufacturerWarrantyMonths,
        ...(companyWarrantyMonths > 0 ? { companyWarrantyMonths } : {}),
        active: true,
        lifecycleStatus: 'Active',
        supplierName: '',
        specsSummary: text('specsSummary'),
        localBranchId: branchId,
        provenance: {
          source: 'amu-local',
          label: 'Product catalogue',
          isSynthetic: data.provenance.isSynthetic,
          authoritativeForBusinessOps: false,
        },
      };

      const stock: InventoryItem | undefined =
        quantity > 0
          ? {
              id: 'stock_' + id,
              productId: id,
              sku,
              branchId,
              availableQty: quantity,
              committedQty: 0,
              onOrderQty: 0,
              soldQty: 0,
              isSerialized,
              updatedBy: ctx.uid,
            }
          : undefined;

      writeRecord(catalogPath(source), [{ product, ...(stock ? { stock } : {}) }, ...entries]);

      if (stock) {
        const movements = readMovements(source);
        const now = new Date().toISOString();
        writeRecord(movementsPath(source), [
          {
            id: 'mov_' + randomUUID(),
            productId: id,
            sku,
            productName: product.name,
            branchId,
            movementType: 'opening-balance',
            qtyBefore: 0,
            qtyDelta: quantity,
            qtyAfter: quantity,
            transactionDate: now.slice(0, 10),
            reason: 'Initial opening stock recorded during product creation',
            actorUid: ctx.uid,
            actorEmail: ctx.email,
            createdAt: now,
          },
          ...movements,
        ]);
      }

      res.status(201).json({ id, sku, branchId, inventoryCreated: Boolean(stock) });
    } catch {
      res.status(500).json({ error: 'Could not save this product.' });
    }
  });

  // 2. Product Catalogue CSV Import (Strictly definitions ONLY — NEVER creates or modifies inventory!)
  app.post('/api/catalog/products/import', auth, async (req: AuthRequest, res) => {
    const ctx = req.authContext;
    if (!ctx || !allowedProductEdit(ctx)) {
      res.status(403).json({ error: 'Product catalogue management access required.' });
      return;
    }
    const body = req.body ?? {};
    const branchId = normalizeDepartmentId(
      (typeof body.branchId === 'string' && body.branchId.trim()) || ctx.branchId,
    );
    const mode: 'skip-duplicates' | 'update-existing' =
      body.mode === 'update-existing' ? 'update-existing' : 'skip-duplicates';
    const rawRows: unknown[] = Array.isArray(body.rows) ? body.rows : [];
    if (!isBranchAuthorized(ctx, branchId)) {
      res.status(403).json({ error: 'Choose your authorized department group.' });
      return;
    }
    if (rawRows.length === 0) {
      res.status(400).json({ error: 'Upload a file with at least one product row.' });
      return;
    }
    if (rawRows.length > 500) {
      res.status(400).json({ error: 'Import up to 500 products per file.' });
      return;
    }

    const matchCategory = (raw: string): (typeof PRODUCT_CATEGORIES)[number] => {
      const clean = raw.trim().toLowerCase();
      if (!clean) return 'Accessories & Peripherals';
      const exact = PRODUCT_CATEGORIES.find((c) => c.toLowerCase() === clean);
      if (exact) return exact;
      const partial = PRODUCT_CATEGORIES.find(
        (c) => c.toLowerCase().includes(clean) || clean.includes(c.toLowerCase()),
      );
      if (partial) return partial;
      if (/mfp|multifunction|copier/.test(clean)) return 'Multifunction Printer';
      if (/print|laser/.test(clean)) return 'Office Printer';
      if (/scanner/.test(clean)) return 'Scanner';
      if (/toner|cartridge|drum/.test(clean)) return 'Toner Cartridge';
      if (/ink|consumable|ribbon|suppl/.test(clean)) return 'Ink & Supplies';
      if (/maintenance|kit|fuser|roller/.test(clean)) return 'Maintenance Kit';
      if (/laptop|notebook|desktop|pc|computer|workstation/.test(clean)) return 'Computers & Laptops';
      if (/server|storage|nas|ssd|hdd/.test(clean)) return 'Servers & Storage';
      if (/switch|router|wifi|firewall|network|cable|patch/.test(clean)) return 'Networking Equipment';
      if (/display|monitor|screen|projector|tv/.test(clean)) return 'Monitors & Displays';
      if (/ups|battery|power|pdu|inverter/.test(clean)) return 'Power Protection & UPS';
      if (/software|license|licensing|subscription|antivirus|os/.test(clean)) return 'Software & Licensing';
      if (/rack|cabinet|infra/.test(clean)) return 'Infrastructure Components';
      if (/hardware/.test(clean)) return 'IT Hardware';
      return 'Accessories & Peripherals';
    };

    const parseBool = (val: string) => /^(true|yes|1|y|serialized)$/i.test(val.trim());
    const money = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1e10;

    try {
      const source = resolve();
      const data = await source.loadDomainDataset(ctx);
      if (!data.branches.some((b) => normalizeDepartmentId(b.id) === branchId)) {
        res.status(400).json({ error: 'Unknown department group.' });
        return;
      }

      const existingEntries = readCatalog(source);
      const baseSkus = new Set(data.products.map((p) => p.sku.trim().toUpperCase()));
      const seenBatch = new Set<string>();

      const nextEntries = [...existingEntries];
      const errors: Array<{ row: number; sku: string; reason: string }> = [];
      const importedSkus: string[] = [];
      let importedCount = 0;
      let updatedCount = 0;
      let skippedCount = 0;

      for (let i = 0; i < rawRows.length; i += 1) {
        const rowNum = i + 1;
        const r = (rawRows[i] && typeof rawRows[i] === 'object' ? rawRows[i] : {}) as Record<string, unknown>;
        const str = (k: string) =>
          typeof r[k] === 'string' ? (r[k] as string).trim() : r[k] != null ? String(r[k]).trim() : '';
        const sku = str('sku').toUpperCase().replace(/\s+/g, '-');
        const stockCode = str('stockCode').slice(0, 64) || undefined;
        const barcode = str('barcode').slice(0, 64) || undefined;
        const isSerialized = typeof r.isSerialized === 'boolean' ? r.isSerialized : parseBool(str('isSerialized'));
        const name = str('name');
        const brand = str('brand').slice(0, 120);
        const model = (str('model') || sku).slice(0, 120);
        const specsSummary = str('specsSummary').slice(0, 1000);
        const category = matchCategory(str('category'));

        const sellingPrice = Number(String(r.sellingPrice ?? '').replace(/[^0-9.-]/g, ''));
        const rawCost = str('costPrice');
        const parsedCost = rawCost !== '' ? Number(rawCost.replace(/[^0-9.-]/g, '')) : undefined;
        const rawMfrWarranty = str('manufacturerWarrantyMonths') || str('warrantyMonths');
        const warrantyMonths =
          rawMfrWarranty !== '' ? Math.round(Number(rawMfrWarranty.replace(/[^0-9.-]/g, ''))) : 12;
        const rawCompanyWarranty = str('companyWarrantyMonths');
        const companyWarrantyMonths =
          rawCompanyWarranty !== '' ? Math.round(Number(rawCompanyWarranty.replace(/[^0-9.-]/g, ''))) : 0;

        if (!sku || !/^[A-Z0-9][A-Z0-9._/-]{0,63}$/.test(sku)) {
          errors.push({ row: rowNum, sku: sku || '(blank)', reason: 'Invalid or missing SKU.' });
          continue;
        }
        if (!name || name.length > 120) {
          errors.push({ row: rowNum, sku, reason: 'Missing product name (max 120 chars).' });
          continue;
        }
        if (!money(sellingPrice) || sellingPrice <= 0) {
          errors.push({ row: rowNum, sku, reason: 'Selling price must be greater than 0.' });
          continue;
        }
        if (!Number.isInteger(warrantyMonths) || warrantyMonths < 0 || warrantyMonths > 600) {
          errors.push({ row: rowNum, sku, reason: 'Manufacturer warranty months must be between 0 and 600.' });
          continue;
        }
        if (!Number.isInteger(companyWarrantyMonths) || companyWarrantyMonths < 0 || companyWarrantyMonths > 600) {
          errors.push({ row: rowNum, sku, reason: 'Company warranty months must be between 0 and 600.' });
          continue;
        }
        if (parsedCost !== undefined && !money(parsedCost)) {
          errors.push({ row: rowNum, sku, reason: 'Invalid cost price.' });
          continue;
        }
        const safeCost = ctx.permissions.viewCostsAndMargins ? parsedCost : undefined;

        if (seenBatch.has(sku)) {
          skippedCount += 1;
          errors.push({ row: rowNum, sku, reason: 'Duplicate SKU inside the uploaded file.' });
          continue;
        }
        seenBatch.add(sku);

        const localIdx = nextEntries.findIndex((e) => e.product.sku.trim().toUpperCase() === sku);
        if (localIdx !== -1) {
          if (mode === 'update-existing') {
            const existing = nextEntries[localIdx];
            nextEntries[localIdx] = {
              product: {
                ...existing.product,
                name,
                ...(stockCode !== undefined ? { stockCode } : {}),
                ...(barcode !== undefined ? { barcode } : {}),
                ...(r.isSerialized !== undefined ? { isSerialized } : {}),
                brand: brand || existing.product.brand,
                model: model || existing.product.model,
                category,
                sellingPrice,
                ...(safeCost !== undefined ? { costPrice: safeCost, costUnknown: false } : {}),
                warrantyMonths,
                manufacturerWarrantyMonths: warrantyMonths,
                companyWarrantyMonths:
                  companyWarrantyMonths > 0 ? companyWarrantyMonths : existing.product.companyWarrantyMonths,
                specsSummary: specsSummary || existing.product.specsSummary,
              },
              // NEVER overwrite or modify existing inventory quantities on Product CSV import!
              ...(existing.stock ? { stock: existing.stock } : {}),
            };
            updatedCount += 1;
            importedSkus.push(sku);
          } else {
            skippedCount += 1;
          }
          continue;
        }

        if (baseSkus.has(sku)) {
          skippedCount += 1;
          continue;
        }

        const id = 'prod_local_' + randomUUID();
        const product: Product = {
          id,
          sku,
          ...(stockCode ? { stockCode } : {}),
          ...(barcode ? { barcode } : {}),
          isSerialized,
          name,
          brand,
          model,
          category,
          sellingPrice,
          costUnknown: safeCost === undefined,
          costPrice: safeCost ?? 0,
          maxDiscountPct: 0,
          warrantyMonths,
          manufacturerWarrantyMonths: warrantyMonths,
          ...(companyWarrantyMonths > 0 ? { companyWarrantyMonths } : {}),
          active: true,
          lifecycleStatus: 'Active',
          supplierName: '',
          specsSummary,
          localBranchId: branchId,
          provenance: {
            source: 'amu-local',
            label: 'Product catalogue',
            isSynthetic: data.provenance.isSynthetic,
            authoritativeForBusinessOps: false,
          },
        };
        // Product CSV Import creates product definitions ONLY — no inventory row created!
        nextEntries.unshift({ product });
        importedCount += 1;
        importedSkus.push(sku);
      }

      if (importedCount > 0 || updatedCount > 0) {
        writeRecord(catalogPath(source), nextEntries);
      }

      res.status(200).json({
        importedCount,
        updatedCount,
        skippedCount,
        inventoryChanged: false,
        errors: errors.slice(0, 50),
        importedSkus: importedSkus.slice(0, 50),
      });
    } catch {
      res.status(500).json({ error: 'Could not import products right now. Check the file format and try again.' });
    }
  });

  // 3. Inventory Stock Import — Validate & Preview (no mutation)
  app.post('/api/catalog/inventory/import/validate', auth, async (req: AuthRequest, res) => {
    const ctx = req.authContext;
    if (!ctx || !allowedCatalogOrInventory(ctx)) {
      res.status(403).json({ error: 'Inventory management access required.' });
      return;
    }
    const body = req.body ?? {};
    const mode: InventoryImportMode =
      body.mode === 'opening-balance' || body.mode === 'stocktake' ? body.mode : 'receipt';
    const rawRows: StockImportRawRow[] = Array.isArray(body.rows) ? body.rows : [];
    const defaultBranchId =
      (typeof body.branchId === 'string' && body.branchId.trim()) || ctx.branchId;

    if (rawRows.length === 0) {
      res.status(400).json({ error: 'Upload a file with at least one stock row.' });
      return;
    }
    if (rawRows.length > 500) {
      res.status(400).json({ error: 'Validate up to 500 stock rows per batch.' });
      return;
    }

    try {
      const source = resolve();
      const data = await source.loadDomainDataset(ctx);
      const existingSerials = readSerials(source);
      const plan = validateAndPlanStockImportRows({
        mode,
        rawRows,
        products: data.products,
        branches: data.branches,
        inventory: data.inventory,
        existingSerials,
        defaultBranchId,
        authorizedBranchIds: ctx.allowAllBranches ? undefined : ctx.allowedBranchIds,
      });
      res.status(200).json(plan);
    } catch {
      res.status(500).json({ error: 'Could not validate stock import file.' });
    }
  });

  // 4. Inventory Stock Import — Apply atomically after confirmation
  app.post('/api/catalog/inventory/import/apply', auth, async (req: AuthRequest, res) => {
    const ctx = req.authContext;
    if (!ctx || !allowedCatalogOrInventory(ctx)) {
      res.status(403).json({ error: 'Inventory management access required.' });
      return;
    }
    const body = req.body ?? {};
    const mode: InventoryImportMode =
      body.mode === 'opening-balance' || body.mode === 'stocktake' ? body.mode : 'receipt';
    const rawRows: StockImportRawRow[] = Array.isArray(body.rows) ? body.rows : [];
    const defaultBranchId =
      (typeof body.branchId === 'string' && body.branchId.trim()) || ctx.branchId;
    const sourceFilename =
      (typeof body.sourceFilename === 'string' && body.sourceFilename.trim().slice(0, 180)) || 'stock_import.csv';
    const referenceCode =
      typeof body.referenceCode === 'string' && body.referenceCode.trim()
        ? body.referenceCode.trim().slice(0, 100)
        : undefined;
    const batchNotes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 400) : undefined;
    const skipInvalid = Boolean(body.skipInvalid);

    if (rawRows.length === 0) {
      res.status(400).json({ error: 'No stock rows submitted.' });
      return;
    }
    if (rawRows.length > 500) {
      res.status(400).json({ error: 'Import up to 500 stock rows per batch.' });
      return;
    }

    try {
      const source = resolve();
      const data = await source.loadDomainDataset(ctx);
      const existingSerials = readSerials(source);
      const plan = validateAndPlanStockImportRows({
        mode,
        rawRows,
        products: data.products,
        branches: data.branches,
        inventory: data.inventory,
        existingSerials,
        defaultBranchId,
        authorizedBranchIds: ctx.allowAllBranches ? undefined : ctx.allowedBranchIds,
      });

      if (plan.invalidRows.length > 0 && !skipInvalid) {
        res.status(400).json({
          error: `${plan.invalidRows.length} row(s) have validation errors. Fix them or confirm importing valid rows only.`,
          plan,
        });
        return;
      }
      if (plan.validRows.length === 0) {
        res.status(400).json({ error: 'No valid rows to apply.', plan });
        return;
      }

      const batchId = `batch_${randomUUID().slice(0, 12)}`;
      const now = new Date().toISOString();
      const movementType =
        mode === 'opening-balance'
          ? 'opening-balance'
          : mode === 'receipt'
            ? 'receipt'
            : 'stocktake-adjustment';
      const defaultReason =
        mode === 'opening-balance'
          ? 'Opening stock balance import'
          : mode === 'receipt'
            ? 'Stock receipt import'
            : 'Stocktake physical count adjustment';

      const newMovements: InventoryMovementRecord[] = [];
      const newSerials: InventorySerialUnit[] = [];
      const nextOverrides = [...readStockOverrides(source)];
      const localEntries = [...readCatalog(source)];
      let catalogModified = false;

      const pgMode = isPostgresSource(source);
      const pool = pgMode ? getSharedPostgresPool() : null;
      const client = pool ? await pool.connect() : null;

      try {
        if (client) {
          await client.query('BEGIN');
          await client.query(
            `INSERT INTO inventory_import_batches (
               id, import_mode, source_filename, reference_code, branch_id,
               row_count, applied_count, failed_count, status, notes, imported_by_uid, imported_by_email
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'applied',$9,$10,$11)`,
            [
              batchId,
              mode,
              sourceFilename,
              referenceCode ?? null,
              normalizeDepartmentId(defaultBranchId) || null,
              plan.rows.length,
              plan.validRows.length,
              plan.invalidRows.length,
              batchNotes ?? null,
              ctx.uid,
              ctx.email ?? null,
            ],
          );
        }

        const existingInvMap = new Map<string, InventoryItem>();
        for (const inv of data.inventory) {
          existingInvMap.set(`${inv.sku.trim().toUpperCase()}::${normalizeDepartmentId(inv.branchId)}`, inv);
        }

        for (const row of plan.validRows) {
          const branchId = row.branchId!;
          const normBranch = normalizeDepartmentId(branchId);
          const key = `${row.sku.trim().toUpperCase()}::${normBranch}`;
          const prevInv = existingInvMap.get(key);
          const mfrExpiry =
            row.manufacturerWarrantyStart && row.manufacturerWarrantyMonths && row.manufacturerWarrantyMonths > 0
              ? addMonthsIso(row.manufacturerWarrantyStart, row.manufacturerWarrantyMonths)
              : undefined;
          const movId = `mov_${randomUUID()}`;
          const reason = row.notes || defaultReason;

          const movement: InventoryMovementRecord = {
            id: movId,
            batchId,
            productId: row.productId!,
            sku: row.sku,
            productName: row.productName,
            branchId,
            ...(row.warehouseLocation ? { warehouseLocation: row.warehouseLocation } : {}),
            movementType,
            qtyBefore: row.qtyBefore,
            qtyDelta: row.qtyDelta,
            qtyAfter: row.qtyAfter,
            ...(row.serialNumbers.length > 0 ? { serialNumbers: row.serialNumbers } : {}),
            ...(row.stockReference || referenceCode
              ? { stockReference: row.stockReference || referenceCode }
              : {}),
            transactionDate: row.transactionDate,
            reason,
            ...(row.notes ? { notes: row.notes } : {}),
            actorUid: ctx.uid,
            actorEmail: ctx.email,
            createdAt: now,
          };
          newMovements.push(movement);

          for (const sn of row.serialNumbers) {
            const serialUnit: InventorySerialUnit = {
              id: `ser_${randomUUID()}`,
              serialNumber: sn,
              productId: row.productId!,
              sku: row.sku,
              productName: row.productName,
              branchId,
              ...(row.warehouseLocation ? { warehouseLocation: row.warehouseLocation } : {}),
              status: 'in-stock',
              ...(row.manufacturerWarrantyStart
                ? { manufacturerWarrantyStart: row.manufacturerWarrantyStart }
                : {}),
              ...(row.manufacturerWarrantyMonths !== undefined
                ? { manufacturerWarrantyMonths: row.manufacturerWarrantyMonths }
                : {}),
              ...(mfrExpiry ? { manufacturerWarrantyExpiry: mfrExpiry } : {}),
              ...(row.stockReference || referenceCode
                ? { supplierReference: row.stockReference || referenceCode }
                : {}),
              receiptDate: row.transactionDate,
              stockMovementId: movId,
              ...(row.notes ? { notes: row.notes } : {}),
              createdAt: now,
              updatedAt: now,
            };
            newSerials.push(serialUnit);

            if (client) {
              await client.query(
                `INSERT INTO inventory_serial_units (
                   id, serial_number, product_id, sku, branch_id, warehouse_location, status,
                   manufacturer_warranty_start, manufacturer_warranty_months, manufacturer_warranty_expiry,
                   supplier_reference, receipt_date, stock_movement_id, notes
                 ) VALUES ($1,$2,$3,$4,$5,$6,'in-stock',$7,$8,$9,$10,$11,$12,$13)`,
                [
                  serialUnit.id,
                  serialUnit.serialNumber,
                  serialUnit.productId,
                  serialUnit.sku,
                  serialUnit.branchId,
                  serialUnit.warehouseLocation ?? null,
                  serialUnit.manufacturerWarrantyStart ?? null,
                  serialUnit.manufacturerWarrantyMonths ?? null,
                  serialUnit.manufacturerWarrantyExpiry ?? null,
                  serialUnit.supplierReference ?? null,
                  serialUnit.receiptDate ?? null,
                  movId,
                  serialUnit.notes ?? null,
                ],
              );
            }
          }

          if (client) {
            const invId = prevInv?.id || `inv_${row.productId}_${normBranch}`;
            await client.query(
              `INSERT INTO inventory_items (
                 id, product_id, sku, branch_id, warehouse_location, available_qty, committed_qty, on_order_qty,
                 manufacturer_warranty_start, manufacturer_warranty_expiry, updated_by, snapshot_at, source_system, is_synthetic
               ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),'amu-stock-import',FALSE)
               ON CONFLICT (id) DO UPDATE SET
                 available_qty = EXCLUDED.available_qty,
                 warehouse_location = COALESCE(EXCLUDED.warehouse_location, inventory_items.warehouse_location),
                 manufacturer_warranty_start = COALESCE(EXCLUDED.manufacturer_warranty_start, inventory_items.manufacturer_warranty_start),
                 manufacturer_warranty_expiry = COALESCE(EXCLUDED.manufacturer_warranty_expiry, inventory_items.manufacturer_warranty_expiry),
                 updated_by = EXCLUDED.updated_by,
                 snapshot_at = NOW()`,
              [
                invId,
                row.productId!,
                row.sku,
                branchId,
                row.warehouseLocation || null,
                row.qtyAfter,
                prevInv?.committedQty ?? 0,
                prevInv?.onOrderQty ?? 0,
                row.manufacturerWarrantyStart ?? null,
                mfrExpiry ?? null,
                ctx.uid,
              ],
            );
            await client.query(
              `INSERT INTO inventory_movements (
                 id, batch_id, product_id, sku, branch_id, warehouse_location, movement_type,
                 qty_before, qty_delta, qty_after, serial_numbers, stock_reference,
                 transaction_date, reason, notes, actor_uid, actor_email
               ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
              [
                movId,
                batchId,
                row.productId!,
                row.sku,
                branchId,
                row.warehouseLocation || null,
                movementType,
                row.qtyBefore,
                row.qtyDelta,
                row.qtyAfter,
                row.serialNumbers,
                row.stockReference || referenceCode || null,
                row.transactionDate,
                reason,
                row.notes || null,
                ctx.uid,
                ctx.email ?? null,
              ],
            );
          } else {
            const localIdx = localEntries.findIndex(
              (e) => e.product.sku.trim().toUpperCase() === row.sku.trim().toUpperCase(),
            );
            if (localIdx !== -1 && normalizeDepartmentId(localEntries[localIdx].product.localBranchId || '') === normBranch) {
              const existingStock = localEntries[localIdx].stock;
              localEntries[localIdx] = {
                ...localEntries[localIdx],
                stock: {
                  id: existingStock?.id || `stock_${localEntries[localIdx].product.id}`,
                  productId: localEntries[localIdx].product.id,
                  sku: row.sku,
                  branchId,
                  ...(row.warehouseLocation
                    ? { warehouseLocation: row.warehouseLocation }
                    : existingStock?.warehouseLocation
                      ? { warehouseLocation: existingStock.warehouseLocation }
                      : {}),
                  availableQty: row.qtyAfter,
                  committedQty: existingStock?.committedQty ?? 0,
                  onOrderQty: existingStock?.onOrderQty ?? 0,
                  soldQty: existingStock?.soldQty ?? 0,
                  ...(row.manufacturerWarrantyStart
                    ? { manufacturerWarrantyStart: row.manufacturerWarrantyStart }
                    : existingStock?.manufacturerWarrantyStart
                      ? { manufacturerWarrantyStart: existingStock.manufacturerWarrantyStart }
                      : {}),
                  ...(mfrExpiry
                    ? { manufacturerWarrantyExpiry: mfrExpiry }
                    : existingStock?.manufacturerWarrantyExpiry
                      ? { manufacturerWarrantyExpiry: existingStock.manufacturerWarrantyExpiry }
                      : {}),
                  isSerialized: Boolean(localEntries[localIdx].product.isSerialized),
                  updatedBy: ctx.uid,
                },
              };
              catalogModified = true;
            } else {
              const existingOvIdx = nextOverrides.findIndex(
                (ov) =>
                  ov.sku.trim().toUpperCase() === row.sku.trim().toUpperCase() &&
                  normalizeDepartmentId(ov.branchId) === normBranch,
              );
              const nextOv: StockOverride = {
                sku: row.sku,
                productId: row.productId!,
                branchId,
                warehouseLocation: row.warehouseLocation || prevInv?.warehouseLocation,
                availableQty: row.qtyAfter,
                committedQty: prevInv?.committedQty ?? 0,
                onOrderQty: prevInv?.onOrderQty ?? 0,
                soldQty: prevInv?.soldQty ?? 0,
                manufacturerWarrantyStart:
                  row.manufacturerWarrantyStart || prevInv?.manufacturerWarrantyStart,
                manufacturerWarrantyExpiry: mfrExpiry || prevInv?.manufacturerWarrantyExpiry,
                updatedBy: ctx.uid,
                updatedAt: now,
              };
              if (existingOvIdx !== -1) nextOverrides[existingOvIdx] = nextOv;
              else nextOverrides.unshift(nextOv);
            }
          }

          existingInvMap.set(key, {
            id: prevInv?.id || `inv_${row.productId}_${normBranch}`,
            productId: row.productId!,
            sku: row.sku,
            branchId,
            availableQty: row.qtyAfter,
            committedQty: prevInv?.committedQty ?? 0,
            onOrderQty: prevInv?.onOrderQty ?? 0,
            updatedBy: ctx.uid,
          });
        }

        if (client) {
          await client.query('COMMIT');
        } else {
          if (catalogModified) writeRecord(catalogPath(source), localEntries);
          writeRecord(stockOverridesPath(source), nextOverrides);
          if (newSerials.length > 0) {
            writeRecord(serialsPath(source), [...newSerials, ...existingSerials]);
          }
          writeRecord(movementsPath(source), [...newMovements, ...readMovements(source)]);
        }

        const batch: InventoryImportBatchRecord = {
          id: batchId,
          importMode: mode,
          sourceFilename,
          ...(referenceCode ? { referenceCode } : {}),
          branchId: normalizeDepartmentId(defaultBranchId) || undefined,
          rowCount: plan.rows.length,
          appliedCount: plan.validRows.length,
          failedCount: plan.invalidRows.length,
          status: 'applied',
          ...(batchNotes ? { notes: batchNotes } : {}),
          importedByUid: ctx.uid,
          importedByEmail: ctx.email,
          createdAt: now,
        };
        if (!client) {
          writeRecord(batchesPath(source), [batch, ...readBatches(source)]);
        }

        res.status(200).json({
          batch,
          appliedCount: plan.validRows.length,
          failedCount: plan.invalidRows.length,
          serialUnitsCreated: newSerials.length,
          movementsCreated: newMovements.length,
          invalidRows: plan.invalidRows,
          summary: plan.summary,
        });
      } catch (innerErr) {
        if (client) {
          await client.query('ROLLBACK').catch(() => {});
        }
        throw innerErr;
      } finally {
        client?.release();
      }
    } catch {
      res.status(500).json({ error: 'Stock import failed atomically; no partial changes were saved.' });
    }
  });

  // 5. Stock Movement History, Import Batches & Serial Units (read-only audit views)
  app.get('/api/catalog/inventory/movements', auth, async (req: AuthRequest, res) => {
    const ctx = req.authContext;
    if (!ctx?.active) {
      res.status(403).json({ error: 'Active session required.' });
      return;
    }
    const skuFilter = typeof req.query.sku === 'string' ? req.query.sku.trim().toUpperCase() : '';
    const branchQuery = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
    const batchFilter = typeof req.query.batchId === 'string' ? req.query.batchId.trim() : '';
    try {
      const source = resolve();
      let movements = readMovements(source);
      if (isPostgresSource(source)) {
        const pool = getSharedPostgresPool();
        const dbRes = await pool.query(
          `SELECT id, batch_id, product_id, sku, branch_id, warehouse_location, movement_type,
                  qty_before, qty_delta, qty_after, serial_numbers, stock_reference,
                  transaction_date::text, reason, notes, actor_uid, actor_email, created_at::text
           FROM inventory_movements
           ORDER BY created_at DESC
           LIMIT 300`,
        );
        if (dbRes.rows.length > 0) {
          movements = dbRes.rows.map((r) => ({
            id: r.id,
            batchId: r.batch_id || undefined,
            productId: r.product_id,
            sku: r.sku,
            branchId: r.branch_id,
            warehouseLocation: r.warehouse_location || undefined,
            movementType: r.movement_type,
            qtyBefore: Number(r.qty_before),
            qtyDelta: Number(r.qty_delta),
            qtyAfter: Number(r.qty_after),
            serialNumbers: Array.isArray(r.serial_numbers) ? r.serial_numbers : [],
            stockReference: r.stock_reference || undefined,
            transactionDate: r.transaction_date,
            reason: r.reason,
            notes: r.notes || undefined,
            actorUid: r.actor_uid,
            actorEmail: r.actor_email || undefined,
            createdAt: r.created_at,
          }));
        }
      }
      const filtered = movements.filter((m) => {
        if (!isBranchAuthorized(ctx, m.branchId)) return false;
        if (skuFilter && m.sku.toUpperCase() !== skuFilter) return false;
        if (branchQuery && branchQuery !== 'all' && normalizeDepartmentId(m.branchId) !== normalizeDepartmentId(branchQuery)) return false;
        if (batchFilter && m.batchId !== batchFilter) return false;
        return true;
      });
      res.status(200).json({ movements: filtered.slice(0, 200) });
    } catch {
      res.status(500).json({ error: 'Could not load stock movement history.' });
    }
  });

  app.get('/api/catalog/inventory/batches', auth, async (req: AuthRequest, res) => {
    const ctx = req.authContext;
    if (!ctx?.active) {
      res.status(403).json({ error: 'Active session required.' });
      return;
    }
    try {
      const source = resolve();
      const batches = readBatches(source).filter(
        (b) => !b.branchId || isBranchAuthorized(ctx, b.branchId),
      );
      res.status(200).json({ batches: batches.slice(0, 100) });
    } catch {
      res.status(500).json({ error: 'Could not load import batch history.' });
    }
  });

  app.get('/api/catalog/inventory/serials', auth, async (req: AuthRequest, res) => {
    const ctx = req.authContext;
    if (!ctx?.active) {
      res.status(403).json({ error: 'Active session required.' });
      return;
    }
    const skuFilter = typeof req.query.sku === 'string' ? req.query.sku.trim().toUpperCase() : '';
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const branchQuery = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
    try {
      const source = resolve();
      const units = readSerials(source).filter((u) => {
        if (!isBranchAuthorized(ctx, u.branchId)) return false;
        if (skuFilter && u.sku.toUpperCase() !== skuFilter) return false;
        if (statusFilter && u.status !== statusFilter) return false;
        if (branchQuery && branchQuery !== 'all' && normalizeDepartmentId(u.branchId) !== normalizeDepartmentId(branchQuery)) return false;
        return true;
      });
      res.status(200).json({ serials: units.slice(0, 300) });
    } catch {
      res.status(500).json({ error: 'Could not load serial units.' });
    }
  });

  // 6. Warranties (Strictly separates Manufacturer Warranty vs Customer Warranty!)
  app.post('/api/catalog/warranties', auth, async (req: AuthRequest, res) => {
    const ctx = req.authContext;
    const canManageWarranties =
      ctx &&
      ctx.active &&
      ctx.permissions.manageAssetsAndService &&
      (!ctx.allowedAgents || ctx.allowedAgents.includes('assets'));
    if (!ctx || !canManageWarranties) {
      res.status(403).json({ error: 'Warranty and service management access required.' });
      return;
    }

    const body = req.body ?? {};
    const text = (key: string) => (typeof body[key] === 'string' ? body[key].trim() : '');
    const productId = text('productId');
    const customerId = text('customerId');
    const customCustomerName = text('customerName');
    const serialNumber = text('serialNumber').toUpperCase();
    const invoiceDate = text('invoiceDate');
    const purchaseDate = text('purchaseDate');
    const mfrStartInput = text('manufacturerWarrantyStart');
    const location = text('location') || 'Customer site';
    const branchId = normalizeDepartmentId(text('branchId') || ctx.branchId);
    const rawMfrMonths =
      body.manufacturerWarrantyMonths !== undefined && body.manufacturerWarrantyMonths !== ''
        ? body.manufacturerWarrantyMonths
        : body.warrantyMonths;
    const manufacturerWarrantyMonths = Number(rawMfrMonths);
    const hasCompanyInput =
      body.companyWarrantyMonths !== undefined &&
      body.companyWarrantyMonths !== null &&
      body.companyWarrantyMonths !== '';
    const companyWarrantyMonths = hasCompanyInput ? Number(body.companyWarrantyMonths) : 0;

    if (!isBranchAuthorized(ctx, branchId)) {
      res.status(403).json({ error: 'Choose your authorized department group.' });
      return;
    }
    if (
      !serialNumber ||
      serialNumber.length > 80 ||
      (purchaseDate && !isValidIsoDate(purchaseDate)) ||
      (invoiceDate && !isValidIsoDate(invoiceDate)) ||
      (mfrStartInput && !isValidIsoDate(mfrStartInput)) ||
      !Number.isInteger(manufacturerWarrantyMonths) ||
      manufacturerWarrantyMonths < 0 ||
      manufacturerWarrantyMonths > 600 ||
      !Number.isInteger(companyWarrantyMonths) ||
      companyWarrantyMonths < 0 ||
      companyWarrantyMonths > 600 ||
      location.length > 160
    ) {
      res.status(400).json({
        error: 'Check the serial number, dates (YYYY-MM-DD), warranty lengths (months), and location.',
      });
      return;
    }

    try {
      const source = resolve();
      const data = await source.loadDomainDataset(ctx);
      if (!data.branches.some((b) => normalizeDepartmentId(b.id) === branchId)) {
        res.status(400).json({ error: 'Unknown department group.' });
        return;
      }

      const product = data.products.find((p) => p.id === productId);
      const model = product ? product.name : text('model');
      const sku = product ? product.sku : text('sku').toUpperCase();
      const brand = product ? product.brand : text('brand');
      if (!model || model.length > 140) {
        res.status(400).json({ error: 'Select a product or enter a product name.' });
        return;
      }

      const customer = data.customers.find((c) => c.id === customerId);
      const resolvedCustomerName = customer ? customer.name : customCustomerName;
      if (!resolvedCustomerName || resolvedCustomerName.length > 160) {
        res.status(400).json({ error: 'Select a customer or enter a customer name.' });
        return;
      }

      const existing = readWarranties(source);
      if ([...existing, ...data.assets].some((a) => a.serialNumber.trim().toUpperCase() === serialNumber)) {
        res.status(409).json({ error: 'A warranty record with this serial number already exists.' });
        return;
      }

      const serialUnit = readSerials(source).find(
        (u) => u.serialNumber.trim().toUpperCase() === serialNumber,
      );

      // Manufacturer warranty NEVER auto-starts from sale/invoice date!
      const dual = computeDualWarrantyDates({
        invoiceDate: invoiceDate || undefined,
        manufacturerWarrantyStart: mfrStartInput || serialUnit?.manufacturerWarrantyStart || undefined,
        manufacturerWarrantyExpiry: serialUnit?.manufacturerWarrantyExpiry || undefined,
        manufacturerWarrantyMonths,
        companyWarrantyMonths,
      });

      const assetId = 'war_' + randomUUID();
      const asset: Asset = {
        id: assetId,
        assetTag: `WTY-${serialNumber.slice(0, 12)}`,
        serialNumber,
        productId: product?.id || '',
        sku,
        brand,
        model,
        customerId: customer?.id || '',
        customerName: resolvedCustomerName,
        branchId,
        installationLocation: location,
        installationDate: purchaseDate || invoiceDate || new Date().toISOString().slice(0, 10),
        warrantyStart: dual.companyWarrantyStart || dual.manufacturerWarrantyStart || '',
        warrantyExpiry: dual.effectiveExpiry || '',
        manufacturerWarrantyMonths: dual.manufacturerWarrantyMonths,
        ...(dual.manufacturerWarrantyStart
          ? { manufacturerWarrantyStart: dual.manufacturerWarrantyStart }
          : {}),
        ...(dual.manufacturerWarrantyExpiry
          ? { manufacturerWarrantyExpiry: dual.manufacturerWarrantyExpiry }
          : {}),
        ...(dual.companyWarrantyMonths > 0 ? { companyWarrantyMonths: dual.companyWarrantyMonths } : {}),
        ...(dual.companyWarrantyStart ? { companyWarrantyStart: dual.companyWarrantyStart } : {}),
        ...(dual.companyWarrantyExpiry ? { companyWarrantyExpiry: dual.companyWarrantyExpiry } : {}),
        customerWarrantyStatus: dual.customerWarrantyStatus,
        ...(invoiceDate ? { invoiceDate } : {}),
        status: 'Active',
        createdByUid: ctx.uid,
      };
      writeRecord(warrantiesPath(source), [asset, ...existing]);
      res.status(201).json({ asset });
    } catch {
      res.status(500).json({ error: 'Could not save this warranty record.' });
    }
  });

  // 7. Single-item Inventory Stock Adjustment (ALWAYS records reason + auditable movement history)
  app.post('/api/catalog/inventory/update', auth, async (req: AuthRequest, res) => {
    const ctx = req.authContext;
    if (!ctx || !allowedCatalogOrInventory(ctx)) {
      res.status(403).json({ error: 'Inventory management access required.' });
      return;
    }

    const body = req.body ?? {};
    const sku = typeof body.sku === 'string' ? body.sku.trim().toUpperCase() : '';
    const requestedBranch = (typeof body.branchId === 'string' && body.branchId.trim()) || ctx.branchId;
    const normBranch = normalizeDepartmentId(requestedBranch);
    const mode: 'add' | 'set' | 'subtract' =
      body.mode === 'set' || body.mode === 'subtract' ? body.mode : 'add';
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 240) : '';
    const reason =
      (typeof body.reason === 'string' && body.reason.trim().slice(0, 200)) ||
      note ||
      (mode === 'add'
        ? 'Manual stock receipt'
        : mode === 'subtract'
          ? 'Manual stock removal'
          : 'Manual stock count adjustment');

    if (!sku) {
      res.status(400).json({ error: 'Select a product first.' });
      return;
    }
    if (!isBranchAuthorized(ctx, normBranch)) {
      res.status(403).json({ error: 'Choose your authorized department group.' });
      return;
    }

    const isQty = (n: unknown): n is number =>
      typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1e8;

    try {
      const source = resolve();
      const data = await source.loadDomainDataset(ctx);
      const matchedBranch = data.branches.find(
        (b) => normalizeDepartmentId(b.id) === normBranch,
      );
      if (!matchedBranch) {
        res.status(400).json({ error: 'Unknown department group.' });
        return;
      }

      const product = data.products.find((p) => p.sku.trim().toUpperCase() === sku);
      if (!product) {
        res.status(404).json({ error: `Product '${sku}' not found in Product Catalogue.` });
        return;
      }

      const existingLocalEntries = readCatalog(source);
      const localIdx = existingLocalEntries.findIndex(
        (e) =>
          e.product.sku.trim().toUpperCase() === sku &&
          normalizeDepartmentId(e.stock?.branchId || e.product.localBranchId || '') === normBranch,
      );
      const currentInv =
        localIdx !== -1 && existingLocalEntries[localIdx].stock
          ? existingLocalEntries[localIdx].stock!
          : data.inventory.find(
              (inv) =>
                inv.sku.trim().toUpperCase() === sku &&
                normalizeDepartmentId(inv.branchId) === normBranch,
            );

      const prevAvailable = currentInv?.availableQty ?? 0;
      const prevCommitted = currentInv?.committedQty ?? 0;
      const prevOnOrder = currentInv?.onOrderQty ?? 0;

      let nextAvailable: number;
      let nextCommitted = prevCommitted;
      let nextOnOrder = prevOnOrder;

      if (mode === 'set') {
        const rawAvail = Number(body.availableQty);
        if (!isQty(rawAvail)) {
          res.status(400).json({ error: 'Enter a valid non-negative available quantity.' });
          return;
        }
        nextAvailable = Math.round(rawAvail);
        if (body.committedQty !== undefined) {
          const rawCommitted = Number(body.committedQty);
          if (!isQty(rawCommitted)) {
            res.status(400).json({ error: 'Enter a valid non-negative reserved quantity.' });
            return;
          }
          nextCommitted = Math.round(rawCommitted);
        }
        if (body.onOrderQty !== undefined) {
          const rawOnOrder = Number(body.onOrderQty);
          if (!isQty(rawOnOrder)) {
            res.status(400).json({ error: 'Enter a valid non-negative on-order quantity.' });
            return;
          }
          nextOnOrder = Math.round(rawOnOrder);
        }
      } else {
        const delta = Number(body.adjustmentQty);
        if (!isQty(delta) || delta === 0) {
          res.status(400).json({ error: 'Enter a positive quantity to adjust stock.' });
          return;
        }
        nextAvailable =
          mode === 'add' ? prevAvailable + Math.round(delta) : prevAvailable - Math.round(delta);
        if (nextAvailable < 0) {
          res.status(400).json({
            error: `Cannot subtract ${Math.round(delta)} from ${prevAvailable} available units.`,
          });
          return;
        }
      }

      const qtyDelta = nextAvailable - prevAvailable;
      const now = new Date().toISOString();
      const movement: InventoryMovementRecord = {
        id: 'mov_' + randomUUID(),
        productId: product.id,
        sku: product.sku,
        productName: product.name,
        branchId: matchedBranch.id,
        movementType: mode === 'add' ? 'receipt' : mode === 'set' ? 'stocktake-adjustment' : 'manual-update',
        qtyBefore: prevAvailable,
        qtyDelta,
        qtyAfter: nextAvailable,
        transactionDate: now.slice(0, 10),
        reason,
        ...(note ? { notes: note } : {}),
        actorUid: ctx.uid,
        actorEmail: ctx.email,
        createdAt: now,
      };

      if (localIdx !== -1 && existingLocalEntries[localIdx].stock) {
        const updatedEntries = [...existingLocalEntries];
        updatedEntries[localIdx] = {
          ...updatedEntries[localIdx],
          stock: {
            ...updatedEntries[localIdx].stock!,
            availableQty: nextAvailable,
            committedQty: nextCommitted,
            onOrderQty: nextOnOrder,
            updatedBy: ctx.uid,
          },
        };
        writeRecord(catalogPath(source), updatedEntries);
      } else if (isPostgresSource(source)) {
        const pool = getSharedPostgresPool();
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const upd = await client.query(
            `UPDATE inventory_items
             SET available_qty = $1, committed_qty = $2, on_order_qty = $3, updated_by = $4, snapshot_at = NOW()
             WHERE UPPER(sku) = $5 AND branch_id = $6`,
            [nextAvailable, nextCommitted, nextOnOrder, ctx.uid, sku, matchedBranch.id],
          );
          if ((upd.rowCount ?? 0) === 0) {
            const newId = `inv_${product.id}_${matchedBranch.id}`;
            await client.query(
              `INSERT INTO inventory_items (
                 id, product_id, sku, branch_id, available_qty, committed_qty, on_order_qty, updated_by, snapshot_at, source_system, is_synthetic
               ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW(),'amu-manual-update',FALSE)
               ON CONFLICT (id) DO UPDATE SET
                 available_qty = EXCLUDED.available_qty,
                 committed_qty = EXCLUDED.committed_qty,
                 on_order_qty = EXCLUDED.on_order_qty,
                 updated_by = EXCLUDED.updated_by,
                 snapshot_at = NOW()`,
              [newId, product.id, product.sku, matchedBranch.id, nextAvailable, nextCommitted, nextOnOrder, ctx.uid],
            );
          }
          await client.query(
            `INSERT INTO inventory_movements (
               id, product_id, sku, branch_id, movement_type, qty_before, qty_delta, qty_after,
               transaction_date, reason, notes, actor_uid, actor_email
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
            [
              movement.id,
              movement.productId,
              movement.sku,
              movement.branchId,
              movement.movementType,
              movement.qtyBefore,
              movement.qtyDelta,
              movement.qtyAfter,
              movement.transactionDate,
              movement.reason,
              movement.notes ?? null,
              movement.actorUid,
              movement.actorEmail ?? null,
            ],
          );
          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK').catch(() => {});
          throw err;
        } finally {
          client.release();
        }
      } else {
        upsertLocalStockOverride(source, {
          sku: product.sku,
          productId: product.id,
          branchId: matchedBranch.id,
          availableQty: nextAvailable,
          committedQty: nextCommitted,
          onOrderQty: nextOnOrder,
          soldQty: currentInv?.soldQty ?? 0,
          updatedBy: ctx.uid,
          updatedAt: now,
        });
      }

      if (!isPostgresSource(source)) {
        writeRecord(movementsPath(source), [movement, ...readMovements(source)]);
      }

      res.status(200).json({
        sku: product.sku,
        productName: product.name,
        branchId: matchedBranch.id,
        availableQty: nextAvailable,
        committedQty: nextCommitted,
        onOrderQty: nextOnOrder,
        movement,
      });
    } catch {
      res.status(500).json({ error: 'Could not update stock right now.' });
    }
  });

  // 8. Demo Invoices (with quotation linkage, partial invoicing, deduplication, serial unit transition, & dual warranties)
  app.get('/api/catalog/demo-invoices', auth, async (req: AuthRequest, res) => {
    const ctx = req.authContext;
    if (!ctx?.active) {
      res.status(403).json({ error: 'Active session required.' });
      return;
    }
    const quoteDraftId = typeof req.query.quotationDraftId === 'string' ? req.query.quotationDraftId.trim() : '';
    try {
      const source = resolve();
      const invoices = readDemoInvoices(source).filter((inv) => {
        if (!isBranchAuthorized(ctx, inv.branchId)) return false;
        if (quoteDraftId && inv.quotationDraftId !== quoteDraftId) return false;
        return true;
      });
      res.status(200).json({ invoices });
    } catch {
      res.status(500).json({ error: 'Could not load demo invoices.' });
    }
  });

  app.post('/api/catalog/demo-invoices', auth, async (req: AuthRequest, res) => {
    const ctx = req.authContext;
    const canManage =
      Boolean(ctx?.active && ctx?.permissions.manageAssetsAndService) &&
      (!ctx?.allowedAgents || ctx.allowedAgents.includes('assets'));
    if (!ctx || !canManage) {
      res.status(403).json({ error: 'Warranty and service management access required.' });
      return;
    }

    const body = req.body ?? {};
    const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    const customerId = text(body.customerId);
    const customCustomerName = text(body.customerName);
    const invoiceDate = text(body.invoiceDate) || new Date().toISOString().slice(0, 10);
    const location = text(body.location) || 'Customer site';
    const notes = text(body.notes).slice(0, 500);
    const quotationDraftId = text(body.quotationDraftId) || undefined;
    const sourceReference = text(body.sourceReference).slice(0, 100) || undefined;
    const idempotencyKey = text(body.idempotencyKey).slice(0, 120) || undefined;
    const requestedInvoiceNumber = text(body.invoiceNumber).slice(0, 80) || undefined;
    const branchId = normalizeDepartmentId(text(body.branchId) || ctx.branchId);
    const rawLines: unknown[] = Array.isArray(body.lines) ? body.lines : [];

    if (!isBranchAuthorized(ctx, branchId)) {
      res.status(403).json({ error: 'Choose your authorized department group.' });
      return;
    }
    if (!isValidIsoDate(invoiceDate)) {
      res.status(400).json({ error: 'Enter a valid confirmed invoice date (YYYY-MM-DD).' });
      return;
    }
    if (rawLines.length === 0) {
      res.status(400).json({ error: 'Add at least one product line to the demo invoice.' });
      return;
    }
    if (rawLines.length > 40) {
      res.status(400).json({ error: 'Maximum 40 product lines per demo invoice.' });
      return;
    }

    try {
      const source = resolve();
      const data = await source.loadDomainDataset(ctx);
      if (!data.branches.some((b) => normalizeDepartmentId(b.id) === branchId)) {
        res.status(400).json({ error: 'Unknown department group.' });
        return;
      }

      const existingInvoices = readDemoInvoices(source);
      // Deduplicate by stable idempotencyKey or explicit invoiceNumber (no duplicate invoices/warranties!)
      const duplicate = existingInvoices.find(
        (inv) =>
          (idempotencyKey && inv.idempotencyKey === idempotencyKey) ||
          (requestedInvoiceNumber && inv.invoiceNumber.toLowerCase() === requestedInvoiceNumber.toLowerCase()),
      );
      if (duplicate) {
        res.status(200).json({
          invoice: duplicate,
          warrantiesCreated: 0,
          duplicate: true,
          message: `Invoice ${duplicate.invoiceNumber} already exists; duplicate warranty records were prevented.`,
        });
        return;
      }

      const customer = data.customers.find((c) => c.id === customerId);
      const resolvedCustomerName = customer ? customer.name : customCustomerName;
      if (!resolvedCustomerName || resolvedCustomerName.length > 160) {
        res.status(400).json({ error: 'Select a customer or enter a customer name.' });
        return;
      }

      const existingWarranties = readWarranties(source);
      const existingSerialUnits = [...readSerials(source)];
      const existingMovements = [...readMovements(source)];
      const serialIndexByUpper = new Map<string, number>();
      existingSerialUnits.forEach((u, idx) => serialIndexByUpper.set(u.serialNumber.trim().toUpperCase(), idx));

      const invoiceId = `dinv_${randomUUID().slice(0, 8)}`;
      const seqNum = String(existingInvoices.length + 1).padStart(4, '0');
      const invoiceNumber = requestedInvoiceNumber || `DEMO-INV-${invoiceDate.slice(0, 4)}-${seqNum}`;
      const now = new Date().toISOString();

      const invoiceLines: DemoInvoiceLineRecord[] = [];
      const newAssets: Asset[] = [];
      const newMovements: InventoryMovementRecord[] = [];
      let serialsChanged = false;
      let totalAmount = 0;

      for (let i = 0; i < rawLines.length; i += 1) {
        const raw = (rawLines[i] ?? {}) as Record<string, unknown>;
        const productId = text(raw.productId);
        const product = data.products.find((p) => p.id === productId);
        if (!product) {
          res.status(400).json({ error: `Line ${i + 1}: Select a valid product.` });
          return;
        }
        const qtyRaw = Number(raw.quantity);
        const quantity = Number.isFinite(qtyRaw) && qtyRaw >= 1 ? Math.min(500, Math.round(qtyRaw)) : 1;
        const unitPriceRaw = Number(raw.unitPrice);
        const unitPrice =
          Number.isFinite(unitPriceRaw) && unitPriceRaw >= 0 && unitPriceRaw <= 1e10
            ? unitPriceRaw
            : product.sellingPrice;

        const mfrDefault = product.manufacturerWarrantyMonths ?? product.warrantyMonths ?? 0;
        const mfrRaw =
          raw.manufacturerWarrantyMonths !== undefined && raw.manufacturerWarrantyMonths !== ''
            ? Number(raw.manufacturerWarrantyMonths)
            : mfrDefault;
        const manufacturerWarrantyMonths =
          Number.isInteger(mfrRaw) && mfrRaw >= 0 && mfrRaw <= 600 ? mfrRaw : 0;

        const coDefault =
          product.companyWarrantyMonths !== undefined ? product.companyWarrantyMonths : 12;
        const coRaw =
          raw.companyWarrantyMonths !== undefined && raw.companyWarrantyMonths !== ''
            ? Number(raw.companyWarrantyMonths)
            : coDefault;
        const companyWarrantyMonths =
          Number.isInteger(coRaw) && coRaw >= 0 && coRaw <= 600 ? coRaw : 0;

        const providedSerials = [
          ...parseSerialNumbers(raw.serialNumber),
          ...parseSerialNumbers(raw.serialNumbers),
        ];
        const serialNumbers = Array.from(new Set(providedSerials));

        const invRecord = data.inventory.find(
          (inv) =>
            inv.sku.trim().toUpperCase() === product.sku.trim().toUpperCase() &&
            normalizeDepartmentId(inv.branchId) === branchId,
        );

        // Validate any supplied serial unit ownership & status
        let matchedUnit: InventorySerialUnit | undefined;
        for (const sn of serialNumbers) {
          const idx = serialIndexByUpper.get(sn);
          if (idx !== undefined) {
            const unit = existingSerialUnits[idx];
            if (unit.productId !== product.id && unit.sku.toUpperCase() !== product.sku.toUpperCase()) {
              res.status(409).json({
                error: `Line ${i + 1}: Serial "${sn}" belongs to ${unit.sku}, not ${product.sku}.`,
              });
              return;
            }
            if (unit.status === 'sold') {
              res.status(409).json({
                error: `Line ${i + 1}: Serial "${sn}" is already marked as sold.`,
              });
              return;
            }
            if (!matchedUnit) matchedUnit = unit;
          }
        }

        // Manufacturer warranty NEVER restarts on invoiceDate!
        // Uses ONLY recorded serial unit / supplier receipt / explicit input start date.
        const explicitMfrStart = text(raw.manufacturerWarrantyStart);
        const recordedMfrStart =
          (explicitMfrStart && isValidIsoDate(explicitMfrStart) ? explicitMfrStart : undefined) ||
          matchedUnit?.manufacturerWarrantyStart ||
          invRecord?.manufacturerWarrantyStart ||
          undefined;
        const recordedMfrExpiry =
          matchedUnit?.manufacturerWarrantyExpiry ||
          invRecord?.manufacturerWarrantyExpiry ||
          undefined;

        const dual = computeDualWarrantyDates({
          invoiceDate,
          manufacturerWarrantyStart: recordedMfrStart,
          manufacturerWarrantyExpiry: recordedMfrExpiry,
          manufacturerWarrantyMonths,
          companyWarrantyMonths,
        });

        const effectiveSerials =
          serialNumbers.length > 0
            ? serialNumbers
            : [`${product.sku.replace(/[^A-Z0-9]/g, '').slice(0, 10)}-${seqNum}-${i + 1}`];

        const lineId = `dinvl_${i + 1}_${randomUUID().slice(0, 6)}`;
        const lineAssetIds: string[] = [];

        // Create one warranty asset record per serial (deduplicated by invoiceId + lineId + serialNumber)
        for (const sn of effectiveSerials) {
          const existingSameWarranty = existingWarranties.find(
            (w) =>
              w.invoiceId === invoiceId &&
              w.invoiceLineId === lineId &&
              w.serialNumber.trim().toUpperCase() === sn,
          );
          if (existingSameWarranty) {
            lineAssetIds.push(existingSameWarranty.id);
            continue;
          }

          const unitIdx = serialIndexByUpper.get(sn);
          const unitForSn = unitIdx !== undefined ? existingSerialUnits[unitIdx] : undefined;
          const unitDual = unitForSn
            ? computeDualWarrantyDates({
                invoiceDate,
                manufacturerWarrantyStart:
                  unitForSn.manufacturerWarrantyStart || recordedMfrStart,
                manufacturerWarrantyExpiry:
                  unitForSn.manufacturerWarrantyExpiry || recordedMfrExpiry,
                manufacturerWarrantyMonths:
                  unitForSn.manufacturerWarrantyMonths ?? manufacturerWarrantyMonths,
                companyWarrantyMonths,
              })
            : dual;

          const assetId = `war_${randomUUID()}`;
          lineAssetIds.push(assetId);
          newAssets.push({
            id: assetId,
            assetTag: `${invoiceNumber}-${i + 1}`,
            serialNumber: sn,
            productId: product.id,
            sku: product.sku,
            brand: product.brand,
            model: product.name,
            customerId: customer?.id || '',
            customerName: resolvedCustomerName,
            branchId,
            installationLocation: location,
            installationDate: invoiceDate,
            warrantyStart: unitDual.companyWarrantyStart || unitDual.manufacturerWarrantyStart || '',
            warrantyExpiry: unitDual.effectiveExpiry || '',
            manufacturerWarrantyMonths: unitDual.manufacturerWarrantyMonths,
            ...(unitDual.manufacturerWarrantyStart
              ? { manufacturerWarrantyStart: unitDual.manufacturerWarrantyStart }
              : {}),
            ...(unitDual.manufacturerWarrantyExpiry
              ? { manufacturerWarrantyExpiry: unitDual.manufacturerWarrantyExpiry }
              : {}),
            ...(unitDual.companyWarrantyMonths > 0
              ? { companyWarrantyMonths: unitDual.companyWarrantyMonths }
              : {}),
            ...(unitDual.companyWarrantyStart
              ? { companyWarrantyStart: unitDual.companyWarrantyStart }
              : {}),
            ...(unitDual.companyWarrantyExpiry
              ? { companyWarrantyExpiry: unitDual.companyWarrantyExpiry }
              : {}),
            customerWarrantyStatus: unitDual.customerWarrantyStatus,
            invoiceId,
            invoiceNumber,
            invoiceDate,
            invoiceLineId: lineId,
            status: 'Active',
            createdByUid: ctx.uid,
          });

          if (unitIdx !== undefined) {
            existingSerialUnits[unitIdx] = {
              ...existingSerialUnits[unitIdx],
              status: 'sold',
              soldInvoiceId: invoiceId,
              soldCustomerId: customer?.id || undefined,
              updatedAt: now,
            };
            serialsChanged = true;
          }
        }

        // Update inventory balance & record auditable sale-out movement if stock row exists
        if (invRecord) {
          const nextAvail = Math.max(0, invRecord.availableQty - quantity);
          const nextSold = (invRecord.soldQty ?? 0) + quantity;
          const movId = `mov_${randomUUID()}`;
          newMovements.push({
            id: movId,
            productId: product.id,
            sku: product.sku,
            productName: product.name,
            branchId,
            movementType: 'sale-out',
            qtyBefore: invRecord.availableQty,
            qtyDelta: nextAvail - invRecord.availableQty,
            qtyAfter: nextAvail,
            serialNumbers: effectiveSerials,
            stockReference: invoiceNumber,
            transactionDate: invoiceDate,
            reason: `Demo invoice issued (${invoiceNumber}) — not a legal tax invoice`,
            actorUid: ctx.uid,
            actorEmail: ctx.email,
            createdAt: now,
          });
          upsertLocalStockOverride(source, {
            sku: product.sku,
            productId: product.id,
            branchId,
            warehouseLocation: invRecord.warehouseLocation,
            availableQty: nextAvail,
            committedQty: invRecord.committedQty,
            onOrderQty: invRecord.onOrderQty,
            soldQty: nextSold,
            manufacturerWarrantyStart: invRecord.manufacturerWarrantyStart,
            manufacturerWarrantyExpiry: invRecord.manufacturerWarrantyExpiry,
            updatedBy: ctx.uid,
            updatedAt: now,
          });
        }

        const lineTotal = Math.round(quantity * unitPrice * 100) / 100;
        totalAmount += lineTotal;

        invoiceLines.push({
          id: lineId,
          productId: product.id,
          sku: product.sku,
          brand: product.brand,
          productName: product.name,
          quantity,
          unitPrice,
          lineTotal,
          serialNumber: effectiveSerials.join(', '),
          serialNumbers: effectiveSerials,
          manufacturerWarrantyMonths: dual.manufacturerWarrantyMonths,
          ...(dual.manufacturerWarrantyStart
            ? { manufacturerWarrantyStart: dual.manufacturerWarrantyStart }
            : {}),
          ...(dual.manufacturerWarrantyExpiry
            ? { manufacturerWarrantyExpiry: dual.manufacturerWarrantyExpiry }
            : {}),
          manufacturerWarrantyStatus: dual.manufacturerWarrantyStatus,
          companyWarrantyMonths: dual.companyWarrantyMonths,
          ...(dual.companyWarrantyStart ? { companyWarrantyStart: dual.companyWarrantyStart } : {}),
          ...(dual.companyWarrantyExpiry ? { companyWarrantyExpiry: dual.companyWarrantyExpiry } : {}),
          customerWarrantyStatus: dual.customerWarrantyStatus,
          warrantyAssetId: lineAssetIds[0] || '',
          warrantyAssetIds: lineAssetIds,
        });
      }

      const invoice: DemoInvoiceRecord = {
        id: invoiceId,
        invoiceNumber,
        ...(sourceReference ? { sourceReference } : {}),
        ...(idempotencyKey ? { idempotencyKey } : {}),
        ...(quotationDraftId ? { quotationDraftId } : {}),
        isDemo: true,
        status: 'Issued (Demo)',
        customerId: customer?.id || '',
        customerName: resolvedCustomerName,
        branchId,
        invoiceDate,
        location,
        ...(notes ? { notes } : {}),
        totalAmount: Math.round(totalAmount * 100) / 100,
        lines: invoiceLines,
        createdByUid: ctx.uid,
        createdAt: now,
      };

      writeRecord(warrantiesPath(source), [...newAssets, ...existingWarranties]);
      writeRecord(demoInvoicesPath(source), [invoice, ...existingInvoices]);
      if (serialsChanged) {
        writeRecord(serialsPath(source), existingSerialUnits);
      }
      if (newMovements.length > 0) {
        writeRecord(movementsPath(source), [...newMovements, ...existingMovements]);
      }

      res.status(201).json({ invoice, warrantiesCreated: newAssets.length });
    } catch {
      res.status(500).json({ error: 'Could not create demo invoice right now.' });
    }
  });
}
