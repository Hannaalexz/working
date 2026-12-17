import dotenv from 'dotenv';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  analyzeInventoryItem,
  runProductDemandForecast,
  type ForecastAlgorithm,
  type ForecastHorizon,
} from './src/engines/forecasting.ts';
import { calculateQuotationDeterministic } from './src/engines/pricingAndAssets.ts';
import {
  AiConfigError,
  generateExecutiveBriefing,
  generatePersonalizedOutreach,
  runEnterpriseAssistantChat,
  type AiInteractionClient,
} from './src/server/aiGateway.ts';
import {
  BranchAccessDeniedError,
  defaultDomainDataSource,
  filterDatasetByBranchScope,
  filterInventoryHealthForPermissions,
  filterPricingResultForPermissions,
  filterWorkspaceDataset,
  type DomainDataSource,
} from './src/server/domainDataSource.ts';
import { OdooConnectionError } from './src/server/odooClient.ts';
import { OdooConfigError, sanitizeOdooErrorText } from './src/server/odooConfig.ts';
import {
  buildIntegrationDiagnostics,
  createConfiguredDomainDataSource,
} from './src/server/odooDataSource.ts';
import {
  isBranchAuthorized,
  recordBranchDenialAudit,
  requireAnyPermission,
  requireAuth,
  requirePermission,
  type AuthRequest,
} from './src/server/authMiddleware.ts';

dotenv.config();

function findUnexpectedFields(body: Record<string, unknown>, allowedKeys: readonly string[]): string[] {
  const allowed = new Set(allowedKeys);
  return Object.keys(body).filter((key) => !allowed.has(key));
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

export function registerAuthAndWorkspaceRoutes(
  app: express.Express,
  deps: {
    authMiddleware?: express.RequestHandler;
    dataSource?: DomainDataSource;
  } = {},
) {
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const resolveDataSource = (): DomainDataSource =>
    deps.dataSource ?? createConfiguredDomainDataSource(defaultDomainDataSource);

  app.get('/api/auth/me', authMiddleware, (req: AuthRequest, res) => {
    if (!req.authContext) {
      res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
      return;
    }
    res.json({ authContext: req.authContext });
  });

  app.get('/api/workspace', authMiddleware, async (req: AuthRequest, res) => {
    try {
      if (!req.authContext) {
        res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
        return;
      }
      const rawBranch = req.query.branchId;
      if (rawBranch !== undefined && typeof rawBranch !== 'string') {
        res.status(400).json({ error: 'branchId query parameter must be a string.' });
        return;
      }
      const requestedBranchId = typeof rawBranch === 'string' && rawBranch.trim() ? rawBranch.trim() : undefined;
      if (requestedBranchId && !isBranchAuthorized(req.authContext, requestedBranchId)) {
        recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, requestedBranchId);
        res.status(403).json({
          error: `Forbidden: Branch '${requestedBranchId}' is outside your authorized branch scope.`,
        });
        return;
      }

      const activeSource = resolveDataSource();
      const dataset = await activeSource.loadDomainDataset(req.authContext);
      const scoped = filterDatasetByBranchScope(dataset, req.authContext, requestedBranchId);
      const filtered = filterWorkspaceDataset(scoped, req.authContext);
      res.json(filtered);
    } catch (error) {
      if (error instanceof BranchAccessDeniedError) {
        res.status(403).json({ error: error.message });
        return;
      }
      if (error instanceof OdooConnectionError || error instanceof OdooConfigError) {
        res.status(error.statusCode || 503).json({
          error: sanitizeOdooErrorText(error.message),
          code: error.code,
          mode: 'odoo-readonly',
        });
        return;
      }
      console.error('Failed to load filtered workspace data:', error);
      res.status(500).json({ error: 'Failed to load authorized workspace data.' });
    }
  });

  app.get(
    '/api/integrations/health',
    authMiddleware,
    requirePermission('manageUsersAndIntegrations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const probe = req.query.probe === 'true';
        const activeSource = resolveDataSource();
        const diagnostics = await buildIntegrationDiagnostics(activeSource, { probe });
        res.json(diagnostics);
      } catch (error) {
        if (error instanceof OdooConfigError || error instanceof OdooConnectionError) {
          res.status(error.statusCode || 503).json({
            error: sanitizeOdooErrorText(error.message),
            code: error.code,
          });
          return;
        }
        console.error('Failed to run integration diagnostics:', error);
        res.status(500).json({ error: 'Failed to inspect integration diagnostics.' });
      }
    },
  );
}

export function registerSecuredApiRoutes(
  app: express.Express,
  deps: {
    authMiddleware?: express.RequestHandler;
    dataSource?: DomainDataSource;
    aiLimiter?: express.RequestHandler;
    aiClientOverride?: AiInteractionClient;
  } = {},
) {
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const resolveDataSource = (): DomainDataSource =>
    deps.dataSource ?? createConfiguredDomainDataSource(defaultDomainDataSource);
  const aiLimiterMiddleware: express.RequestHandler =
    deps.aiLimiter ?? ((_req, _res, next) => next());

  app.post(
    '/api/analytics/forecast',
    authMiddleware,
    requireAnyPermission(
      'manageInventory',
      'approvePurchaseOrders',
      'createQuotations',
      'approveQuotations',
    ),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const unexpected = findUnexpectedFields(req.body, [
          'productId',
          'sku',
          'branchId',
          'horizonDays',
          'algorithm',
        ]);
        if (unexpected.length > 0) {
          res.status(400).json({
            error: `Unsupported request field(s): ${unexpected.join(', ')}. Forecasts use server-authorized records only.`,
          });
          return;
        }

        const { productId, sku, branchId, horizonDays, algorithm } = req.body;
        if (
          (typeof productId !== 'string' || !productId.trim()) &&
          (typeof sku !== 'string' || !sku.trim())
        ) {
          res.status(400).json({ error: 'Either productId or sku is required.' });
          return;
        }

        let validHorizon: ForecastHorizon = 30;
        if (horizonDays !== undefined) {
          const hNum = Number(horizonDays);
          if (![7, 30, 60, 90, 180].includes(hNum)) {
            res.status(400).json({ error: 'horizonDays must be one of 7, 30, 60, 90, or 180.' });
            return;
          }
          validHorizon = hNum as ForecastHorizon;
        }

        let validAlgorithm: ForecastAlgorithm | undefined;
        if (algorithm !== undefined) {
          if (
            typeof algorithm !== 'string' ||
            !['SES', 'SMA', 'LinearTrend', 'HoltWinters'].includes(algorithm)
          ) {
            res.status(400).json({ error: 'Invalid forecast algorithm.' });
            return;
          }
          validAlgorithm = algorithm as ForecastAlgorithm;
        }

        if (branchId !== undefined && typeof branchId !== 'string') {
          res.status(400).json({ error: 'branchId must be a string when provided.' });
          return;
        }
        const cleanBranchId = typeof branchId === 'string' && branchId.trim() ? branchId.trim() : undefined;
        if (cleanBranchId && !isBranchAuthorized(req.authContext, cleanBranchId)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, cleanBranchId);
          res.status(403).json({
            error: `Forbidden: Branch '${cleanBranchId}' is outside your authorized branch scope.`,
          });
          return;
        }

        const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
        const scopedDataset = filterDatasetByBranchScope(dataset, req.authContext, cleanBranchId);
        const targetProduct = scopedDataset.products.find(
          (p) =>
            (typeof productId === 'string' && p.id === productId.trim()) ||
            (typeof sku === 'string' && p.sku.toLowerCase() === sku.trim().toLowerCase()),
        );
        if (!targetProduct) {
          res.status(404).json({ error: 'Product not found in authorized catalog.' });
          return;
        }

        const scopedOrders = scopedDataset.salesOrders;
        const scopedInventory = scopedDataset.inventory;

        const forecast = runProductDemandForecast(
          targetProduct,
          scopedOrders,
          scopedInventory,
          validHorizon,
          validAlgorithm,
        );

        const branchHealth = scopedInventory
          .filter((i) => i.productId === targetProduct.id)
          .map((item) =>
            filterInventoryHealthForPermissions(
              analyzeInventoryItem(item, targetProduct),
              req.authContext!.permissions,
            ),
          );

        res.json({
          forecast,
          branchHealth,
          provenance: scopedDataset.provenance,
        });
      } catch (error) {
        if (error instanceof BranchAccessDeniedError) {
          res.status(403).json({ error: error.message });
          return;
        }
        if (error instanceof OdooConnectionError || error instanceof OdooConfigError) {
          res.status(error.statusCode || 503).json({
            error: sanitizeOdooErrorText(error.message),
            code: error.code,
          });
          return;
        }
        console.error('Forecast calculation failed:', error);
        res.status(500).json({ error: 'Failed to compute demand forecast.' });
      }
    },
  );

  app.post(
    '/api/pricing/calculate',
    authMiddleware,
    requireAnyPermission('createQuotations', 'approveQuotations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const unexpected = findUnexpectedFields(req.body, [
          'requestedItems',
          'branchId',
          'discountPct',
          'deliveryFee',
        ]);
        if (unexpected.length > 0) {
          res.status(400).json({
            error: `Unsupported request field(s): ${unexpected.join(', ')}. Pricing uses server-side product catalog only.`,
          });
          return;
        }

        const { requestedItems, branchId, discountPct, deliveryFee } = req.body;
        if (!Array.isArray(requestedItems) || requestedItems.length === 0 || requestedItems.length > 25) {
          res.status(400).json({ error: 'requestedItems must be a non-empty array (max 25 lines).' });
          return;
        }

        const safeDiscountPct = discountPct === undefined ? 0 : Number(discountPct);
        if (!Number.isFinite(safeDiscountPct) || safeDiscountPct < 0 || safeDiscountPct > 50) {
          res.status(400).json({ error: 'discountPct must be a number between 0 and 50.' });
          return;
        }

        const safeDeliveryFee = deliveryFee === undefined ? 0 : Number(deliveryFee);
        if (!Number.isFinite(safeDeliveryFee) || safeDeliveryFee < 0) {
          res.status(400).json({ error: 'deliveryFee must be a non-negative number.' });
          return;
        }

        if (branchId !== undefined && typeof branchId !== 'string') {
          res.status(400).json({ error: 'branchId must be a string.' });
          return;
        }

        const requestedBranch = typeof branchId === 'string' && branchId.trim() ? branchId.trim() : undefined;
        if (requestedBranch && !isBranchAuthorized(req.authContext, requestedBranch)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, requestedBranch);
          res.status(403).json({
            error: `Forbidden: Branch '${requestedBranch}' is outside your authorized branch scope.`,
          });
          return;
        }

        const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
        const targetBranch = requestedBranch || req.authContext.branchId || dataset.branches[0]?.id || 'branch_addis_hq';
        if (!isBranchAuthorized(req.authContext, targetBranch)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, targetBranch);
          res.status(403).json({
            error: `Forbidden: Branch '${targetBranch}' is outside your authorized branch scope.`,
          });
          return;
        }

        const scopedDataset = filterDatasetByBranchScope(dataset, req.authContext, targetBranch);
        const resolvedItems: Array<{ productId: string; quantity: number }> = [];

        for (const rawItem of requestedItems) {
          if (!isPlainObject(rawItem)) {
            res.status(400).json({ error: 'Each requested item must be an object.' });
            return;
          }
          const badItemFields = findUnexpectedFields(rawItem, ['productId', 'sku', 'quantity']);
          if (badItemFields.length > 0) {
            res.status(400).json({
              error: `Unsupported line item field(s): ${badItemFields.join(', ')}.`,
            });
            return;
          }
          const qty = Number(rawItem.quantity);
          if (!Number.isInteger(qty) || qty < 1 || qty > 10000) {
            res.status(400).json({ error: 'Item quantity must be an integer between 1 and 10000.' });
            return;
          }

          const prod = scopedDataset.products.find(
            (p) =>
              (typeof rawItem.productId === 'string' && p.id === rawItem.productId.trim()) ||
              (typeof rawItem.sku === 'string' &&
                p.sku.toLowerCase() === rawItem.sku.trim().toLowerCase()),
          );
          if (!prod) {
            res.status(404).json({ error: 'Requested product not found in server catalog.' });
            return;
          }
          resolvedItems.push({ productId: prod.id, quantity: qty });
        }

        const rawCalc = calculateQuotationDeterministic(
          resolvedItems,
          scopedDataset.products,
          scopedDataset.inventory,
          targetBranch,
          safeDiscountPct,
          safeDeliveryFee,
        );
        const filteredCalc = filterPricingResultForPermissions(
          rawCalc,
          req.authContext.permissions,
        );

        res.json({
          ...filteredCalc,
          advisoryOnly: true,
          officialSystemOfRecord: 'Odoo 18',
          disclaimer: scopedDataset.provenance.isSynthetic
            ? 'Advisory quotation calculation from synthetic demo catalog only. Not an official AMU price, tax, approval, or transaction; Odoo 18 remains the system of record.'
            : 'Advisory quotation calculation from read-only Odoo 18 catalog. Official quotation creation and approvals remain in Odoo 18.',
          provenance: scopedDataset.provenance,
        });
      } catch (error) {
        if (error instanceof BranchAccessDeniedError) {
          res.status(403).json({ error: error.message });
          return;
        }
        if (error instanceof OdooConnectionError || error instanceof OdooConfigError) {
          res.status(error.statusCode || 503).json({
            error: sanitizeOdooErrorText(error.message),
            code: error.code,
          });
          return;
        }
        console.error('Pricing calculation failed:', error);
        res.status(500).json({ error: 'Failed to calculate advisory quotation pricing.' });
      }
    },
  );

  app.post('/api/ai/chat', authMiddleware, aiLimiterMiddleware, async (req: AuthRequest, res) => {
    try {
      if (!req.authContext) {
        res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
        return;
      }
      if (!isPlainObject(req.body)) {
        res.status(400).json({ error: 'Request body must be a JSON object.' });
        return;
      }
      const unexpected = findUnexpectedFields(req.body, ['prompt', 'history', 'branchFilter']);
      if (unexpected.length > 0) {
        res.status(400).json({
          error: `Unsupported request field(s): ${unexpected.join(', ')}. AI assistant uses server-authorized data only.`,
        });
        return;
      }

      const { prompt, history, branchFilter } = req.body;
      if (typeof prompt !== 'string' || !prompt.trim()) {
        res.status(400).json({ error: 'A non-empty prompt is required.' });
        return;
      }
      if (branchFilter !== undefined && typeof branchFilter !== 'string') {
        res.status(400).json({ error: 'branchFilter must be a string when provided.' });
        return;
      }

      const cleanBranchFilter =
        typeof branchFilter === 'string' && branchFilter.trim() ? branchFilter.trim() : undefined;
      if (cleanBranchFilter && !isBranchAuthorized(req.authContext, cleanBranchFilter)) {
        recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, cleanBranchFilter);
        res.status(403).json({
          error: `Forbidden: Branch '${cleanBranchFilter}' is outside your authorized branch scope.`,
        });
        return;
      }

      const cleanHistory: Array<{ role: 'user' | 'assistant'; content: string }> = [];
      if (history !== undefined) {
        if (!Array.isArray(history) || history.length > 12) {
          res.status(400).json({ error: 'history must be an array of at most 12 messages.' });
          return;
        }
        for (const msg of history) {
          if (
            !isPlainObject(msg) ||
            (msg.role !== 'user' && msg.role !== 'assistant') ||
            typeof msg.content !== 'string'
          ) {
            res.status(400).json({ error: 'Invalid history message format.' });
            return;
          }
          cleanHistory.push({ role: msg.role, content: msg.content });
        }
      }

      const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
      const response = await runEnterpriseAssistantChat({
        prompt,
        history: cleanHistory,
        authContext: req.authContext,
        dataset,
        branchFilter: cleanBranchFilter,
        aiClientOverride: deps.aiClientOverride,
      });
      res.json(response);
    } catch (error: unknown) {
      if (error instanceof BranchAccessDeniedError) {
        res.status(403).json({ error: error.message });
        return;
      }
      if (error instanceof OdooConnectionError || error instanceof OdooConfigError) {
        res.status(error.statusCode || 503).json({
          error: sanitizeOdooErrorText(error.message),
          code: error.code,
        });
        return;
      }
      console.error('AI chat gateway error:', error);
      const status = error instanceof AiConfigError ? 503 : 500;
      const message = error instanceof AiConfigError ? error.message : 'AI assistant request failed.';
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/briefing', authMiddleware, aiLimiterMiddleware, async (req: AuthRequest, res) => {
    try {
      if (!req.authContext) {
        res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
        return;
      }
      const body = req.body ?? {};
      if (!isPlainObject(body)) {
        res.status(400).json({ error: 'Request body must be a JSON object.' });
        return;
      }
      const unexpected = findUnexpectedFields(body, ['branchFilter']);
      if (unexpected.length > 0) {
        res.status(400).json({
          error: `Unsupported request field(s): ${unexpected.join(', ')}. Briefings are generated from server-side data only.`,
        });
        return;
      }
      if (body.branchFilter !== undefined && typeof body.branchFilter !== 'string') {
        res.status(400).json({ error: 'branchFilter must be a string when provided.' });
        return;
      }

      const cleanBranchFilter =
        typeof body.branchFilter === 'string' && body.branchFilter.trim()
          ? body.branchFilter.trim()
          : undefined;
      if (cleanBranchFilter && !isBranchAuthorized(req.authContext, cleanBranchFilter)) {
        recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, cleanBranchFilter);
        res.status(403).json({
          error: `Forbidden: Branch '${cleanBranchFilter}' is outside your authorized branch scope.`,
        });
        return;
      }

      const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
      const result = await generateExecutiveBriefing({
        authContext: req.authContext,
        dataset,
        branchFilter: cleanBranchFilter,
        aiClientOverride: deps.aiClientOverride,
      });
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof BranchAccessDeniedError) {
        res.status(403).json({ error: error.message });
        return;
      }
      if (error instanceof OdooConnectionError || error instanceof OdooConfigError) {
        res.status(error.statusCode || 503).json({
          error: sanitizeOdooErrorText(error.message),
          code: error.code,
        });
        return;
      }
      console.error('AI briefing error:', error);
      const status = error instanceof AiConfigError ? 503 : 500;
      const message = error instanceof AiConfigError ? error.message : 'Failed to generate AI briefing.';
      res.status(status).json({ error: message });
    }
  });

  app.post(
    '/api/ai/outreach',
    authMiddleware,
    requirePermission('viewCustomerPii'),
    requireAnyPermission('createQuotations', 'approveOutreach'),
    aiLimiterMiddleware,
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const unexpected = findUnexpectedFields(req.body, [
          'customerId',
          'consumableSku',
          'productId',
          'recommendedQty',
          'expectedDate',
          'channel',
        ]);
        if (unexpected.length > 0) {
          res.status(400).json({
            error: `Unsupported request field(s): ${unexpected.join(', ')}. Outreach drafts validate customer details from server records only.`,
          });
          return;
        }

        const { customerId, consumableSku, productId, recommendedQty, expectedDate, channel } =
          req.body;
        if (typeof customerId !== 'string' || !customerId.trim()) {
          res.status(400).json({ error: 'customerId is required.' });
          return;
        }
        if (
          typeof channel !== 'string' ||
          !['Email', 'SMS', 'WhatsApp', 'CRM Notification'].includes(channel)
        ) {
          res.status(400).json({
            error: 'channel must be one of Email, SMS, WhatsApp, or CRM Notification.',
          });
          return;
        }

        const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
        const customer = dataset.customers.find((c) => c.id === customerId.trim());
        if (!customer) {
          res.status(404).json({ error: 'Customer not found in authorized server records.' });
          return;
        }
        if (!isBranchAuthorized(req.authContext, customer.branchId)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, customer.branchId);
          res.status(403).json({
            error: `Forbidden: Customer belongs to branch '${customer.branchId}', outside your authorized branch scope.`,
          });
          return;
        }

        const channelPermitted =
          channel === 'CRM Notification' ||
          (channel === 'Email' && customer.consentEmail) ||
          (channel === 'SMS' && customer.consentSms) ||
          (channel === 'WhatsApp' && customer.consentWhatsapp);
        if (!channelPermitted) {
          res.status(403).json({
            error: `Forbidden: Customer has not consented to ${channel} outreach.`,
          });
          return;
        }

        const customerAsset = dataset.assets.find((a) => a.customerId === customer.id);
        const consumable =
          dataset.products.find(
            (p) =>
              (typeof productId === 'string' && p.id === productId.trim()) ||
              (typeof consumableSku === 'string' &&
                p.sku.toLowerCase() === consumableSku.trim().toLowerCase()),
          ) ??
          dataset.products.find(
            (p) =>
              customerAsset?.compatibleConsumableSkus?.includes(p.sku) ||
              p.category === 'Toner Cartridge' ||
              p.category === 'Ink & Supplies',
          );
        if (!consumable) {
          res.status(404).json({ error: 'Consumable product not found in server catalog.' });
          return;
        }

        const qty =
          recommendedQty === undefined ? 4 : Math.max(1, Math.min(500, Math.round(Number(recommendedQty))));
        if (!Number.isFinite(qty)) {
          res.status(400).json({ error: 'recommendedQty must be a valid positive number.' });
          return;
        }

        const cleanDate =
          typeof expectedDate === 'string' && expectedDate.trim()
            ? expectedDate.trim().slice(0, 32)
            : new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);

        const result = await generatePersonalizedOutreach({
          authContext: req.authContext,
          customerId: customer.id,
          customerName: customer.name,
          contactName: customer.contactName,
          installedModel: customerAsset?.model || 'Enterprise Print Fleet',
          consumableName: consumable.name,
          recommendedQty: qty,
          expectedDate: cleanDate,
          channel: channel as 'Email' | 'SMS' | 'WhatsApp' | 'CRM Notification',
          provenance: dataset.provenance,
          aiClientOverride: deps.aiClientOverride,
        });
        res.json(result);
      } catch (error: unknown) {
        if (error instanceof OdooConnectionError || error instanceof OdooConfigError) {
          res.status(error.statusCode || 503).json({
            error: sanitizeOdooErrorText(error.message),
            code: error.code,
          });
          return;
        }
        console.error('AI outreach generation error:', error);
        const status = error instanceof AiConfigError ? 503 : 500;
        const message =
          error instanceof AiConfigError ? error.message : 'Failed to generate outreach draft.';
        res.status(status).json({ error: message });
      }
    },
  );
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    }),
  );

  app.use(express.json({ limit: '2mb' }));

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 100,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Rate limit exceeded. Please retry shortly.' },
  });

  const aiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 25,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'AI gateway rate limit exceeded. Please wait before sending more prompts.' },
  });

  app.use('/api', apiLimiter);

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'amu-sales-intelligence' });
  });

  registerAuthAndWorkspaceRoutes(app);
  registerSecuredApiRoutes(app, { aiLimiter });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AMU Sales Intelligence server running on http://0.0.0.0:${PORT}`);
  });
}

if (process.env.AMU_SKIP_SERVER_LISTEN !== '1') {
  startServer();
}

