import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import type { AddressInfo } from 'node:net';
import {
  createSessionSnapshotGuard,
  filterAuthorizedBranches,
  isRequestedBranchPermitted,
} from '../src/lib/sessionGuard.ts';
import { analyzeInventoryItem } from '../src/engines/forecasting.ts';
import { calculateQuotationDeterministic, type InstalledBaseIntelligence } from '../src/engines/pricingAndAssets.ts';
import { executeAiTool, type AiInteractionClient } from '../src/server/aiGateway.ts';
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
  type FilteredWorkspacePayload,
} from '../src/server/domainDataSource.ts';
import { EnterpriseRole } from '../src/types/enterprise.ts';

process.env.AMU_SKIP_SERVER_LISTEN = '1';
const { registerAuthAndWorkspaceRoutes, registerSecuredApiRoutes } = await import('../server.ts');

const WORKSPACE_ROOT = process.cwd();

test('Batch 2C.2: Removed operational Firestore write helpers and component Firestore mutations', () => {
  const enterpriseDataSrc = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'src', 'services', 'enterpriseData.ts'),
    'utf8',
  );
  for (const removedExport of [
    'saveDocumentWithTimestamps',
    'saveImmutableDoc',
    'seedSampleEnterpriseData',
    'writeBatch',
  ]) {
    assert.equal(
      new RegExp(`\\bexport\\s+(?:async\\s+)?(?:function|const|let|var)\\s+${removedExport}\\b`).test(
        enterpriseDataSrc,
      ),
      false,
      `${removedExport} must not be exported from src/services/enterpriseData.ts`,
    );
    assert.equal(
      new RegExp(`\\b${removedExport}\\b`).test(enterpriseDataSrc),
      false,
      `${removedExport} must not exist in src/services/enterpriseData.ts`,
    );
  }

  const componentDir = path.join(WORKSPACE_ROOT, 'src', 'components');
  const componentFiles = fs
    .readdirSync(componentDir)
    .filter((f) => f.endsWith('.tsx'))
    .map((f) => path.join(componentDir, f));

  for (const filePath of componentFiles) {
    const src = fs.readFileSync(filePath, 'utf8');
    const rel = path.relative(WORKSPACE_ROOT, filePath);
    assert.equal(
      src.includes('firebase/firestore'),
      false,
      `${rel} must not import firebase/firestore`,
    );
    assert.equal(
      /\b(setDoc|updateDoc|addDoc|deleteDoc|writeBatch|saveDocumentWithTimestamps|saveImmutableDoc)\b/.test(
        src,
      ),
      false,
      `${rel} must not execute Firestore write helpers directly`,
    );
    assert.equal(
      /\b(ALTA|Meridian|MERIDIAN)\b/.test(src),
      false,
      `${rel} must not contain stale ALTA or Meridian branding`,
    );
  }

  const appSrc = fs.readFileSync(path.join(WORKSPACE_ROOT, 'src', 'App.tsx'), 'utf8');
  assert.equal(/\b(ALTA|Meridian|MERIDIAN)\b/.test(appSrc), false, 'src/App.tsx must use AMU branding');

  const exportReportsSrc = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'src', 'utils', 'exportReports.ts'),
    'utf8',
  );
  assert.equal(exportReportsSrc.includes('AMU SALES INTELLIGENCE'), true);
  assert.equal(exportReportsSrc.includes('Odoo 18'), true);
  assert.equal(/\b(ALTA|Meridian|MERIDIAN)\b/.test(exportReportsSrc), false);

  const collectionRefs = [
    ...enterpriseDataSrc.matchAll(/\b(?:doc|collection)\(\s*db\s*,\s*['"]([^'"]+)['"]/g),
  ].map((m) => m[1]);
  for (const colName of collectionRefs) {
    assert.equal(
      ['users', 'auditLogs', 'aiConversations', 'advisoryDrafts'].includes(colName),
      true,
      `enterpriseData.ts may only reference app-native collections, found '${colName}'`,
    );
  }
});

test('Batch 2C.3: Session snapshot guard blocks stale auth and workspace updates across sign-out and account switch', () => {
  const guard = createSessionSnapshotGuard();

  // 1. User A signs in -> workspace request starts -> User A signs out mid-flight
  const seqA = guard.beginAuthTransition('uid_user_a');
  const wsA1 = guard.beginWorkspaceRequest();
  assert.equal(guard.isCurrentSession(seqA, 'uid_user_a', 'uid_user_a'), true);
  assert.equal(guard.isCurrentWorkspaceRequest(seqA, wsA1, 'uid_user_a', 'uid_user_a'), true);

  // User A signs out before wsA1 returns
  guard.beginAuthTransition(null);
  assert.equal(
    guard.isCurrentSession(seqA, 'uid_user_a', null),
    false,
    'Late auth resolution after sign-out must be rejected',
  );
  assert.equal(
    guard.isCurrentWorkspaceRequest(seqA, wsA1, 'uid_user_a', null),
    false,
    'Late workspace payload after sign-out must be rejected',
  );

  // 2. Rapid account switch: User A starts request, then User B signs in and starts request
  const seqA2 = guard.beginAuthTransition('uid_user_a');
  const wsA2 = guard.beginWorkspaceRequest();
  const seqB = guard.beginAuthTransition('uid_user_b');
  const wsB1 = guard.beginWorkspaceRequest();

  assert.equal(
    guard.isCurrentWorkspaceRequest(seqA2, wsA2, 'uid_user_a', 'uid_user_b'),
    false,
    'User A in-flight response must never overwrite User B state',
  );
  assert.equal(
    guard.isCurrentWorkspaceRequest(seqA2, wsA2, 'uid_user_a', 'uid_user_a'),
    false,
    'Stale sequence for User A must remain invalid after User B takes ownership',
  );
  assert.equal(guard.isCurrentSession(seqB, 'uid_user_b', 'uid_user_b'), true);
  assert.equal(guard.isCurrentWorkspaceRequest(seqB, wsB1, 'uid_user_b', 'uid_user_b'), true);

  // 3. Same user switches branch filter rapidly -> older workspace sequence is rejected
  const wsB2 = guard.beginWorkspaceRequest();
  assert.equal(guard.isCurrentWorkspaceRequest(seqB, wsB1, 'uid_user_b', 'uid_user_b'), false);
  assert.equal(guard.isCurrentWorkspaceRequest(seqB, wsB2, 'uid_user_b', 'uid_user_b'), true);

  // 4. Branch selector filtering helpers
  const allBranches = [
    { id: 'branch_addis_hq', name: 'Addis' },
    { id: 'branch_adama', name: 'Adama' },
    { id: 'branch_hawassa', name: 'Hawassa' },
  ];
  const singleBranchAuth = { allowAllBranches: false, allowedBranchIds: ['branch_adama'] };
  assert.deepEqual(
    filterAuthorizedBranches(allBranches, singleBranchAuth).map((b) => b.id),
    ['branch_adama'],
  );
  assert.equal(isRequestedBranchPermitted('branch_adama', singleBranchAuth), true);
  assert.equal(isRequestedBranchPermitted('branch_addis_hq', singleBranchAuth), false);
  assert.equal(isRequestedBranchPermitted('', singleBranchAuth), true);
  assert.deepEqual(
    filterAuthorizedBranches(allBranches, { allowAllBranches: true, allowedBranchIds: [] }).map(
      (b) => b.id,
    ),
    ['branch_addis_hq', 'branch_adama', 'branch_hawassa'],
  );
});

test('Batch 2C.3: Role, field-level, branch-level, advisory/draft, and synthetic provenance enforcement', async () => {
  resetServerAuthStateForTests();

  const tokenMap = new Map<string, VerifiedTokenClaims>([
    [
      'tok-admin',
      {
        uid: 'uid_admin',
        email: BOOTSTRAP_ADMIN_EMAIL,
        email_verified: true,
        name: 'System Admin',
      },
    ],
    [
      'tok-adama-rep',
      {
        uid: 'uid_adama_rep',
        email: 'adama.rep@amu.example',
        email_verified: true,
        name: 'Adama Rep',
      },
    ],
    [
      'tok-auditor',
      {
        uid: 'uid_auditor',
        email: 'auditor@amu.example',
        email_verified: true,
        name: 'Auditor',
      },
    ],
    [
      'tok-warehouse',
      {
        uid: 'uid_warehouse',
        email: 'warehouse@amu.example',
        email_verified: true,
        name: 'Warehouse Officer',
      },
    ],
    [
      'tok-asset',
      {
        uid: 'uid_asset',
        email: 'asset@amu.example',
        email_verified: true,
        name: 'Asset Manager',
      },
    ],
    [
      'tok-finance',
      {
        uid: 'uid_finance',
        email: 'finance@amu.example',
        email_verified: true,
        name: 'Finance Officer',
      },
    ],
  ]);

  setServerUserAssignment({
    uid: 'uid_adama_rep',
    email: 'adama.rep@amu.example',
    role: EnterpriseRole.SALES_REP,
    branchId: 'branch_adama',
    actorUid: 'uid_admin',
  });
  setServerUserAssignment({
    uid: 'uid_warehouse',
    email: 'warehouse@amu.example',
    role: EnterpriseRole.WAREHOUSE_OFFICER,
    branchId: 'branch_addis_hq',
    actorUid: 'uid_admin',
  });
  setServerUserAssignment({
    uid: 'uid_asset',
    email: 'asset@amu.example',
    role: EnterpriseRole.ASSET_MANAGER,
    branchId: 'branch_addis_hq',
    actorUid: 'uid_admin',
  });
  setServerUserAssignment({
    uid: 'uid_finance',
    email: 'finance@amu.example',
    role: EnterpriseRole.FINANCE_OFFICER,
    branchId: 'branch_addis_hq',
    actorUid: 'uid_admin',
  });

  const mockAiClient: AiInteractionClient = {
    interactions: {
      async create(params) {
        if (params.response_format) {
          return {
            output_text: JSON.stringify({
              headline: 'Executive Briefing',
              actualPerformanceSummary: 'Performance summary.',
              forecastAndRiskOutlook: 'Outlook summary.',
              prioritizedActions: [],
            }),
          };
        }
        return {
          output_text: 'Synthetic Demo advisory response.',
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
    // 1. Unauthenticated access blocked everywhere
    for (const [method, ep] of [
      ['GET', '/api/auth/me'],
      ['GET', '/api/workspace'],
      ['POST', '/api/pricing/calculate'],
      ['POST', '/api/analytics/forecast'],
      ['POST', '/api/ai/chat'],
      ['POST', '/api/ai/briefing'],
      ['POST', '/api/ai/outreach'],
    ] as const) {
      const r = await fetch(`${baseUrl}${ep}`, {
        method,
        headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
        body: method === 'POST' ? JSON.stringify({}) : undefined,
      });
      assert.equal(r.status, 401, `${method} ${ep} must require authentication`);
    }

    // 2. Single-branch Adama rep cannot access Addis HQ data across any endpoint
    const rWsForbidden = await fetch(`${baseUrl}/api/workspace?branchId=branch_addis_hq`, {
      headers: { Authorization: 'Bearer tok-adama-rep' },
    });
    assert.equal(rWsForbidden.status, 403);

    const rPriceForbidden = await fetch(`${baseUrl}/api/pricing/calculate`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-adama-rep', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestedItems: [{ sku: 'MFP-5200-NET', quantity: 1 }],
        branchId: 'branch_addis_hq',
      }),
    });
    assert.equal(rPriceForbidden.status, 403);

    const rForecastForbidden = await fetch(`${baseUrl}/api/analytics/forecast`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-adama-rep', 'Content-Type': 'application/json' },
      body: JSON.stringify({ sku: 'MFP-5200-NET', branchId: 'branch_addis_hq', horizonDays: 30 }),
    });
    assert.equal(rForecastForbidden.status, 403);

    const rOutreachForbidden = await fetch(`${baseUrl}/api/ai/outreach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-adama-rep', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerId: 'cust_demo_bank', // belongs to branch_addis_hq
        consumableSku: 'TNR-528-HY',
        channel: 'Email',
      }),
    });
    assert.equal(rOutreachForbidden.status, 403);

    // 3. Authorized Adama workspace returns synthetic provenance + strict branch scoping + redacted costs
    const rWsAdama = await fetch(`${baseUrl}/api/workspace`, {
      headers: { Authorization: 'Bearer tok-adama-rep' },
    });
    assert.equal(rWsAdama.status, 200);
    const wsAdama = (await rWsAdama.json()) as FilteredWorkspacePayload;
    assert.equal(wsAdama.provenance.isSynthetic, true);
    assert.equal(wsAdama.provenance.authoritativeForBusinessOps, false);
    assert.equal(wsAdama.redactions.costsAndMarginsRedacted, true);
    assert.equal(wsAdama.redactions.serviceCostsRedacted, true);
    assert.equal(wsAdama.redactions.integrationEndpointsRedacted, true);
    assert.deepEqual(
      wsAdama.branches.map((b) => b.id),
      ['branch_adama'],
    );
    assert.ok(wsAdama.products.every((p) => !('costPrice' in p) && !('grossMarginPct' in p)));
    assert.ok(wsAdama.purchaseOrders.every((po) => !('unitCost' in po) && !('totalCost' in po)));
    assert.ok(wsAdama.quotations.every((q) => !('estimatedMarginPct' in q)));
    assert.ok(wsAdama.integrations.every((i) => !('endpointUrl' in i)));

    // Client-side pricing & inventory helpers keep redactions clean (undefined, not NaN or 0)
    const invHealth = analyzeInventoryItem(wsAdama.inventory[0], wsAdama.products[0]);
    assert.equal(invHealth.stockValue, undefined);
    assert.equal(invHealth.excessStockValue, undefined);

    const quoteDraft = calculateQuotationDeterministic(
      [{ productId: wsAdama.products[0].id, quantity: 2 }],
      wsAdama.products,
      wsAdama.inventory,
      'branch_adama',
      5,
    );
    assert.equal(quoteDraft.estimatedMarginPct, undefined);
    assert.equal(Number.isNaN(quoteDraft.totalAmount), false);

    // 4. Asset Manager cannot see laborCost or serviceCost in /api/workspace or lifecycle output
    const rWsAsset = await fetch(`${baseUrl}/api/workspace`, {
      headers: { Authorization: 'Bearer tok-asset' },
    });
    assert.equal(rWsAsset.status, 200);
    const wsAsset = (await rWsAsset.json()) as FilteredWorkspacePayload;
    assert.ok(wsAsset.serviceRecords.length > 0);
    for (const srv of wsAsset.serviceRecords) {
      assert.equal('laborCost' in srv, false);
      assert.equal('serviceCost' in srv, false);
    }
    const rInstalledBase = await fetch(`${baseUrl}/api/installed-base/intelligence`, {
      headers: { Authorization: 'Bearer tok-asset' },
    });
    assert.equal(rInstalledBase.status, 200);
    const installedBase = (await rInstalledBase.json()) as InstalledBaseIntelligence;
    const servicedAsset = installedBase.assets.find((asset) => asset.serviceCount > 0);
    assert.ok(servicedAsset, 'Expected at least one assessed asset with service records in Addis HQ');
    assert.equal(servicedAsset.customerName, 'Customer PII restricted');
    assert.equal(servicedAsset.location, 'Location restricted');
    assert.equal('totalServiceCost' in servicedAsset, false);

    // 5. Auditor, Warehouse Officer, and Finance Officer redactions match matrix
    for (const tok of ['tok-auditor', 'tok-warehouse']) {
      const r = await fetch(`${baseUrl}/api/workspace`, {
        headers: { Authorization: `Bearer ${tok}` },
      });
      assert.equal(r.status, 200);
      const ws = (await r.json()) as FilteredWorkspacePayload;
      assert.equal(ws.redactions.costsAndMarginsRedacted, true);
      assert.equal(ws.redactions.customerPiiRedacted, true);
      assert.ok(ws.customers.every((c) => !('contactEmail' in c) && !('contactPhone' in c)));
      assert.ok(ws.replenishmentOpportunities.every((o) => !('draftMessage' in o)));
    }

    const rWsFinance = await fetch(`${baseUrl}/api/workspace`, {
      headers: { Authorization: 'Bearer tok-finance' },
    });
    assert.equal(rWsFinance.status, 200);
    const wsFinance = (await rWsFinance.json()) as FilteredWorkspacePayload;
    assert.equal(wsFinance.redactions.costsAndMarginsRedacted, false);
    assert.equal(wsFinance.redactions.customerPiiRedacted, true);
    assert.equal(wsFinance.redactions.integrationEndpointsRedacted, true);
    assert.ok(typeof wsFinance.products[0].costPrice === 'number');
    assert.ok(wsFinance.customers.every((c) => !('contactEmail' in c)));

    // 6. System Admin sees all branches and integration endpoints
    const rWsAdmin = await fetch(`${baseUrl}/api/workspace`, {
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(rWsAdmin.status, 200);
    const wsAdmin = (await rWsAdmin.json()) as FilteredWorkspacePayload;
    assert.equal(wsAdmin.viewer.allowAllBranches, true);
    assert.equal(wsAdmin.branches.length, 3);
    assert.equal(wsAdmin.redactions.integrationEndpointsRedacted, false);
    assert.ok(wsAdmin.integrations.some((i) => typeof i.endpointUrl === 'string'));

    // 7. Advisory-only AI tools & endpoints preserve Odoo 18 ownership boundary
    const adminCtx = resolveServerAuthContext(tokenMap.get('tok-admin')!);
    const repCtx = resolveServerAuthContext(tokenMap.get('tok-adama-rep')!);
    const fullDomainData = await defaultDomainDataSource.loadDomainDataset(adminCtx);

    const poDisabled = executeAiTool(
      'propose_purchase_order',
      { sku: 'MFP-5200-NET', quantity: 5, rationale: 'Replenish' },
      adminCtx,
      fullDomainData,
    ) as { error: string };
    assert.match(poDisabled.error, /Odoo 18|disabled/i);

    const quoteRepTool = executeAiTool(
      'propose_quotation_draft',
      {
        customerName: 'Demo Horizon Logistics',
        branchId: 'branch_adama',
        items: [{ sku: 'MFP-5200-NET', quantity: 2 }],
      },
      repCtx,
      fullDomainData,
    ) as Record<string, unknown>;
    assert.equal(quoteRepTool.advisoryOnly, true);
    assert.equal(quoteRepTool.officialSystemOfRecord, 'Odoo 18');
    assert.equal('estimatedMarginPct' in quoteRepTool, false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
