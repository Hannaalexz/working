import dotenv from 'dotenv';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { analyzeInventoryItem, runProductDemandForecast } from './src/engines/forecasting.ts';
import { calculateQuotationDeterministic } from './src/engines/pricingAndAssets.ts';
import {
  generateExecutiveBriefing,
  generatePersonalizedOutreach,
  runEnterpriseAssistantChat,
  type BusinessContextSnapshot,
} from './src/server/aiGateway.ts';
import { requireAuth, type AuthRequest } from './src/server/authMiddleware.ts';

dotenv.config();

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
    res.json({ status: 'ok', service: 'meridian-enterprise-ops' });
  });

  app.post('/api/analytics/forecast', requireAuth, (req: AuthRequest, res) => {
    try {
      const { product, salesOrders, inventory, horizonDays, algorithm } = req.body ?? {};
      if (!product || !Array.isArray(salesOrders) || !Array.isArray(inventory)) {
        res.status(400).json({ error: 'Invalid forecast request payload.' });
        return;
      }
      const validHorizon = [7, 30, 60, 90, 180].includes(Number(horizonDays))
        ? (Number(horizonDays) as 7 | 30 | 60 | 90 | 180)
        : 30;
      const result = runProductDemandForecast(product, salesOrders, inventory, validHorizon, algorithm);
      const branchHealth = inventory
        .filter((i: { productId: string }) => i.productId === product.id)
        .map((i: Parameters<typeof analyzeInventoryItem>[0]) => analyzeInventoryItem(i, product));
      res.json({ forecast: result, branchHealth });
    } catch (error) {
      console.error('Forecast calculation failed:', error);
      res.status(500).json({ error: 'Failed to compute demand forecast.' });
    }
  });

  app.post('/api/pricing/calculate', requireAuth, (req: AuthRequest, res) => {
    try {
      const { requestedItems, products, inventory, branchId, discountPct, deliveryFee } = req.body ?? {};
      if (!Array.isArray(requestedItems) || !Array.isArray(products) || !Array.isArray(inventory)) {
        res.status(400).json({ error: 'Invalid pricing calculation payload.' });
        return;
      }
      const calc = calculateQuotationDeterministic(
        requestedItems,
        products,
        inventory,
        String(branchId || 'branch_hq'),
        Number(discountPct || 0),
        Number(deliveryFee || 0),
      );
      res.json(calc);
    } catch (error) {
      console.error('Pricing calculation failed:', error);
      res.status(500).json({ error: 'Failed to calculate deterministic quotation pricing.' });
    }
  });

  app.post('/api/ai/chat', requireAuth, aiLimiter, async (req: AuthRequest, res) => {
    try {
      const { prompt, history, snapshot } = req.body ?? {};
      if (typeof prompt !== 'string' || !prompt.trim() || !snapshot) {
        res.status(400).json({ error: 'Prompt and authorized business snapshot are required.' });
        return;
      }
      const response = await runEnterpriseAssistantChat({
        prompt,
        history: Array.isArray(history) ? history : [],
        snapshot: snapshot as BusinessContextSnapshot,
      });
      res.json(response);
    } catch (error: unknown) {
      console.error('AI chat gateway error:', error);
      const message = error instanceof Error ? error.message : 'AI assistant request failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/ai/briefing', requireAuth, aiLimiter, async (req: AuthRequest, res) => {
    try {
      const { snapshot } = req.body ?? {};
      if (!snapshot) {
        res.status(400).json({ error: 'Business snapshot is required.' });
        return;
      }
      const briefing = await generateExecutiveBriefing(snapshot as BusinessContextSnapshot);
      res.json({ briefing });
    } catch (error: unknown) {
      console.error('AI briefing error:', error);
      const message = error instanceof Error ? error.message : 'Failed to generate AI briefing.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/ai/outreach', requireAuth, aiLimiter, async (req: AuthRequest, res) => {
    try {
      const result = await generatePersonalizedOutreach(req.body ?? {});
      res.json(result);
    } catch (error: unknown) {
      console.error('AI outreach generation error:', error);
      const message = error instanceof Error ? error.message : 'Failed to generate outreach message.';
      res.status(500).json({ error: message });
    }
  });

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
    console.log(`Meridian Enterprise Ops server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
