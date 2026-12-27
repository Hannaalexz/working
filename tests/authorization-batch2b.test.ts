import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import {
  ASSISTANT_TOOLS,
  executeAiTool,
  type AiInteractionClient,
} from '../src/server/aiGateway.ts';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  buildRequireAuth,
  resetServerAuthStateForTests,
  resolveServerAuthContext,
  setServerUserAssignment,
  type VerifiedTokenClaims,
} from '../src/server/authMiddleware.ts';
import {
  defaultDomainDataSource,
  filterWorkspaceDataset,
} from '../src/server/domainDataSource.ts';
import { EnterpriseRole } from '../src/types/enterprise.ts';

process.env.AMU_SKIP_SERVER_LISTEN = '1';
const { registerAuthAndWorkspaceRoutes, registerSecuredApiRoutes } = await import('../server.ts');

async function runBatch2BTests() {
  resetServerAuthStateForTests();

  const tokenMap = new Map<string, VerifiedTokenClaims>([
    [
      'token-admin',
      {
        uid: 'uid_admin',
        email: BOOTSTRAP_ADMIN_EMAIL,
        email_verified: true,
        name: 'AMU System Admin',
      },
    ],
    [
      'token-auditor',
      {
        uid: 'uid_auditor',
        email: 'auditor@amu.example',
        email_verified: true,
        name: 'Auditor',
      },
    ],
    [
      'token-sales-rep',
      {
        uid: 'uid_sales_rep',
        email: 'rep@amu.example',
        email_verified: true,
        name: 'Sales Rep',
      },
    ],
    [
      'token-finance',
      {
        uid: 'uid_finance',
        email: 'finance@amu.example',
        email_verified: true,
        name: 'Finance Officer',
      },
    ],
    [
      'token-asset-mgr',
      {
        uid: 'uid_asset_mgr',
        email: 'asset@amu.example',
        email_verified: true,
        name: 'Asset Manager',
      },
    ],
    [
      'token-inactive',
      {
        uid: 'uid_inactive',
        email: 'inactive@amu.example',
        email_verified: true,
        name: 'Inactive User',
      },
    ],
  ]);

  setServerUserAssignment({
    uid: 'uid_sales_rep',
    email: 'rep@amu.example',
    role: EnterpriseRole.SALES_REP,
    actorUid: 'uid_admin',
  });
  setServerUserAssignment({
    uid: 'uid_finance',
    email: 'finance@amu.example',
    role: EnterpriseRole.FINANCE_OFFICER,
    actorUid: 'uid_admin',
  });
  setServerUserAssignment({
    uid: 'uid_asset_mgr',
    email: 'asset@amu.example',
    role: EnterpriseRole.ASSET_MANAGER,
    actorUid: 'uid_admin',
  });
  setServerUserAssignment({
    uid: 'uid_inactive',
    email: 'inactive@amu.example',
    role: EnterpriseRole.SALES_MANAGER,
    active: false,
    actorUid: 'uid_admin',
  });

  const capturedInputs: string[] = [];
  const capturedSystemInstructions: string[] = [];
  let forceRawBriefingWithoutSyntheticTag = true;

  const mockAiClient: AiInteractionClient = {
    interactions: {
      async create(params) {
        capturedSystemInstructions.push(String(params.system_instruction ?? ''));
        const inputStr =
          typeof params.input === 'string' ? params.input : JSON.stringify(params.input);
        capturedInputs.push(inputStr);

        // Simulate tool call hop on chat
        if (params.tools && typeof params.input === 'string') {
          if (params.input.includes('compare printers and check customer')) {
            return {
              steps: [
                {
                  type: 'function_call',
                  id: 'call_1',
                  name: 'compare_products',
                  arguments: { skusOrNames: ['MFP-8500-PRO', 'MFP-5200-NET'] },
                },
                {
                  type: 'function_call',
                  id: 'call_2',
                  name: 'get_customer_profile',
                  arguments: { customerQuery: 'Demo National Bank' },
                },
              ],
            };
          }
          if (params.input.includes('Draft quote')) {
            return {
              steps: [
                {
                  type: 'function_call',
                  id: 'call_q',
                  name: 'propose_quotation_draft',
                  arguments: {
                    customerName: 'Demo National Bank',
                    discountPct: 28,
                    items: [{ sku: 'MFP-5200-NET', quantity: 2 }],
                  },
                },
              ],
            };
          }
        }

        // Briefing JSON response (intentionally omits "synthetic" on first pass to test deterministic tagger)
        if (params.response_format) {
          return {
            output_text: JSON.stringify({
              headline: forceRawBriefingWithoutSyntheticTag
                ? 'AMU Operational Summary'
                : 'Synthetic Demo Summary',
              actualPerformanceSummary: 'Total order volume stands at 57,540.',
              forecastAndRiskOutlook: 'Reorder point alerts on toner SKUs.',
              prioritizedActions: [
                {
                  module: 'Inventory',
                  priority: 'High',
                  action: 'Review TNR-8500-BLK reorder point',
                  impact: 'Avoid stockout',
                },
              ],
            }),
          };
        }

        // Outreach draft
        if (inputStr.includes('consumables replenishment outreach draft')) {
          return {
            output_text:
              'Hello Rahel, this is a draft check-in regarding upcoming toner availability for Demo National Bank PLC.',
          };
        }

        // Final chat synthesis after tool execution
        return {
          output_text: 'Synthetic demo analysis completed based on authorized tool outputs.',
        };
      },
    },
  };

  const testRequireAuth = buildRequireAuth(async (token) => {
    const claims = tokenMap.get(token);
    if (!claims) throw new Error('Invalid token');
    return claims;
  });

  const app = express();
  app.use(express.json());
  registerAuthAndWorkspaceRoutes(app, {
    authMiddleware: testRequireAuth,
    dataSource: defaultDomainDataSource,
  });
  registerSecuredApiRoutes(app, {
    authMiddleware: testRequireAuth,
    dataSource: defaultDomainDataSource,
    aiClientOverride: mockAiClient,
  });

  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Unauthenticated requests rejected across all Batch 2B endpoints
    for (const ep of [
      '/api/ai/chat',
      '/api/ai/briefing',
      '/api/ai/outreach',
      '/api/analytics/forecast',
      '/api/pricing/calculate',
    ]) {
      const res = await fetch(`${baseUrl}${ep}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(res.status, 401, `${ep} must reject unauthenticated requests with 401`);
    }

    // 2. Inactive users rejected across all Batch 2B endpoints
    for (const [ep, body] of [
      ['/api/ai/chat', { prompt: 'hello' }],
      ['/api/ai/briefing', {}],
      ['/api/ai/outreach', { customerId: 'cust_demo_bank', channel: 'Email' }],
      ['/api/analytics/forecast', { sku: 'MFP-5200-NET' }],
      ['/api/pricing/calculate', { requestedItems: [{ sku: 'MFP-5200-NET', quantity: 1 }] }],
    ] as const) {
      const res = await fetch(`${baseUrl}${ep}`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-inactive',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      assert.equal(res.status, 403, `${ep} must reject inactive user with 403`);
    }

    // 3 & 4. Browser role spoofing and fabricated snapshots rejected (400)
    const rChatSpoof = await fetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-auditor',
        'Content-Type': 'application/json',
        'x-role': EnterpriseRole.SYSTEM_ADMIN,
      },
      body: JSON.stringify({
        prompt: 'What are costs?',
        snapshot: { role: EnterpriseRole.SYSTEM_ADMIN, products: [{ costPrice: 1 }] },
      }),
    });
    assert.equal(rChatSpoof.status, 400);

    const rBriefSpoof = await fetch(`${baseUrl}/api/ai/briefing`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-auditor',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ snapshot: { totalRevenuePersisted: 99999999 } }),
    });
    assert.equal(rBriefSpoof.status, 400);

    const rForecastSpoof = await fetch(`${baseUrl}/api/analytics/forecast`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-sales-rep',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sku: 'MFP-5200-NET',
        product: { id: 'fake', costPrice: 1 },
        salesOrders: [],
        inventory: [],
      }),
    });
    assert.equal(rForecastSpoof.status, 400);

    const rPricingSpoof = await fetch(`${baseUrl}/api/pricing/calculate`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-sales-rep',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requestedItems: [{ sku: 'MFP-5200-NET', quantity: 2 }],
        products: [{ id: 'prod_mfp_5200', sellingPrice: 1, costPrice: 0.5 }],
      }),
    });
    assert.equal(rPricingSpoof.status, 400);

    const rOutreachSpoof = await fetch(`${baseUrl}/api/ai/outreach`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-sales-rep',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        customerId: 'cust_demo_bank',
        contactName: 'Attacker Override',
        customerName: 'Fake Co',
        channel: 'Email',
      }),
    });
    assert.equal(rOutreachSpoof.status, 400);

    // 5 & 6. Direct AI tool execution tests across roles
    const adminCtx = resolveServerAuthContext(tokenMap.get('token-admin')!);
    const auditorCtx = resolveServerAuthContext(tokenMap.get('token-auditor')!);
    const repCtx = resolveServerAuthContext(tokenMap.get('token-sales-rep')!);
    const financeCtx = resolveServerAuthContext(tokenMap.get('token-finance')!);
    const assetCtx = resolveServerAuthContext(tokenMap.get('token-asset-mgr')!);
    const domainData = await defaultDomainDataSource.loadDomainDataset(adminCtx);
    const assetWorkspace = filterWorkspaceDataset(domainData, assetCtx);
    assert.ok(assetWorkspace.assets.length > 0);
    assert.equal(assetWorkspace.assets[0].customerName, 'Customer PII restricted');
    assert.equal(assetWorkspace.assets[0].installationLocation, 'Location restricted');
    assert.equal(assetWorkspace.serviceRecords[0].customerName, 'Customer PII restricted');

    // Verify propose_purchase_order is removed from ASSISTANT_TOOLS and disabled if called
    assert.equal(
      ASSISTANT_TOOLS.some((t) => t.name === 'propose_purchase_order'),
      false,
      'propose_purchase_order must be removed from ASSISTANT_TOOLS',
    );
    const poToolRes = executeAiTool(
      'propose_purchase_order',
      { sku: 'MFP-5200-NET', quantity: 5, rationale: 'test' },
      adminCtx,
      domainData,
    ) as { error: string };
    assert.match(poToolRes.error, /disabled|Odoo 18/i);

    // Compare products tool: Auditor & Sales Rep cannot see costPrice or grossMarginPct
    const cmpAuditor = executeAiTool(
      'compare_products',
      { skusOrNames: ['MFP-8500-PRO', 'MFP-5200-NET'] },
      auditorCtx,
      domainData,
    ) as Array<Record<string, unknown>>;
    assert.equal(cmpAuditor.length, 2);
    for (const p of cmpAuditor) {
      assert.equal('costPrice' in p, false);
      assert.equal('grossMarginPct' in p, false);
    }

    const cmpAdmin = executeAiTool(
      'compare_products',
      { skusOrNames: ['MFP-8500-PRO'] },
      adminCtx,
      domainData,
    ) as Array<Record<string, unknown>>;
    assert.ok(typeof cmpAdmin[0].costPrice === 'number');

    // Inventory & stockout tools: Auditor & Sales Rep get NO stockValue/excessStockValue
    const invRep = executeAiTool(
      'get_inventory_levels',
      {},
      repCtx,
      domainData,
    ) as Array<Record<string, unknown>>;
    assert.ok(invRep.length > 0);
    assert.equal('stockValue' in invRep[0], false);
    assert.equal('excessStockValue' in invRep[0], false);

    const stockoutRep = executeAiTool(
      'get_stockout_risks',
      {},
      repCtx,
      domainData,
    ) as Array<Record<string, unknown>>;
    assert.ok(stockoutRep.length > 0);
    assert.equal('stockValue' in stockoutRep[0], false);

    // Customer PII tools: Auditor & Finance Officer get NO contactName/contactEmail/contactPhone/draftMessage
    for (const ctxWithoutPii of [auditorCtx, financeCtx, assetCtx]) {
      const custRes = executeAiTool(
        'get_customer_profile',
        { customerQuery: 'Demo' },
        ctxWithoutPii,
        domainData,
      ) as Array<Record<string, unknown>>;
      assert.ok(custRes.length > 0);
      assert.equal('contactName' in custRes[0], false);
      assert.equal('contactEmail' in custRes[0], false);
      assert.equal('contactPhone' in custRes[0], false);

      // Addis Ababa branch has no At-Risk/Inactive customers, proving Adama's At-Risk accounts do not leak
      const atRiskAddisRes = executeAiTool(
        'get_at_risk_customers',
        {},
        ctxWithoutPii,
        domainData,
      ) as Array<Record<string, unknown>>;
      assert.equal(atRiskAddisRes.length, 0);

      // An Adama-assigned user without PII sees Adama At-Risk accounts without contactEmail
      const adamaScopedCtx = {
        ...ctxWithoutPii,
        branchId: 'branch_adama',
        allowedBranchIds: ['branch_adama'],
      };
      const atRiskAdamaRes = executeAiTool(
        'get_at_risk_customers',
        {},
        adamaScopedCtx,
        domainData,
      ) as Array<Record<string, unknown>>;
      assert.ok(atRiskAdamaRes.length > 0);
      assert.equal('contactEmail' in atRiskAdamaRes[0], false);

      const repOppRes = executeAiTool(
        'get_replenishment_opportunities',
        {},
        ctxWithoutPii,
        domainData,
      ) as Array<Record<string, unknown>>;
      assert.ok(repOppRes.length > 0);
      assert.equal('draftMessage' in repOppRes[0], false);
    }

    // Asset lifecycle & service history tools: Asset Manager gets NO laborCost/serviceCost/totalServiceCost
    const srvAssetMgr = executeAiTool(
      'get_service_history',
      {},
      assetCtx,
      domainData,
    ) as Array<Record<string, unknown>>;
    assert.ok(srvAssetMgr.length > 0);
    assert.equal('laborCost' in srvAssetMgr[0], false);
    assert.equal('serviceCost' in srvAssetMgr[0], false);

    const refreshAssetMgr = executeAiTool(
      'identify_hardware_refresh_opportunities',
      {},
      assetCtx,
      domainData,
    ) as Array<Record<string, unknown>>;
    assert.ok(refreshAssetMgr.length > 0);
    assert.equal('totalServiceCost' in refreshAssetMgr[0], false);
    assert.equal('refreshScore' in refreshAssetMgr[0], false);
    assert.equal('evidence' in refreshAssetMgr[0], true);

    const assetsAssetMgr = executeAiTool(
      'search_assets',
      {},
      assetCtx,
      domainData,
    ) as Array<Record<string, unknown>>;
    assert.ok(assetsAssetMgr.length > 0);
    assert.equal(assetsAssetMgr[0].customerName, 'Customer PII restricted');
    assert.equal(assetsAssetMgr[0].location, 'Location restricted');
    assert.equal('installationLocation' in assetsAssetMgr[0], false);

    const warrantyAssetMgr = executeAiTool(
      'get_warranty_expiries',
      {},
      assetCtx,
      domainData,
    ) as Array<Record<string, unknown>>;
    assert.ok(
      warrantyAssetMgr.every(
        (asset) => !['unknown', 'missing', 'invalid'].includes(String(asset.warrantyStatus)),
      ),
    );

    // propose_quotation_draft: Sales Rep cannot see estimatedMarginPct or exact margin % in approvalReasons
    const proposalsRep: Array<{ payload: Record<string, unknown> }> = [];
    const quoteToolRep = executeAiTool(
      'propose_quotation_draft',
      {
        customerName: 'Demo National Bank',
        discountPct: 30,
        items: [{ sku: 'MFP-5200-NET', quantity: 2 }],
      },
      repCtx,
      domainData,
      new Set(),
      proposalsRep as never,
    ) as Record<string, unknown>;
    assert.equal(quoteToolRep.advisoryOnly, true);
    assert.equal('estimatedMarginPct' in quoteToolRep, false);
    assert.equal('estimatedMarginPct' in proposalsRep[0].payload, false);
    assert.equal(
      JSON.stringify(quoteToolRep.approvalReasons).includes('%'),
      true,
      'Discount % reason can exist, check no Net margin (%) leak',
    );
    assert.equal(
      JSON.stringify(quoteToolRep.approvalReasons).includes('Net margin ('),
      false,
      'Exact net margin percentage must not leak to Sales Rep',
    );

    // 7. Unauthorized forecasting and pricing rejected (403)
    const rAudForecast = await fetch(`${baseUrl}/api/analytics/forecast`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-auditor',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sku: 'MFP-5200-NET', horizonDays: 30 }),
    });
    assert.equal(rAudForecast.status, 403);

    const rAssetForecast = await fetch(`${baseUrl}/api/analytics/forecast`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-asset-mgr',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sku: 'MFP-5200-NET', horizonDays: 30 }),
    });
    assert.equal(rAssetForecast.status, 403);

    const rAudPricing = await fetch(`${baseUrl}/api/pricing/calculate`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-auditor',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requestedItems: [{ sku: 'MFP-5200-NET', quantity: 2 }] }),
    });
    assert.equal(rAudPricing.status, 403);

    // Unauthorized outreach (Finance Officer lacks viewCustomerPii & outreach perms -> 403)
    const rFinOutreach = await fetch(`${baseUrl}/api/ai/outreach`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-finance',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        customerId: 'cust_demo_bank',
        consumableSku: 'TNR-528-HY',
        channel: 'Email',
      }),
    });
    assert.equal(rFinOutreach.status, 403);

    // 8 & 10. Authorized users can run chat (tool-calling loop), briefing, forecast, pricing, and outreach
    // 8a. Chat as Auditor: tool replay to Gemini must NOT contain costPrice or contactEmail
    capturedInputs.length = 0;
    const rAudChat = await fetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-auditor',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prompt: 'Please compare printers and check customer bank profile' }),
    });
    assert.equal(rAudChat.status, 200);
    const chatJson = (await rAudChat.json()) as {
      reply: string;
      toolCalls: string[];
      provenance: { source: string; isSynthetic: boolean };
    };
    // A model request for a customer profile must be denied inside a product conversation.
    assert.deepEqual(chatJson.toolCalls, ['compare_products']);
    assert.match(capturedInputs.join('\n'), /Outside your assigned responsibilities/);
    assert.equal(chatJson.provenance.source, 'synthetic-demo');
    assert.equal(chatJson.provenance.isSynthetic, true);
    const replayJoined = capturedInputs.join('\n');
    assert.equal(replayJoined.includes('costPrice'), false, 'Gemini input must not receive costPrice for Auditor');
    assert.equal(
      replayJoined.includes('procurement@demo-bank.example'),
      false,
      'Gemini input must not receive customer contactEmail for Auditor',
    );

    // 8b. Chat as Sales Rep drafting quote -> no margin leak in pendingProposals
    const rRepChatQuote = await fetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-sales-rep',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prompt: 'Draft quote for Demo National Bank' }),
    });
    assert.equal(rRepChatQuote.status, 200);
    const repQuoteChatJson = (await rRepChatQuote.json()) as {
      pendingProposals: Array<{ payload: Record<string, unknown> }>;
    };
    assert.equal(repQuoteChatJson.pendingProposals.length, 1);
    assert.equal('estimatedMarginPct' in repQuoteChatJson.pendingProposals[0].payload, false);

    // 8c. Briefing tags synthetic provenance deterministically
    const rBrief = await fetch(`${baseUrl}/api/ai/briefing`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-sales-rep',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    assert.equal(rBrief.status, 200);
    const briefJson = (await rBrief.json()) as {
      briefing: { headline: string; actualPerformanceSummary: string };
      provenance: { isSynthetic: boolean; authoritativeForBusinessOps: boolean };
    };
    assert.equal(briefJson.provenance.isSynthetic, true);
    assert.equal(briefJson.provenance.authoritativeForBusinessOps, false);
    assert.match(briefJson.briefing.headline, /Synthetic Demo/i);
    assert.match(briefJson.briefing.actualPerformanceSummary, /Synthetic Demo/i);

    // 8d. Forecast for Sales Rep (no cost values) vs Finance Officer (with cost values) + synthetic provenance
    const rRepForecast = await fetch(`${baseUrl}/api/analytics/forecast`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-sales-rep',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sku: 'MFP-5200-NET', horizonDays: 30 }),
    });
    assert.equal(rRepForecast.status, 200);
    const repForecastJson = (await rRepForecast.json()) as {
      forecast: { sku: string; predictedTotalUnits: number };
      branchHealth: Array<Record<string, unknown>>;
      provenance: { isSynthetic: boolean };
    };
    assert.equal(repForecastJson.forecast.sku, 'MFP-5200-NET');
    assert.equal(repForecastJson.provenance.isSynthetic, true);
    assert.ok(repForecastJson.branchHealth.length > 0);
    assert.equal('stockValue' in repForecastJson.branchHealth[0], false);
    assert.equal('excessStockValue' in repForecastJson.branchHealth[0], false);

    const rFinForecast = await fetch(`${baseUrl}/api/analytics/forecast`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-finance',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sku: 'MFP-5200-NET', horizonDays: 30 }),
    });
    assert.equal(rFinForecast.status, 200);
    const finForecastJson = (await rFinForecast.json()) as {
      branchHealth: Array<Record<string, unknown>>;
    };
    assert.ok(typeof finForecastJson.branchHealth[0].stockValue === 'number');

    // 8e. Pricing for Sales Rep (no margin, advisory disclaimer, synthetic provenance) vs Admin (has margin)
    const rRepPricing = await fetch(`${baseUrl}/api/pricing/calculate`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-sales-rep',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requestedItems: [{ sku: 'MFP-5200-NET', quantity: 2 }],
        discountPct: 35,
      }),
    });
    assert.equal(rRepPricing.status, 200);
    const repPricingJson = (await rRepPricing.json()) as {
      advisoryOnly: boolean;
      officialSystemOfRecord: string;
      provenance: { isSynthetic: boolean };
      estimatedMarginPct?: number;
      subtotal: number;
      approvalReasons: string[];
    };
    assert.equal(repPricingJson.advisoryOnly, true);
    assert.equal(repPricingJson.officialSystemOfRecord, 'Odoo 18');
    assert.equal(repPricingJson.provenance.isSynthetic, true);
    assert.equal(repPricingJson.subtotal, 3780); // Server catalog price 1890 * 2
    assert.equal('estimatedMarginPct' in repPricingJson, false);
    assert.equal(
      repPricingJson.approvalReasons.some((r) => r.includes('Net margin (')),
      false,
    );

    const rAdminPricing = await fetch(`${baseUrl}/api/pricing/calculate`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-admin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requestedItems: [{ sku: 'MFP-5200-NET', quantity: 2 }],
        discountPct: 5,
      }),
    });
    assert.equal(rAdminPricing.status, 200);
    const adminPricingJson = (await rAdminPricing.json()) as { estimatedMarginPct?: number };
    assert.ok(typeof adminPricingJson.estimatedMarginPct === 'number');

    // 9. Outreach is draft-only (never sends/simulates) and validates customer consent in authorized branch
    const rUnconsentedOutreach = await fetch(`${baseUrl}/api/ai/outreach`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-sales-rep',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        customerId: 'cust_demo_uni', // branch_addis_hq, consentSms === false
        consumableSku: 'TNR-8500-BLK',
        channel: 'SMS',
      }),
    });
    assert.equal(rUnconsentedOutreach.status, 403);

    const rValidOutreach = await fetch(`${baseUrl}/api/ai/outreach`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-sales-rep',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        customerId: 'cust_demo_bank',
        consumableSku: 'TNR-528-HY',
        recommendedQty: 12,
        channel: 'Email',
      }),
    });
    assert.equal(rValidOutreach.status, 200);
    const outreachJson = (await rValidOutreach.json()) as {
      status: string;
      sent: boolean;
      requiresHumanReview: boolean;
      customerId: string;
      message: string;
      provenance: { isSynthetic: boolean };
    };
    assert.equal(outreachJson.status, 'DRAFT_ONLY_NOT_SENT');
    assert.equal(outreachJson.sent, false);
    assert.equal(outreachJson.requiresHumanReview, true);
    assert.equal(outreachJson.customerId, 'cust_demo_bank');
    assert.equal(outreachJson.provenance.isSynthetic, true);
    assert.ok(outreachJson.message.length > 0);

    // 10b. Missing GEMINI_API_KEY uses the deterministic Sales Copilot fallback instead of failing
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    const appNoKey = express();
    appNoKey.use(express.json());
    registerSecuredApiRoutes(appNoKey, {
      authMiddleware: testRequireAuth,
      dataSource: defaultDomainDataSource,
    });
    const srvNoKey = appNoKey.listen(0);
    await new Promise<void>((resolve) => srvNoKey.once('listening', resolve));
    const noKeyPort = (srvNoKey.address() as AddressInfo).port;
    try {
      const rFallback = await fetch(`http://127.0.0.1:${noKeyPort}/api/ai/chat`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-sales-rep',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ prompt: 'Hello' }),
      });
      assert.equal(rFallback.status, 200);
      const fallbackJson = await rFallback.json() as { reply: string; model: string };
      assert.match(fallbackJson.reply, /structured fallback mode|Deterministic AMU Sales Copilot mode/i);
      assert.equal(fallbackJson.model, 'deterministic-sales-copilot-fallback');
    } finally {
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
      await new Promise<void>((resolve) => srvNoKey.close(() => resolve()));
    }

    console.log('Batch 2B security, AI tool, outreach, forecast & pricing tests passed.');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

runBatch2BTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
