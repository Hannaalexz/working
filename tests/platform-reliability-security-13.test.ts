import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import rateLimit from 'express-rate-limit';
import {
  buildRequireAuth,
  queryServerAuthAuditEvents,
  resetServerAuthStateForTests,
  setServerUserAssignment,
  type VerifiedTokenClaims,
} from '../src/server/authMiddleware.ts';
import { defaultDomainDataSource, type DomainDataSource } from '../src/server/domainDataSource.ts';
import { canNavigateTo, getVisibleNavigation } from '../src/navigation.ts';
import { EnterpriseRole, ROLE_PERMISSIONS } from '../src/types/enterprise.ts';

process.env.AMU_SKIP_SERVER_LISTEN = '1';
const {
  registerApiFallbackHandlers,
  registerAuthAndWorkspaceRoutes,
  registerSecuredApiRoutes,
} = await import('../server.ts');

async function startBatch13TestServer(options: {
  dataSource?: DomainDataSource;
  withRateLimit?: boolean;
} = {}) {
  resetServerAuthStateForTests();

  const users: Array<{
    uid: string;
    token: string;
    email: string;
    role: EnterpriseRole;
    branchId: string;
    allowedBranchIds: string[];
    emailVerified?: boolean;
    active?: boolean;
  }> = [
    {
      uid: 'uid_admin',
      token: 'tok-admin',
      email: 'sysadmin@amu.example',
      role: EnterpriseRole.SYSTEM_ADMIN,
      branchId: 'branch_addis_hq',
      allowedBranchIds: ['branch_addis_hq', 'branch_adama', 'branch_hawassa', 'branch_bahirdar'],
    },
    {
      uid: 'uid_exec',
      token: 'tok-exec',
      email: 'exec@amu.example',
      role: EnterpriseRole.EXECUTIVE,
      branchId: 'branch_addis_hq',
      allowedBranchIds: ['branch_addis_hq', 'branch_adama', 'branch_hawassa', 'branch_bahirdar'],
    },
    {
      uid: 'uid_sales',
      token: 'tok-sales',
      email: 'sales@amu.example',
      role: EnterpriseRole.SALES_REP,
      branchId: 'branch_adama',
      allowedBranchIds: ['branch_adama'],
    },
    {
      uid: 'uid_finance',
      token: 'tok-finance',
      email: 'finance@amu.example',
      role: EnterpriseRole.FINANCE_OFFICER,
      branchId: 'branch_adama',
      allowedBranchIds: ['branch_adama'],
    },
    {
      uid: 'uid_inventory',
      token: 'tok-inventory',
      email: 'inventory@amu.example',
      role: EnterpriseRole.INVENTORY_MANAGER,
      branchId: 'branch_adama',
      allowedBranchIds: ['branch_adama'],
    },
    {
      uid: 'uid_asset',
      token: 'tok-asset',
      email: 'asset@amu.example',
      role: EnterpriseRole.ASSET_MANAGER,
      branchId: 'branch_adama',
      allowedBranchIds: ['branch_adama'],
    },
    {
      uid: 'uid_procurement',
      token: 'tok-procurement',
      email: 'procurement@amu.example',
      role: EnterpriseRole.PROCUREMENT_OFFICER,
      branchId: 'branch_adama',
      allowedBranchIds: ['branch_adama'],
    },
    {
      uid: 'uid_auditor',
      token: 'tok-auditor',
      email: 'auditor@amu.example',
      role: EnterpriseRole.AUDITOR,
      branchId: 'branch_adama',
      allowedBranchIds: ['branch_adama'],
    },
    {
      uid: 'uid_inactive',
      token: 'tok-inactive',
      email: 'inactive@amu.example',
      role: EnterpriseRole.SALES_REP,
      branchId: 'branch_adama',
      allowedBranchIds: ['branch_adama'],
      active: false,
    },
    {
      uid: 'uid_unverified',
      token: 'tok-unverified',
      email: 'unverified@amu.example',
      role: EnterpriseRole.AUDITOR,
      branchId: 'branch_adama',
      allowedBranchIds: ['branch_adama'],
      emailVerified: false,
    },
  ];

  const claimsByToken = new Map<string, VerifiedTokenClaims>();
  for (const u of users) {
    claimsByToken.set(u.token, {
      uid: u.uid,
      email: u.email,
      email_verified: u.emailVerified ?? true,
      name: u.role,
    });
    if (u.emailVerified !== false) {
      setServerUserAssignment({
        uid: u.uid,
        email: u.email,
        displayName: u.role,
        role: u.role,
        branchId: u.branchId,
        allowedBranchIds: u.allowedBranchIds,
        active: u.active ?? true,
        actorUid: 'uid_seed',
      });
    }
  }

  const testAuth = buildRequireAuth(async (token) => {
    const claims = claimsByToken.get(token);
    if (!claims) throw new Error('Invalid or expired Firebase ID token');
    return claims;
  });

  const app = express();
  app.use(express.json({ limit: '1mb' }));
  if (options.withRateLimit) {
    app.use(
      '/api',
      rateLimit({
        windowMs: 60_000,
        max: 3,
        standardHeaders: true,
        legacyHeaders: false,
        message: { error: 'Rate limit exceeded. Please retry shortly.' },
      }),
    );
  }
  const ds = options.dataSource ?? defaultDomainDataSource;
  registerAuthAndWorkspaceRoutes(app, { authMiddleware: testAuth, dataSource: ds });
  registerSecuredApiRoutes(app, { authMiddleware: testAuth, dataSource: ds });
  registerApiFallbackHandlers(app);

  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

test('Batch 13 — authentication rejections: missing, invalid, unverified, and inactive tokens', async () => {
  const srv = await startBatch13TestServer();
  try {
    const noHeader = await fetch(`${srv.baseUrl}/api/auth/me`);
    assert.equal(noHeader.status, 401);

    const badToken = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Authorization: 'Bearer expired-token-xyz' },
    });
    assert.equal(badToken.status, 401);

    const unverified = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Authorization: 'Bearer tok-unverified' },
    });
    assert.equal(unverified.status, 403);

    const inactive = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Authorization: 'Bearer tok-inactive' },
    });
    assert.equal(inactive.status, 403);

    const valid = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Authorization: 'Bearer tok-sales' },
    });
    assert.equal(valid.status, 200);
    const body = (await valid.json()) as { authContext: { role: EnterpriseRole } };
    assert.equal(body.authContext.role, EnterpriseRole.SALES_REP);
  } finally {
    await srv.close();
  }
});

test('Batch 13 — all 8 role families enforced across intelligence, admin, audit, and AI routes', async () => {
  const srv = await startBatch13TestServer();
  try {
    // Admin directory strictly System Administrator only
    for (const tok of ['tok-exec', 'tok-sales', 'tok-finance', 'tok-inventory', 'tok-asset', 'tok-procurement', 'tok-auditor']) {
      const res = await fetch(`${srv.baseUrl}/api/admin/users`, {
        headers: { Authorization: `Bearer ${tok}` },
      });
      assert.equal(res.status, 403, `Expected 403 for ${tok} on /api/admin/users`);
    }
    const adminUsersRes = await fetch(`${srv.baseUrl}/api/admin/users`, {
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(adminUsersRes.status, 200);

    // Audit logs strictly viewAuditLogs roles (admin, exec, auditor allowed; sales, inventory, asset, procurement denied)
    for (const tok of ['tok-sales', 'tok-inventory', 'tok-asset', 'tok-procurement']) {
      const res = await fetch(`${srv.baseUrl}/api/audit-logs`, {
        headers: { Authorization: `Bearer ${tok}` },
      });
      assert.equal(res.status, 403, `Expected 403 for ${tok} on /api/audit-logs`);
    }
    for (const tok of ['tok-admin', 'tok-exec', 'tok-auditor']) {
      const res = await fetch(`${srv.baseUrl}/api/audit-logs`, {
        headers: { Authorization: `Bearer ${tok}` },
      });
      assert.equal(res.status, 200, `Expected 200 for ${tok} on /api/audit-logs`);
    }

    // Demand & Inventory route rejects Auditor/Asset Manager, allows Sales/Inventory/Procurement, and redacts costPrice
    for (const tok of ['tok-auditor', 'tok-asset']) {
      const res = await fetch(`${srv.baseUrl}/api/analytics/demand-inventory`, {
        headers: { Authorization: `Bearer ${tok}` },
      });
      assert.equal(res.status, 403);
    }
    const salesDemand = await fetch(`${srv.baseUrl}/api/analytics/demand-inventory`, {
      headers: { Authorization: 'Bearer tok-sales' },
    });
    assert.equal(salesDemand.status, 200);
    const salesDemandJson = JSON.stringify(await salesDemand.json());
    assert.equal(salesDemandJson.includes('costPrice'), false);

    // Customer intelligence redacts PII for Inventory Manager and redacts revenue for Sales Rep
    const invCust = await fetch(`${srv.baseUrl}/api/customer-intelligence`, {
      headers: { Authorization: 'Bearer tok-inventory' },
    });
    assert.equal(invCust.status, 200);
    const invCustBody = (await invCust.json()) as {
      profiles: Array<{ contact?: unknown; totalObservedRevenue?: unknown }>;
      redactions: { customerPiiRedacted: boolean; customerFinancialsRedacted: boolean };
    };
    assert.equal(invCustBody.redactions.customerPiiRedacted, true);
    assert.equal(invCustBody.profiles.every((p) => p.contact === undefined), true);

    const salesCust = await fetch(`${srv.baseUrl}/api/customer-intelligence`, {
      headers: { Authorization: 'Bearer tok-sales' },
    });
    assert.equal(salesCust.status, 200);
    const salesCustBody = (await salesCust.json()) as {
      profiles: Array<{ contact?: unknown; totalObservedRevenue?: unknown }>;
      redactions: { customerPiiRedacted: boolean; customerFinancialsRedacted: boolean };
    };
    assert.equal(salesCustBody.redactions.customerFinancialsRedacted, true);
    assert.equal(salesCustBody.profiles.every((p) => p.totalObservedRevenue === undefined), true);

    // Installed-base route redacts customer location for roles without viewCustomerPii (Inventory Manager)
    const invAssets = await fetch(`${srv.baseUrl}/api/installed-base/intelligence`, {
      headers: { Authorization: 'Bearer tok-inventory' },
    });
    assert.equal(invAssets.status, 200);
    const invAssetsBody = (await invAssets.json()) as {
      assets: Array<{ location: string }>;
    };
    assert.equal(invAssetsBody.assets.every((a) => a.location === 'Location restricted'), true);

    // AI outreach rejects role without viewCustomerPii / createQuotations
    const invOutreach = await fetch(`${srv.baseUrl}/api/ai/outreach`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-inventory', 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId: 'cust_1', channel: 'Email' }),
    });
    assert.equal(invOutreach.status, 403);
  } finally {
    await srv.close();
  }
});

test('Batch 13 — branch isolation blocks cross-branch requests and array parameter bypass across all endpoints', async () => {
  const srv = await startBatch13TestServer();
  try {
    const branchEndpoints = [
      '/api/workspace',
      '/api/analytics/summary',
      '/api/customer-intelligence',
      '/api/installed-base/intelligence',
      '/api/sales-copilot/opportunities',
      '/api/analytics/demand-inventory',
    ];

    for (const ep of branchEndpoints) {
      const denied = await fetch(`${srv.baseUrl}${ep}?branchId=branch_bahirdar`, {
        headers: { Authorization: 'Bearer tok-sales' },
      });
      assert.equal(denied.status, 403, `Expected 403 on ${ep}?branchId=branch_bahirdar`);

      const arrayBypass = await fetch(`${srv.baseUrl}${ep}?branchId=branch_adama&branchId=branch_bahirdar`, {
        headers: { Authorization: 'Bearer tok-sales' },
      });
      assert.equal(arrayBypass.status, 400, `Expected 400 on array branchId for ${ep}`);
    }

    const kbArrayBypass = await fetch(
      `${srv.baseUrl}/api/knowledge/documents?branchFilter=branch_adama&branchFilter=branch_bahirdar`,
      { headers: { Authorization: 'Bearer tok-sales' } },
    );
    assert.equal(kbArrayBypass.status, 400);

    // Verify branch denial audit event was captured for /api/sales-copilot/opportunities
    const events = await queryServerAuthAuditEvents({
      authContext: {
        uid: 'uid_admin',
        email: 'sysadmin@amu.example',
        emailVerified: true,
        displayName: 'SysAdmin',
        role: EnterpriseRole.SYSTEM_ADMIN,
        branchId: 'branch_addis_hq',
        allowedBranchIds: ['branch_addis_hq'],
        allowAllBranches: true,
        active: true,
        permissions: ROLE_PERMISSIONS[EnterpriseRole.SYSTEM_ADMIN],
      },
      limit: 50,
    });
    assert.ok(
      events.some(
        (e) =>
          e.category === 'BRANCH' &&
          e.action === 'AUTHZ_DENIED' &&
          e.outcome === 'DENIED' &&
          e.path.includes('/api/sales-copilot/opportunities'),
      ),
      'Expected BRANCH/AUTHZ_DENIED audit event on /api/sales-copilot/opportunities',
    );
  } finally {
    await srv.close();
  }
});

test('Batch 13 — input validation, empty datasets, unexpected errors without secret leakage, concurrency, and rate limits', async () => {
  const srv = await startBatch13TestServer();
  try {
    // Oversized AI prompt (> 12,000 chars) rejected cleanly with 400
    const hugePromptRes = await fetch(`${srv.baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-sales', 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'a'.repeat(12_001) }),
    });
    assert.equal(hugePromptRes.status, 400);

    // Non-object reprocess body rejected cleanly with 400
    const badReprocess = await fetch(`${srv.baseUrl}/api/knowledge/documents/kb_test/reprocess`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify(['unexpected-array']),
    });
    assert.equal(badReprocess.status, 400);

    // Concurrent reads succeed cleanly with deterministic responses
    const concurrent = await Promise.all([
      fetch(`${srv.baseUrl}/api/workspace`, { headers: { Authorization: 'Bearer tok-sales' } }),
      fetch(`${srv.baseUrl}/api/analytics/summary`, { headers: { Authorization: 'Bearer tok-sales' } }),
      fetch(`${srv.baseUrl}/api/customer-intelligence`, { headers: { Authorization: 'Bearer tok-sales' } }),
      fetch(`${srv.baseUrl}/api/sales-copilot/opportunities`, { headers: { Authorization: 'Bearer tok-sales' } }),
    ]);
    for (const res of concurrent) {
      assert.equal(res.status, 200);
    }
  } finally {
    await srv.close();
  }

  // Empty dataset & unexpected failure sanitization
  const emptyDs: DomainDataSource = {
    ...defaultDomainDataSource,
    async loadDomainDataset() {
      return {
        provenance: {
          source: 'synthetic-demo',
          isSynthetic: true,
          authoritativeForBusinessOps: false,
          label: 'Empty Synthetic Test Dataset',
          note: 'Empty',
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
        knowledgeDocs: [],
        integrations: [],
      };
    },
  };
  const emptySrv = await startBatch13TestServer({ dataSource: emptyDs });
  try {
    for (const ep of [
      '/api/workspace',
      '/api/analytics/summary',
      '/api/customer-intelligence',
      '/api/installed-base/intelligence',
      '/api/sales-copilot/opportunities',
      '/api/analytics/demand-inventory',
    ]) {
      const res = await fetch(`${emptySrv.baseUrl}${ep}`, {
        headers: { Authorization: 'Bearer tok-admin' },
      });
      assert.equal(res.status, 200, `Expected 200 for empty dataset on ${ep}`);
    }
  } finally {
    await emptySrv.close();
  }

  const failingDs: DomainDataSource = {
    ...defaultDomainDataSource,
    async loadDomainDataset() {
      throw new Error('DATABASE_SECRET_TOKEN=super_secret_should_never_reach_browser');
    },
  };
  const failingSrv = await startBatch13TestServer({ dataSource: failingDs });
  try {
    const errRes = await fetch(`${failingSrv.baseUrl}/api/workspace`, {
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(errRes.status, 500);
    const errText = await errRes.text();
    assert.equal(errText.includes('super_secret_should_never_reach_browser'), false);
    assert.equal(errText.includes('Error:'), false);
  } finally {
    await failingSrv.close();
  }

  // Rate-limiter enforcement
  const limitedSrv = await startBatch13TestServer({ withRateLimit: true });
  try {
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await fetch(`${limitedSrv.baseUrl}/api/auth/me`, {
        headers: { Authorization: 'Bearer tok-sales' },
      });
      statuses.push(r.status);
    }
    assert.deepEqual(statuses, [200, 200, 200, 429]);
  } finally {
    await limitedSrv.close();
  }
});

test('Batch 13 — frontend route authorization guards and zero unauthenticated Firestore startup probe', () => {
  const auditorPerms = ROLE_PERMISSIONS[EnterpriseRole.AUDITOR];
  assert.equal(canNavigateTo('home', auditorPerms, EnterpriseRole.AUDITOR), true);
  assert.equal(canNavigateTo('executive', auditorPerms, EnterpriseRole.AUDITOR), true);
  assert.equal(canNavigateTo('sales', auditorPerms, EnterpriseRole.AUDITOR), false);
  assert.equal(canNavigateTo('inventory', auditorPerms, EnterpriseRole.AUDITOR), false);
  assert.equal(canNavigateTo('admin-users', auditorPerms, EnterpriseRole.AUDITOR), false);

  const adminNav = getVisibleNavigation(
    ROLE_PERMISSIONS[EnterpriseRole.SYSTEM_ADMIN],
    EnterpriseRole.SYSTEM_ADMIN,
  ).map((item) => item.key);
  assert.ok(adminNav.includes('administration'));
  assert.equal(canNavigateTo('admin-users', ROLE_PERMISSIONS[EnterpriseRole.SYSTEM_ADMIN], EnterpriseRole.SYSTEM_ADMIN), true);

  const firebaseTs = fs.readFileSync(path.join(process.cwd(), 'src/lib/firebase.ts'), 'utf8');
  assert.equal(firebaseTs.includes('void testConnection()'), false);

  const appTsx = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.ok(appTsx.includes('const safeNav: NavigationKey = canNavigateTo('));
});
