import { randomUUID, createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Express, RequestHandler } from 'express';
import {
  PRODUCT_CATEGORIES,
  type Asset,
  type AuthContext,
  type InventoryItem,
  type Product,
} from '../types/enterprise.ts';
import { normalizeDepartmentId } from '../lib/departments.ts';
import { isBranchAuthorized, type AuthRequest } from './authMiddleware.ts';
import type { DomainDataSource } from './domainDataSource.ts';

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

type Entry = { product: Product; stock: InventoryItem };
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

export function withLocalCatalog(source: DomainDataSource): DomainDataSource {
  const load = async (ctx: AuthContext) => {
      const base = await source.loadDomainDataset(ctx);
      const existing = new Set(base.products.map(p => p.sku.trim().toUpperCase()));
      const entries = readCatalog(source)
        .map(({ product, stock }) => {
          const deptId = normalizeDepartmentId(stock.branchId);
          return {
            product: { ...product, localBranchId: normalizeDepartmentId(product.localBranchId || deptId) },
            stock: { ...stock, branchId: deptId },
          };
        })
        .filter(({ product, stock }) =>
          !existing.has(product.sku) && isBranchAuthorized(ctx, stock.branchId) &&
          base.branches.some(branch => normalizeDepartmentId(branch.id) === stock.branchId));
      const existingAssetIds = new Set(base.assets.map((a) => a.id));
      const localAssets = readWarranties(source)
        .map((asset) => ({ ...asset, branchId: normalizeDepartmentId(asset.branchId) }))
        .filter(
          (asset) =>
            !existingAssetIds.has(asset.id) &&
            isBranchAuthorized(ctx, asset.branchId) &&
            base.branches.some((branch) => normalizeDepartmentId(branch.id) === asset.branchId),
        );
      return {
        ...base,
        products: [...entries.map(e => e.product), ...base.products],
        inventory: [...entries.map(e => e.stock), ...base.inventory],
        assets: [...localAssets, ...base.assets],
      };
  };
  // Keep diagnostics and the original connector instance available.
  return new Proxy(source, {
    get(target, key) {
      if (key === 'loadDomainDataset') return load;
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

function allowed(ctx: AuthContext) {
  return ctx.active && ctx.permissions.manageInventory &&
    (!ctx.allowedAgents || (ctx.allowedAgents.includes('product') && ctx.allowedAgents.includes('inventory')));
}

export function registerCatalog(app: Express, auth: RequestHandler, resolve: () => DomainDataSource) {
  app.post('/api/catalog/products', auth, async (req: AuthRequest, res) => {
    const ctx = req.authContext;
    if (!ctx || !allowed(ctx)) {
      res.status(403).json({ error: 'Product and inventory management access required.' });
      return;
    }
    const body = req.body ?? {};
    const text = (key: string) => typeof body[key] === 'string' ? body[key].trim() : '';
    const sku = text('sku').toUpperCase();
    const branchId = normalizeDepartmentId(text('branchId') || ctx.branchId);
    const { category, quantity, sellingPrice, costPrice } = body;
    const rawMfrWarranty =
      body.manufacturerWarrantyMonths !== undefined && body.manufacturerWarrantyMonths !== ''
        ? body.manufacturerWarrantyMonths
        : body.warrantyMonths;
    const manufacturerWarrantyMonths = rawMfrWarranty === undefined || rawMfrWarranty === '' ? 0 : Number(rawMfrWarranty);
    const rawCompanyWarranty = body.companyWarrantyMonths;
    const hasCompanyWarranty = rawCompanyWarranty !== undefined && rawCompanyWarranty !== null && rawCompanyWarranty !== '';
    const companyWarrantyMonths = hasCompanyWarranty ? Number(rawCompanyWarranty) : 0;
    const warrantyMonths = manufacturerWarrantyMonths;
    const money = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1e10;
    if (!isBranchAuthorized(ctx, branchId)) {
      res.status(403).json({ error: 'Choose your authorized department group.' });
      return;
    }
    if (!/^[A-Z0-9][A-Z0-9._/-]{0,63}$/.test(sku) || !text('name') ||
        ['name','brand','model'].some(key => text(key).length > 120) || text('specsSummary').length > 1000 ||
        !PRODUCT_CATEGORIES.includes(category) || !Number.isSafeInteger(quantity) || quantity < 0 || quantity > 1e8 ||
        !Number.isInteger(manufacturerWarrantyMonths) || manufacturerWarrantyMonths < 0 || manufacturerWarrantyMonths > 600 ||
        !Number.isInteger(companyWarrantyMonths) || companyWarrantyMonths < 0 || companyWarrantyMonths > 600 ||
        !money(sellingPrice) || sellingPrice <= 0 || (costPrice !== undefined && (!ctx.permissions.viewCostsAndMargins || !money(costPrice)))) {
      res.status(400).json({ error: 'Check the product code, name, category, prices, stock, and warranty terms.' });
      return;
    }
    try {
      const source = resolve();
      const data = await source.loadDomainDataset(ctx);
      if (!data.branches.some(b => normalizeDepartmentId(b.id) === branchId)) {
        res.status(400).json({ error: 'Unknown department group.' });
        return;
      }
      // Keep duplicate detection and the single product/stock write together after the last await.
      const entries = readCatalog(source);
      if (data.products.some(p => p.sku.trim().toUpperCase() === sku) || entries.some(e => e.product.sku === sku)) {
        res.status(409).json({ error: 'This product code already exists.' });
        return;
      }
      const id = 'prod_local_' + randomUUID();
      const product: Product = {
        id, sku, name: text('name'), brand: text('brand'), model: text('model') || sku,
        category, sellingPrice, costUnknown: costPrice === undefined, costPrice: costPrice ?? 0, maxDiscountPct: 0,
        warrantyMonths,
        manufacturerWarrantyMonths,
        ...(companyWarrantyMonths > 0 ? { companyWarrantyMonths } : {}),
        active: true, lifecycleStatus: 'Active', supplierName: '', specsSummary: text('specsSummary'),
        localBranchId: branchId,
        provenance: { source: 'amu-local', label: 'Department catalogue',
          isSynthetic: data.provenance.isSynthetic, authoritativeForBusinessOps: false },
      };
      const stock: InventoryItem = { id: 'stock_' + id, productId: id, sku, branchId,
        availableQty: quantity, committedQty: 0, onOrderQty: 0, updatedBy: ctx.uid };
      writeRecord(catalogPath(source), [{ product, stock }, ...entries]);
      res.status(201).json({ id, sku, branchId });
    } catch {
      res.status(500).json({ error: 'Could not save this product. Check the catalogue connection and storage.' });
    }
  });

  app.post('/api/catalog/products/import', auth, async (req: AuthRequest, res) => {
    const ctx = req.authContext;
    if (!ctx || !allowed(ctx)) {
      res.status(403).json({ error: 'Product and inventory management access required.' });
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
        const str = (k: string) => (typeof r[k] === 'string' ? (r[k] as string).trim() : r[k] != null ? String(r[k]).trim() : '');
        const sku = str('sku').toUpperCase().replace(/\s+/g, '-');
        const name = str('name');
        const brand = str('brand').slice(0, 120);
        const model = (str('model') || sku).slice(0, 120);
        const specsSummary = str('specsSummary').slice(0, 1000);
        const category = matchCategory(str('category'));

        const sellingPrice = Number(String(r.sellingPrice ?? '').replace(/[^0-9.-]/g, ''));
        const rawCost = str('costPrice');
        const parsedCost = rawCost !== '' ? Number(rawCost.replace(/[^0-9.-]/g, '')) : undefined;
        const rawQty = str('quantity');
        const quantity = rawQty !== '' ? Math.round(Number(rawQty.replace(/[^0-9.-]/g, ''))) : 0;
        const rawMfrWarranty = str('manufacturerWarrantyMonths') || str('warrantyMonths');
        const warrantyMonths = rawMfrWarranty !== '' ? Math.round(Number(rawMfrWarranty.replace(/[^0-9.-]/g, ''))) : 12;
        const rawCompanyWarranty = str('companyWarrantyMonths');
        const companyWarrantyMonths = rawCompanyWarranty !== '' ? Math.round(Number(rawCompanyWarranty.replace(/[^0-9.-]/g, ''))) : 0;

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
        if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 1e8) {
          errors.push({ row: rowNum, sku, reason: 'Quantity must be 0 or greater.' });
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
        if (parsedCost !== undefined && (!money(parsedCost))) {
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
                brand: brand || existing.product.brand,
                model: model || existing.product.model,
                category,
                sellingPrice,
                ...(safeCost !== undefined ? { costPrice: safeCost, costUnknown: false } : {}),
                warrantyMonths,
                manufacturerWarrantyMonths: warrantyMonths,
                companyWarrantyMonths: companyWarrantyMonths > 0 ? companyWarrantyMonths : existing.product.companyWarrantyMonths,
                specsSummary: specsSummary || existing.product.specsSummary,
              },
              stock: {
                ...existing.stock,
                branchId,
                availableQty: quantity,
                updatedBy: ctx.uid,
              },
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
            label: 'Department catalogue',
            isSynthetic: data.provenance.isSynthetic,
            authoritativeForBusinessOps: false,
          },
        };
        const stock: InventoryItem = {
          id: 'stock_' + id,
          productId: id,
          sku,
          branchId,
          availableQty: quantity,
          committedQty: 0,
          onOrderQty: 0,
          updatedBy: ctx.uid,
        };
        nextEntries.unshift({ product, stock });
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
        errors: errors.slice(0, 50),
        importedSkus: importedSkus.slice(0, 50),
      });
    } catch {
      res.status(500).json({ error: 'Could not import products right now. Check the file format and try again.' });
    }
  });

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
    const purchaseDate = text('purchaseDate');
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
      !/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate) ||
      !Number.isInteger(manufacturerWarrantyMonths) ||
      manufacturerWarrantyMonths < 0 ||
      manufacturerWarrantyMonths > 600 ||
      !Number.isInteger(companyWarrantyMonths) ||
      companyWarrantyMonths < 0 ||
      companyWarrantyMonths > 600 ||
      location.length > 160
    ) {
      res.status(400).json({
        error: 'Check the serial number, purchase date (YYYY-MM-DD), warranty lengths (months), and location.',
      });
      return;
    }

    const start = new Date(`${purchaseDate}T00:00:00Z`);
    if (Number.isNaN(start.getTime())) {
      res.status(400).json({ error: 'Enter a valid purchase date.' });
      return;
    }
    const addMonthsIso = (months: number) => {
      const d = new Date(start.getTime());
      d.setUTCMonth(d.getUTCMonth() + months);
      return d.toISOString().slice(0, 10);
    };
    const manufacturerWarrantyExpiry = manufacturerWarrantyMonths > 0 ? addMonthsIso(manufacturerWarrantyMonths) : '';
    const companyWarrantyExpiry = companyWarrantyMonths > 0 ? addMonthsIso(companyWarrantyMonths) : '';
    const warrantyExpiry =
      companyWarrantyExpiry && (!manufacturerWarrantyExpiry || companyWarrantyExpiry > manufacturerWarrantyExpiry)
        ? companyWarrantyExpiry
        : manufacturerWarrantyExpiry || addMonthsIso(0);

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
      const duplicateSerial = [...existing, ...data.assets].some(
        (a) => a.serialNumber.trim().toUpperCase() === serialNumber,
      );
      if (duplicateSerial) {
        res.status(409).json({ error: 'A warranty record with this serial number already exists.' });
        return;
      }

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
        installationDate: purchaseDate,
        warrantyStart: purchaseDate,
        warrantyExpiry,
        manufacturerWarrantyMonths,
        ...(manufacturerWarrantyMonths > 0
          ? { manufacturerWarrantyStart: purchaseDate, manufacturerWarrantyExpiry }
          : {}),
        ...(companyWarrantyMonths > 0
          ? {
              companyWarrantyMonths,
              companyWarrantyStart: purchaseDate,
              companyWarrantyExpiry,
            }
          : {}),
        status: 'Active',
        createdByUid: ctx.uid,
      };
      writeRecord(warrantiesPath(source), [asset, ...existing]);
      res.status(201).json({ asset });
    } catch {
      res.status(500).json({ error: 'Could not save this warranty record.' });
    }
  });
}
