import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AiConfigError,
  executeAiTool,
  generateExecutiveBriefing,
  resolvePrimaryModelId,
  runEnterpriseAssistantChat,
  type AiInteractionClient,
} from '../src/server/aiGateway.ts';
import {
  SyntheticDemoDomainDataSource,
} from '../src/server/domainDataSource.ts';
import { KnowledgeService } from '../src/rag/knowledgeService.ts';
import { PLATFORM_KNOWLEDGE_DOCS } from '../src/server/domainDataSource.ts';
import { EnterpriseRole, ROLE_PERMISSIONS, type AuthContext } from '../src/types/enterprise.ts';

function makeAuth(
  role: EnterpriseRole,
  options: {
    branchId?: string;
    allowAllBranches?: boolean;
    allowedAgents?: AuthContext['allowedAgents'];
  } = {},
): AuthContext {
  const allowAll =
    options.allowAllBranches ??
    (role === EnterpriseRole.SYSTEM_ADMIN || role === EnterpriseRole.EXECUTIVE);
  const branchId = options.branchId ?? 'branch_addis_hq';
  return {
    uid: `test_${role}`,
    email: `${role.toLowerCase()}@amu.example`,
    emailVerified: true,
    active: true,
    displayName: role,
    role,
    branchId,
    allowedBranchIds: allowAll ? ['branch_addis_hq', 'branch_adama', 'branch_hawassa'] : [branchId],
    allowAllBranches: allowAll,
    permissions: { ...ROLE_PERMISSIONS[role] },
    ...(options.allowedAgents !== undefined ? { allowedAgents: options.allowedAgents } : {}),
  };
}

async function setupSeededKnowledge(): Promise<KnowledgeService> {
  const svc = new KnowledgeService();
  await svc.ensureSeededDocuments(PLATFORM_KNOWLEDGE_DOCS);
  return svc;
}

describe('AMU AI intelligence & response quality evaluation (7 domains)', () => {
  it('resolves Gemini primary model safely and rejects deprecated defaults', () => {
    const prev = process.env.AI_PRIMARY_MODEL;
    try {
      delete process.env.AI_PRIMARY_MODEL;
      assert.equal(resolvePrimaryModelId(), 'gemini-helium');

      process.env.AI_PRIMARY_MODEL = 'gemini-2.0-flash';
      assert.equal(resolvePrimaryModelId(), 'gemini-helium');

      process.env.AI_PRIMARY_MODEL = 'gemini-1.5-pro';
      assert.equal(resolvePrimaryModelId(), 'gemini-helium');

      process.env.AI_PRIMARY_MODEL = 'gemini-4-neon';
      assert.equal(resolvePrimaryModelId(), 'gemini-4-neon');
    } finally {
      if (prev === undefined) delete process.env.AI_PRIMARY_MODEL;
      else process.env.AI_PRIMARY_MODEL = prev;
    }
  });

  it('enforces allowedAgents, branch isolation, and no silent fallbacks on invalid entities', async () => {
    const ds = new SyntheticDemoDomainDataSource();
    const adminNoAgents = makeAuth(EnterpriseRole.SYSTEM_ADMIN, {
      allowAllBranches: true,
      allowedAgents: [],
    });
    const dataset = await ds.loadDomainDataset(adminNoAgents);

    // 1. AMU technical admin (allowedAgents=[]) cannot invoke business tools even via live Gemini loop
    const deniedTool = executeAiTool('get_inventory_levels', {}, adminNoAgents, dataset) as { error: string };
    assert.match(deniedTool.error, /Forbidden:.*allowed|group does not grant/i);

    // 2. Sales Rep with allowedAgents=['sales','product','customer'] cannot invoke asset tool
    const repScoped = makeAuth(EnterpriseRole.SALES_REP, {
      branchId: 'branch_addis_hq',
      allowAllBranches: false,
      allowedAgents: ['sales', 'product', 'customer'],
    });
    const deniedAsset = executeAiTool('get_service_history', {}, repScoped, dataset) as { error: string };
    assert.match(deniedAsset.error, /Forbidden/i);

    // 3. Cross-branch call blocked
    const deniedBranch = executeAiTool(
      'get_inventory_levels',
      { branchId: 'branch_adama' },
      repScoped,
      dataset,
    ) as { error: string };
    assert.match(deniedBranch.error, /Forbidden: Branch 'branch_adama'/i);

    // 4. Demand forecast for nonexistent SKU returns error instead of silently picking products[0]
    const badForecast = executeAiTool(
      'get_product_demand_forecast',
      { sku: 'NONEXISTENT-XYZ-999', horizonDays: 30 },
      repScoped,
      dataset,
    ) as { error: string };
    assert.match(badForecast.error, /No matching product found/i);

    // 5. Quotation draft for nonexistent customer returns error instead of silently picking customers[0]
    const badQuote = executeAiTool(
      'propose_quotation_draft',
      { customerName: 'Ghost Corp Never Exists', items: [{ sku: 'MFP-5200-NET', quantity: 1 }] },
      repScoped,
      dataset,
    ) as { error: string };
    assert.match(badQuote.error, /No matching customer found/i);

    // 6. Ranked product search prioritizes exact toner matches before unrelated printers
    const tonerSearch = executeAiTool(
      'search_products',
      { query: 'toner cartridge 8500' },
      repScoped,
      dataset,
    ) as Array<{ sku: string; inventoryEvidence?: { netAvailableSnapshotUnits: number } }>;
    assert.ok(tonerSearch.length > 0);
    assert.equal(tonerSearch[0].sku, 'TNR-8500-BLK');
    assert.equal(typeof tonerSearch[0].inventoryEvidence?.netAvailableSnapshotUnits, 'number');
  });

  it('evaluates deterministic fallback across all 7 domains (with zero Gemini key)', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const ds = new SyntheticDemoDomainDataSource();
      const kb = await setupSeededKnowledge();

      const gm = makeAuth(EnterpriseRole.EXECUTIVE, {
        allowAllBranches: true,
        allowedAgents: ['executive', 'sales', 'product', 'customer', 'inventory', 'assets'],
      });
      const repAddis = makeAuth(EnterpriseRole.SALES_REP, {
        branchId: 'branch_addis_hq',
        allowAllBranches: false,
        allowedAgents: ['sales', 'product', 'customer'],
      });
      const dataset = await ds.loadDomainDataset(gm);

      // Domain 1: Sales Intelligence (informal + policy combination)
      const salesRes = await runEnterpriseAssistantChat({
        prompt: 'What open quotes do we have and whats the max discount a sales rep can give?',
        history: [],
        authContext: repAddis,
        dataset,
        knowledgeRetriever: kb,
      });
      assert.equal(salesRes.model, 'deterministic-sales-copilot-fallback');
      assert.ok(salesRes.toolCalls.includes('search_knowledge_base'));
      assert.match(salesRes.reply, /5% standard discount|up to 5%/i);
      assert.match(salesRes.reply, /Sales & Quotations/i);
      assert.doesNotMatch(salesRes.reply, /mydb11|placeholder list price 1 ETB/i);

      // Domain 2: Product Discovery — side-by-side comparison bug fix + cost redaction for Sales Rep
      const cmpRes = await runEnterpriseAssistantChat({
        prompt: 'Compare MFP-8500-PRO vs MFP-5200-NET',
        history: [],
        authContext: repAddis,
        dataset,
        knowledgeRetriever: kb,
      });
      assert.ok(cmpRes.toolCalls.includes('compare_products'));
      assert.match(cmpRes.reply, /MFP-8500-PRO/);
      assert.match(cmpRes.reply, /MFP-5200-NET/);
      assert.match(cmpRes.reply, /net avail/i);
      assert.doesNotMatch(cmpRes.reply, /Margin:/i, 'Sales Rep must not see margins in comparison');

      // Domain 3: Customer Intelligence — informal churn query respects branch scope
      const churnGm = await runEnterpriseAssistantChat({
        prompt: 'Who might churn soon?',
        history: [],
        authContext: gm,
        dataset,
        knowledgeRetriever: kb,
      });
      assert.ok(churnGm.toolCalls.includes('get_at_risk_customers'));
      assert.match(churnGm.reply, /Demo Horizon Logistics|Demo Rift Manufacturing/);

      const churnAddis = await runEnterpriseAssistantChat({
        prompt: 'Who might churn soon?',
        history: [],
        authContext: repAddis,
        dataset,
        knowledgeRetriever: kb,
      });
      assert.doesNotMatch(churnAddis.reply, /Demo Horizon Logistics|Demo Rift Manufacturing/);

      // Domain 4: Inventory & Demand Forecasting — informal "running low" + forecast clarification & execution
      const lowStock = await runEnterpriseAssistantChat({
        prompt: "What's running low right now?",
        history: [],
        authContext: gm,
        dataset,
        knowledgeRetriever: kb,
      });
      assert.ok(lowStock.toolCalls.includes('get_stockout_risks'));
      assert.match(lowStock.reply, /Stockout \/ Reorder Risks|ALERT/i);

      const fcBad = await runEnterpriseAssistantChat({
        prompt: 'Forecast demand for ZZZ-FAKE-999 over 30 days',
        history: [],
        authContext: gm,
        dataset,
        knowledgeRetriever: kb,
      });
      assert.ok(fcBad.toolCalls.includes('get_product_demand_forecast'));
      assert.match(fcBad.reply, /No matching product found/i);

      const fcOk = await runEnterpriseAssistantChat({
        prompt: 'Forecast demand for TNR-8500-BLK over 30 days',
        history: [],
        authContext: gm,
        dataset,
        knowledgeRetriever: kb,
      });
      assert.ok(fcOk.toolCalls.includes('get_product_demand_forecast'));
      assert.match(fcOk.reply, /Calculated \/ Forecasted Results/i);
      assert.match(fcOk.reply, /TNR-8500-BLK/);

      // Domain 5: Asset & Service Intelligence — warranty + no live-Odoo leak in synthetic demo mode
      const assetRes = await runEnterpriseAssistantChat({
        prompt: 'Any warranties expiring in the next 365 days or hardware due for refresh?',
        history: [],
        authContext: gm,
        dataset,
        knowledgeRetriever: kb,
      });
      assert.ok(assetRes.toolCalls.includes('get_warranty_expiries'));
      assert.ok(assetRes.toolCalls.includes('identify_hardware_refresh_opportunities'));
      assert.doesNotMatch(assetRes.reply, /maintenance\.equipment is not installed/i);

      // Domain 6: Executive Intelligence + Follow-up conversation continuity
      const followUpRes = await runEnterpriseAssistantChat({
        prompt: 'Compare them and check their stock',
        history: [
          { role: 'user', content: 'Tell me about our large office MFPs' },
          { role: 'assistant', content: 'Consider MFP-8500-PRO and MFP-5200-NET.' },
        ],
        authContext: gm,
        dataset,
        knowledgeRetriever: kb,
      });
      assert.ok(followUpRes.toolCalls.includes('compare_products'));
      assert.match(followUpRes.reply, /MFP-8500-PRO/);
      assert.match(followUpRes.reply, /MFP-5200-NET/);
      assert.match(followUpRes.reply, /Margin:/i, 'Executive may see margins in comparison');

      const briefing = await generateExecutiveBriefing({
        authContext: gm,
        dataset,
      });
      assert.match(briefing.briefing.headline, /\[Synthetic Demo Data\]/);
      assert.match(briefing.briefing.actualPerformanceSummary, /Confirmed sales orders:/i);

      // Domain 7: Knowledge Library (RAG) — grounded policy answer with pluralization + insufficient evidence
      const kbPolicy = await runEnterpriseAssistantChat({
        prompt: 'What are the policies on discounts for bulk consumables?',
        history: [],
        authContext: repAddis,
        dataset,
        knowledgeRetriever: kb,
      });
      assert.ok(kbPolicy.toolCalls.includes('search_knowledge_base'));
      assert.ok(kbPolicy.citations.some((c) => /Pricing & Discount Authorization Policy/.test(c)));
      assert.match(kbPolicy.reply, /8% on bulk consumables/i);

      const kbMissing = await runEnterpriseAssistantChat({
        prompt: 'What does our manual say about underwater drone calibration?',
        history: [],
        authContext: repAddis,
        dataset,
        knowledgeRetriever: kb,
      });
      assert.ok(kbMissing.toolCalls.includes('search_knowledge_base'));
      assert.match(kbMissing.reply, /No indexed Knowledge Library documents sufficiently matched/i);
    } finally {
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    }
  });

  it('orchestrates multi-tool Gemini calls, enforces RBAC inside the loop, and handles errors safely', async () => {
    const ds = new SyntheticDemoDomainDataSource();
    const kb = await setupSeededKnowledge();
    const repAddis = makeAuth(EnterpriseRole.SALES_REP, {
      branchId: 'branch_addis_hq',
      allowAllBranches: false,
      allowedAgents: ['sales', 'product', 'customer'],
    });
    const dataset = await ds.loadDomainDataset(repAddis);

    let capturedSystem = '';
    const observedToolPayloads: Array<{ name: string; result: string }> = [];
    let callCount = 0;

    const multiToolMock: AiInteractionClient = {
      interactions: {
        async create(params) {
          callCount += 1;
          capturedSystem = String(params.system_instruction ?? '');
          assert.equal(params.model, resolvePrimaryModelId());

          if (callCount === 1) {
            return {
              steps: [
                { type: 'function_call', id: 'c1', name: 'search_products', arguments: { query: 'MFP-5200-NET' } },
                { type: 'function_call', id: 'c2', name: 'search_knowledge_base', arguments: { query: 'discount policy sales rep' } },
                { type: 'function_call', id: 'c3', name: 'get_service_history', arguments: {} }, // must be blocked!
              ],
            };
          }
          const arr = params.input as Array<{ type: string; name?: string; result?: string }>;
          for (const item of arr) {
            if (item.type === 'function_result' && item.name && item.result) {
              observedToolPayloads.push({ name: item.name, result: item.result });
            }
          }
          return {
            output_text:
              'Direct answer: MFP-5200-NET is available in synthetic demo stock; Sales Reps may propose up to 5% standard hardware discount (AMU Pricing & Discount Authorization Policy, p.1). Service history is outside your assigned agent permissions.',
          };
        },
      },
    };

    const res = await runEnterpriseAssistantChat({
      prompt: 'Check MFP-5200-NET, max discount allowed, and any service tickets',
      history: [{ role: 'user', content: 'Hi, checking an enterprise quote.' }],
      authContext: repAddis,
      dataset,
      aiClientOverride: multiToolMock,
      knowledgeRetriever: kb,
    });

    assert.equal(callCount, 2);
    assert.match(capturedSystem, /Authorized branch IDs: branch_addis_hq/);
    assert.match(capturedSystem, /TOOL ORCHESTRATION vs RAG/);
    assert.ok(res.toolCalls.includes('search_products'));
    assert.ok(res.toolCalls.includes('search_knowledge_base'));
    assert.ok(res.citations.some((c) => /Pricing & Discount Authorization Policy/.test(c)));
    const deniedService = observedToolPayloads.find((p) => p.name === 'get_service_history');
    assert.ok(deniedService && /Forbidden/i.test(deniedService.result));
    const kbHit = observedToolPayloads.find((p) => p.name === 'search_knowledge_base');
    assert.ok(kbHit && kbHit.result.includes('5% standard discount'));

    // Upstream 403 error maps cleanly without leaking the secret key
    const authFailMock: AiInteractionClient = {
      interactions: {
        async create() {
          throw Object.assign(new Error('PERMISSION_DENIED for key AIzaSyFAKEKEY1234567890123456789'), { status: 403 });
        },
      },
    };
    await assert.rejects(
      () =>
        runEnterpriseAssistantChat({
          prompt: 'Hello',
          history: [],
          authContext: repAddis,
          dataset,
          aiClientOverride: authFailMock,
        }),
      (err: unknown) => {
        assert.ok(err instanceof AiConfigError);
        assert.doesNotMatch(err.message, /AIzaSy/);
        return true;
      },
    );

    // Upstream 404 model error maps cleanly to AiConfigError
    const notFoundMock: AiInteractionClient = {
      interactions: {
        async create() {
          throw Object.assign(new Error('NOT_FOUND: model not found'), { status: 404 });
        },
      },
    };
    await assert.rejects(
      () =>
        runEnterpriseAssistantChat({
          prompt: 'Hello',
          history: [],
          authContext: repAddis,
          dataset,
          aiClientOverride: notFoundMock,
        }),
      AiConfigError,
    );
  });
});
