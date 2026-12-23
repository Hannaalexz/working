import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ADMIN_NAVIGATION,
  PRIMARY_NAVIGATION,
  canNavigateTo,
  getNavigationTitle,
} from '../src/navigation.ts';
import {
  deleteAdvisoryDraft,
  firestoreAdvisoryDraftRepository,
  firestoreUserPreferencesRepository,
  listAdvisoryDrafts,
  loadUserPreferences,
  saveAdvisoryDraft,
  saveUserPreferences,
  setAdvisoryDraftRepository,
  setUserPreferencesRepository,
  sortAdvisoryDrafts,
  sortConversationsChronologically,
  sortMessagesChronologically,
} from '../src/services/enterpriseData.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type AdvisoryDraftRecord,
  type UserWorkspacePreferences,
} from '../src/types/enterprise.ts';

const WORKSPACE_ROOT = process.cwd();

function readWorkspaceFile(...segments: string[]): string {
  return fs.readFileSync(path.join(WORKSPACE_ROOT, ...segments), 'utf8');
}

test('Phase 1: enterpriseData forwards goodsReceipts and removes silent client metric fallback', () => {
  const src = readWorkspaceFile('src', 'services', 'enterpriseData.ts');
  assert.match(src, /goodsReceipts:\s*serverWorkspace\.goodsReceipts\s*\?\?\s*\[\]/);
  assert.equal(src.includes('computeEnterpriseMetricsSummary'), false);
});

test('Phase 1: conversation, message, and advisory draft chronological sorters handle mixed timestamps', () => {
  const conversations = sortConversationsChronologically([
    {
      id: 'conv_old',
      ownerUid: 'u1',
      title: 'Old',
      moduleContext: 'overview',
      updatedAt: '2026-10-01T10:00:00.000Z',
    },
    {
      id: 'conv_new',
      ownerUid: 'u1',
      title: 'New',
      moduleContext: 'sales',
      updatedAt: { seconds: 1796000000, nanoseconds: 0 },
    },
    {
      id: 'conv_mid',
      ownerUid: 'u1',
      title: 'Mid',
      moduleContext: 'inventory',
      updatedAt: { toMillis: () => Date.parse('2026-11-01T10:00:00.000Z') },
    },
  ]);
  assert.deepEqual(
    conversations.map((c) => c.id),
    ['conv_new', 'conv_mid', 'conv_old'],
  );

  const messages = sortMessagesChronologically([
    {
      id: 'msg_2',
      ownerUid: 'u1',
      role: 'assistant',
      content: 'Second',
      createdAt: '2026-11-01T10:01:00.000Z',
    },
    {
      id: 'msg_1',
      ownerUid: 'u1',
      role: 'user',
      content: 'First',
      createdAt: '2026-11-01T10:00:00.000Z',
    },
  ]);
  assert.deepEqual(
    messages.map((m) => m.id),
    ['msg_1', 'msg_2'],
  );

  const drafts = sortAdvisoryDrafts([
    {
      id: 'd_old',
      ownerUid: 'u1',
      branchId: 'branch_addis_hq',
      draftType: 'quotation',
      title: 'Older',
      status: 'Draft',
      payloadJson: '{}',
      updatedAt: '2026-10-10T00:00:00.000Z',
    },
    {
      id: 'd_new',
      ownerUid: 'u1',
      branchId: 'branch_addis_hq',
      draftType: 'quotation',
      title: 'Newer',
      status: 'Draft',
      payloadJson: '{}',
      updatedAt: '2026-12-10T00:00:00.000Z',
    },
  ]);
  assert.deepEqual(
    drafts.map((d) => d.id),
    ['d_new', 'd_old'],
  );
});

test('Phase 1: advisory draft and user preferences repositories are pluggable and database-independent', async () => {
  const store = new Map<string, AdvisoryDraftRecord>();
  setAdvisoryDraftRepository({
    async listDrafts(uid, draftType) {
      return sortAdvisoryDrafts(
        Array.from(store.values()).filter(
          (r) => r.ownerUid === uid && (!draftType || r.draftType === draftType),
        ),
      );
    },
    async saveDraft(uid, input) {
      const record: AdvisoryDraftRecord = {
        id: input.id,
        ownerUid: uid,
        branchId: input.branchId,
        draftType: input.draftType,
        title: input.title,
        status: 'Draft',
        payloadJson: input.payloadJson,
        updatedAt: new Date().toISOString(),
      };
      store.set(input.id, record);
      return record;
    },
    async deleteDraft(uid, draftId) {
      const existing = store.get(draftId);
      if (existing?.ownerUid === uid) store.delete(draftId);
    },
  });

  try {
    await saveAdvisoryDraft('user_a', {
      id: 'draft_1',
      branchId: 'branch_addis_hq',
      draftType: 'quotation',
      title: 'Advisory Quote A',
      payloadJson: JSON.stringify({ items: [] }),
    });
    await saveAdvisoryDraft('user_b', {
      id: 'draft_2',
      branchId: 'branch_hawassa',
      draftType: 'solution',
      title: 'Solution B',
      payloadJson: JSON.stringify({ items: [] }),
    });

    const userAQuotes = await listAdvisoryDrafts('user_a', 'quotation');
    assert.equal(userAQuotes.length, 1);
    assert.equal(userAQuotes[0]?.id, 'draft_1');

    await deleteAdvisoryDraft('user_a', 'draft_2'); // must not delete user_b draft
    const userBSolutions = await listAdvisoryDrafts('user_b', 'solution');
    assert.equal(userBSolutions.length, 1);

    await deleteAdvisoryDraft('user_a', 'draft_1');
    assert.equal((await listAdvisoryDrafts('user_a')).length, 0);
  } finally {
    setAdvisoryDraftRepository(firestoreAdvisoryDraftRepository);
  }

  let savedPrefs: UserWorkspacePreferences | null = null;
  setUserPreferencesRepository({
    async loadPreferences(uid) {
      return savedPrefs?.ownerUid === uid ? savedPrefs : null;
    },
    async savePreferences(uid, prefs) {
      savedPrefs = {
        ownerUid: uid,
        ...prefs,
        updatedAt: new Date().toISOString(),
      };
      return savedPrefs;
    },
  });

  try {
    await saveUserPreferences('user_a', {
      preferredBranchId: 'branch_addis_hq',
      theme: 'light',
      defaultHorizonDays: 90,
    });
    assert.equal((await loadUserPreferences('user_a'))?.defaultHorizonDays, 90);
    assert.equal(await loadUserPreferences('user_b'), null);
  } finally {
    setUserPreferencesRepository(firestoreUserPreferencesRepository);
  }
});

test('Phase 1: navigation supports Knowledge Library shortcut without changing primary/admin arrays', () => {
  assert.equal(getNavigationTitle('knowledge'), 'Product Catalogue');
  assert.equal(
    canNavigateTo('knowledge', ROLE_PERMISSIONS[EnterpriseRole.AUDITOR], EnterpriseRole.AUDITOR),
    true,
  );
  assert.equal(PRIMARY_NAVIGATION.some((item) => (item.key as string) === 'knowledge'), false);
  assert.equal(ADMIN_NAVIGATION.some((item) => (item.key as string) === 'knowledge'), false);
});

test('Phase 1: duplicate pricing handler/catalog tab removed and views use server endpoints', () => {
  const salesSrc = readWorkspaceFile('src', 'components', 'SalesQuotationsView.tsx');
  const pricingHandlerDecls = salesSrc.match(/function handleVerifyPricingOnServer\s*\(/g) ?? [];
  assert.equal(pricingHandlerDecls.length, 1);
  assert.equal(salesSrc.includes("activeTab === 'catalog'"), false);
  assert.equal(salesSrc.includes('/api/sales-copilot/quotation-draft'), true);
  assert.equal(salesSrc.includes('listAdvisoryDrafts'), true);

  const overviewSrc = readWorkspaceFile('src', 'components', 'OverviewView.tsx');
  assert.equal(overviewSrc.includes('computeEnterpriseMetricsSummary'), false);
  assert.equal(overviewSrc.includes('/api/analytics/summary'), true);

  const reportsSrc = readWorkspaceFile('src', 'components', 'ReportsIntegrationsAdminView.tsx');
  assert.equal(reportsSrc.includes('computeEnterpriseMetricsSummary'), false);
  assert.equal(reportsSrc.includes('/api/analytics/summary'), true);
  assert.equal(reportsSrc.includes('/api/health'), true);

  const customersSrc = readWorkspaceFile('src', 'components', 'CustomersRetentionView.tsx');
  assert.equal(customersSrc.includes('/api/sales-copilot/opportunities'), true);
  assert.equal(customersSrc.includes('OutreachDraftModal'), true);

  const outreachSrc = readWorkspaceFile('src', 'components', 'OutreachDraftModal.tsx');
  assert.equal(outreachSrc.includes('/api/ai/outreach'), true);

  const aiSrc = readWorkspaceFile('src', 'components', 'AiAssistantView.tsx');
  assert.equal(aiSrc.includes('/api/knowledge/reindex'), true);

  const productSrc = readWorkspaceFile('src', 'components', 'ProductIntelligenceView.tsx');
  assert.equal(productSrc.includes('listAdvisoryDrafts'), true);
  assert.equal(productSrc.includes('onSendSolutionToQuotation'), true);

  const assetsSrc = readWorkspaceFile('src', 'components', 'AssetsServiceView.tsx');
  assert.equal(assetsSrc.includes('OutreachDraftModal'), true);
  assert.equal(assetsSrc.includes('onOpenCustomer360'), true);
});

test('Phase 1: firestore.rules hardens advisoryDrafts with owner isolation and bounded list query', () => {
  const rules = readWorkspaceFile('firestore.rules');
  assert.match(rules, /function isValidAdvisoryDraft\(data, draftId\)/);
  assert.match(
    rules,
    /match \/advisoryDrafts\/\{draftId\}[\s\S]*allow get: if isSignedIn\(\) && isValidId\(draftId\) && existing\(\)\.ownerUid == request\.auth\.uid;/,
  );
  assert.match(
    rules,
    /match \/advisoryDrafts\/\{draftId\}[\s\S]*allow list: if isSignedIn\(\) && resource\.data\.ownerUid == request\.auth\.uid && request\.query\.limit <= 50;/,
  );
  assert.match(
    rules,
    /match \/advisoryDrafts\/\{draftId\}[\s\S]*incoming\(\)\.draftType == existing\(\)\.draftType[\s\S]*affectedKeys\(\)\.hasOnly\(\['branchId', 'title', 'status', 'payloadJson', 'updatedAt'\]\);/,
  );
  assert.match(rules, /data\.status == 'Draft'/);
});

test('Phase 1 Stabilization: authenticated HTTP workflows enforce RBAC, consent, draft-only outreach, redaction, branch isolation, and empty states', async () => {
  process.env.AMU_SKIP_SERVER_LISTEN = '1';
  const expressMod = await import('express');
  const express = expressMod.default;
  const {
    BOOTSTRAP_ADMIN_EMAIL,
    buildRequireAuth,
    resetServerAuthStateForTests,
    setServerUserAssignment,
  } = await import('../src/server/authMiddleware.ts');
  const { SyntheticDemoDomainDataSource } = await import('../src/server/domainDataSource.ts');
  const { registerAuthAndWorkspaceRoutes, registerSecuredApiRoutes } = await import('../server.ts');

  resetServerAuthStateForTests();
  const tokens = new Map<string, { uid: string; email: string; email_verified: boolean }>([
    ['tok-admin', { uid: 'uid_p1_admin', email: BOOTSTRAP_ADMIN_EMAIL, email_verified: true }],
    ['tok-sales', { uid: 'uid_p1_sales', email: 'sales.p1@amu.example', email_verified: true }],
    ['tok-warehouse', { uid: 'uid_p1_wh', email: 'wh.p1@amu.example', email_verified: true }],
    ['tok-auditor', { uid: 'uid_p1_aud', email: 'auditor.p1@amu.example', email_verified: true }],
  ]);

  setServerUserAssignment({
    uid: 'uid_p1_admin',
    email: BOOTSTRAP_ADMIN_EMAIL,
    role: EnterpriseRole.SYSTEM_ADMIN,
    branchId: 'branch_addis_hq',
    allowedBranchIds: [],
    actorUid: 'system',
  });
  setServerUserAssignment({
    uid: 'uid_p1_sales',
    email: 'sales.p1@amu.example',
    role: EnterpriseRole.SALES_REP,
    branchId: 'branch_addis_hq',
    allowedBranchIds: ['branch_addis_hq'],
    actorUid: 'uid_p1_admin',
  });
  setServerUserAssignment({
    uid: 'uid_p1_wh',
    email: 'wh.p1@amu.example',
    role: EnterpriseRole.WAREHOUSE_OFFICER,
    branchId: 'branch_addis_hq',
    allowedBranchIds: ['branch_addis_hq'],
    actorUid: 'uid_p1_admin',
  });
  setServerUserAssignment({
    uid: 'uid_p1_aud',
    email: 'auditor.p1@amu.example',
    role: EnterpriseRole.AUDITOR,
    branchId: 'branch_addis_hq',
    allowedBranchIds: ['branch_addis_hq'],
    actorUid: 'uid_p1_admin',
  });

  const authMiddleware = buildRequireAuth(async (token) => {
    const claims = tokens.get(token);
    if (!claims) throw new Error('Invalid test token');
    return claims;
  });

  let reindexCalls = 0;
  const mockKnowledgeService = {
    async listAuthorizedDocuments() {
      return [];
    },
    async reindexAllDocuments() {
      reindexCalls += 1;
      return {
        reindexedDocs: 3,
        totalVectors: 12,
        indexConfig: { modelId: 'deterministic-test', dimensions: 384, indexVersion: 1 },
      };
    },
  };

  const app = express();
  app.use(express.json());
  const dataSource = new SyntheticDemoDomainDataSource();
  registerAuthAndWorkspaceRoutes(app, {
    authMiddleware,
    dataSource,
    knowledgeService: mockKnowledgeService as never,
  });
  registerSecuredApiRoutes(app, {
    authMiddleware,
    dataSource,
    knowledgeService: mockKnowledgeService as never,
  });

  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Authorized advisory quotation draft (margin redacted for SALES_REP)
    const draftRes = await fetch(`${baseUrl}/api/sales-copilot/quotation-draft`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sales', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerId: 'cust_demo_bank',
        branchId: 'branch_addis_hq',
        items: [{ sku: 'MFP-5200-NET', quantity: 2 }],
        discountPct: 5,
        deliveryFee: 50,
      }),
    });
    assert.equal(draftRes.status, 201);
    const draftBody = (await draftRes.json()) as Record<string, unknown>;
    assert.equal(draftBody.advisoryOnly, true);
    assert.equal(draftBody.status, 'Draft');
    assert.equal(draftBody.officialSystemOfRecord, 'Odoo 18');
    assert.equal('estimatedMarginPct' in draftBody, false, 'Margin must be redacted for SALES_REP');

    // 2. Outreach draft: draft-only, no auto-send, consent & role & branch enforced
    const outreachOk = await fetch(`${baseUrl}/api/ai/outreach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sales', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerId: 'cust_demo_bank',
        channel: 'CRM Notification',
        consumableSku: 'HP-89X-BLK',
        recommendedQty: 3,
      }),
    });
    assert.equal(outreachOk.status, 200);
    const outreachBody = (await outreachOk.json()) as Record<string, unknown>;
    assert.equal(outreachBody.status, 'DRAFT_ONLY_NOT_SENT');
    assert.equal(outreachBody.sent, false);
    assert.equal(outreachBody.requiresHumanReview, true);

    const smsDenied = await fetch(`${baseUrl}/api/ai/outreach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sales', 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId: 'cust_demo_uni', channel: 'SMS' }),
    });
    assert.equal(smsDenied.status, 403, 'Unconsented SMS channel must be rejected');

    const crossBranchOutreach = await fetch(`${baseUrl}/api/ai/outreach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sales', 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId: 'cust_demo_logistics', channel: 'CRM Notification' }),
    });
    assert.equal(crossBranchOutreach.status, 403, 'Cross-branch outreach must be rejected');

    const warehouseOutreach = await fetch(`${baseUrl}/api/ai/outreach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-warehouse', 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId: 'cust_demo_bank', channel: 'CRM Notification' }),
    });
    assert.equal(warehouseOutreach.status, 403, 'Role without viewCustomerPii must be rejected');

    // 3. Knowledge Library reindex: admin allowed, non-admins rejected
    const salesReindex = await fetch(`${baseUrl}/api/knowledge/reindex`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sales' },
    });
    assert.equal(salesReindex.status, 403);

    const auditorReindex = await fetch(`${baseUrl}/api/knowledge/reindex`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-auditor' },
    });
    assert.equal(auditorReindex.status, 403);

    const adminReindex = await fetch(`${baseUrl}/api/knowledge/reindex`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(adminReindex.status, 200);
    const reindexBody = (await adminReindex.json()) as { reindexedDocs: number; totalVectors: number };
    assert.equal(reindexBody.reindexedDocs, 3);
    assert.equal(reindexBody.totalVectors, 12);
    assert.equal(reindexCalls, 1);

    // 4. Branch isolation & PII/margin redaction on workspace and analytics summary
    const crossBranchSummary = await fetch(`${baseUrl}/api/analytics/summary?branchId=branch_adama`, {
      headers: { Authorization: 'Bearer tok-sales' },
    });
    assert.equal(crossBranchSummary.status, 403);

    const whWorkspace = await fetch(`${baseUrl}/api/workspace?branchId=branch_addis_hq`, {
      headers: { Authorization: 'Bearer tok-warehouse' },
    });
    assert.equal(whWorkspace.status, 200);
    const whBody = (await whWorkspace.json()) as {
      customers: Array<Record<string, unknown>>;
      products: Array<Record<string, unknown>>;
      redactions: { customerPiiRedacted: boolean; costsAndMarginsRedacted: boolean };
    };
    assert.equal(whBody.redactions.customerPiiRedacted, true);
    assert.equal(whBody.redactions.costsAndMarginsRedacted, true);
    assert.ok(whBody.products.every((p) => !('costPrice' in p)));
    assert.ok(whBody.customers.every((c) => !('contactEmail' in c) && !('contactPhone' in c)));

    // 5. Missing customer returns 404 honestly
    const missingCustomerOutreach = await fetch(`${baseUrl}/api/ai/outreach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sales', 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId: 'cust_does_not_exist', channel: 'CRM Notification' }),
    });
    assert.equal(missingCustomerOutreach.status, 404);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // 6. Empty data source produces zero fabricated opportunities or trends
  const emptyApp = express();
  emptyApp.use(express.json());
  const emptySource = {
    mode: 'synthetic-demo' as const,
    async loadDomainDataset() {
      return {
        provenance: {
          source: 'synthetic-demo' as const,
          isSynthetic: true,
          authoritativeForBusinessOps: false,
          label: 'Empty test dataset',
          note: '',
          referenceDate: '2026-12-18',
          missingDataWarnings: [],
        },
        branches: [],
        products: [],
        inventory: [],
        purchaseOrders: [],
        customers: [],
        quotations: [],
        salesOrders: [],
        replenishmentOpportunities: [],
        assets: [],
        serviceRecords: [],
        goodsReceipts: [],
        knowledgeDocs: [],
        integrations: [],
      };
    },
  };
  registerAuthAndWorkspaceRoutes(emptyApp, {
    authMiddleware,
    dataSource: emptySource as never,
    knowledgeService: mockKnowledgeService as never,
  });
  registerSecuredApiRoutes(emptyApp, {
    authMiddleware,
    dataSource: emptySource as never,
    knowledgeService: mockKnowledgeService as never,
  });
  const emptyServer = emptyApp.listen(0);
  await new Promise<void>((resolve) => emptyServer.once('listening', resolve));
  const emptyUrl = `http://127.0.0.1:${(emptyServer.address() as { port: number }).port}`;
  try {
    const oppRes = await fetch(`${emptyUrl}/api/sales-copilot/opportunities`, {
      headers: { Authorization: 'Bearer tok-sales' },
    });
    assert.equal(oppRes.status, 200);
    const oppBody = (await oppRes.json()) as { opportunities: unknown[] };
    assert.equal(oppBody.opportunities.length, 0);

    const sumRes = await fetch(`${emptyUrl}/api/analytics/summary`, {
      headers: { Authorization: 'Bearer tok-sales' },
    });
    assert.equal(sumRes.status, 200);
    const sumBody = (await sumRes.json()) as {
      summary: {
        sales: { revenue: number; orderCount: number; revenueTrend: unknown[] };
      };
    };
    assert.equal(sumBody.summary.sales.revenue, 0);
    assert.equal(sumBody.summary.sales.orderCount, 0);
    assert.equal(sumBody.summary.sales.revenueTrend.length, 0);
  } finally {
    await new Promise<void>((resolve) => emptyServer.close(() => resolve()));
  }
});
