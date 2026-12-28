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
      const entries = readCatalog(source).filter(({ product, stock }) =>
        !existing.has(product.sku) && isBranchAuthorized(ctx, stock.branchId) &&
        base.branches.some(branch => branch.id === stock.branchId));
      const existingAssetIds = new Set(base.assets.map((a) => a.id));
      const localAssets = readWarranties(source).filter(
        (asset) =>
          !existingAssetIds.has(asset.id) &&
          isBranchAuthorized(ctx, asset.branchId) &&
          base.branches.some((branch) => branch.id === asset.branchId),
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
    const branchId = text('branchId');
    const { category, quantity, warrantyMonths, sellingPrice, costPrice } = body;
    const money = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1e10;
    if (!isBranchAuthorized(ctx, branchId)) {
      res.status(403).json({ error: 'Choose an authorized branch.' });
      return;
    }
    if (!/^[A-Z0-9][A-Z0-9._/-]{0,63}$/.test(sku) || !text('name') ||
        ['name','brand','model'].some(key => text(key).length > 120) || text('specsSummary').length > 1000 ||
        !PRODUCT_CATEGORIES.includes(category) || !Number.isSafeInteger(quantity) || quantity < 0 || quantity > 1e8 ||
        !Number.isInteger(warrantyMonths) || warrantyMonths < 0 || warrantyMonths > 600 ||
        !money(sellingPrice) || sellingPrice <= 0 || (costPrice !== undefined && (!ctx.permissions.viewCostsAndMargins || !money(costPrice)))) {
      res.status(400).json({ error: 'Check the product code, name, category, prices, stock and warranty.' });
      return;
    }
    try {
      const source = resolve();
      const data = await source.loadDomainDataset(ctx);
      if (!data.branches.some(b => b.id === branchId)) {
        res.status(400).json({ error: 'Unknown branch.' });
        return;
      }
      // Keep duplicate detection and the single product/stock write together after the last await.
      const entries = readCatalog(source);
      if (data.products.some(p => p.sku.trim().toUpperCase() === sku) || entries.some(e => e.product.sku === sku)) {
        res.status(409).json({ error: 'This product code already exists.' });
        return;
      }
      const id = 'amu_' + randomUUID();
      const product: Product = {
        id, sku, name: text('name'), brand: text('brand'), model: text('model') || sku,
        category, sellingPrice, costUnknown: costPrice === undefined, costPrice: costPrice ?? 0, maxDiscountPct: 0, warrantyMonths,
        active: true, lifecycleStatus: 'Active', supplierName: '', specsSummary: text('specsSummary'),
        localBranchId: branchId,
        provenance: { source: 'amu-local', label: 'AMU local catalogue',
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
    const branchId = text('branchId');
    const warrantyMonths = Number(body.warrantyMonths);

    if (!isBranchAuthorized(ctx, branchId)) {
      res.status(403).json({ error: 'Choose an authorized branch.' });
      return;
    }
    if (
      !serialNumber ||
      serialNumber.length > 80 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate) ||
      !Number.isInteger(warrantyMonths) ||
      warrantyMonths < 0 ||
      warrantyMonths > 600 ||
      location.length > 160
    ) {
      res.status(400).json({
        error: 'Check the serial number, purchase date (YYYY-MM-DD), warranty length (months), and location.',
      });
      return;
    }

    const start = new Date(`${purchaseDate}T00:00:00Z`);
    if (Number.isNaN(start.getTime())) {
      res.status(400).json({ error: 'Enter a valid purchase date.' });
      return;
    }
    const expiry = new Date(start.getTime());
    expiry.setUTCMonth(expiry.getUTCMonth() + warrantyMonths);
    const warrantyExpiry = expiry.toISOString().slice(0, 10);

    try {
      const source = resolve();
      const data = await source.loadDomainDataset(ctx);
      if (!data.branches.some((b) => b.id === branchId)) {
        res.status(400).json({ error: 'Unknown branch.' });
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
