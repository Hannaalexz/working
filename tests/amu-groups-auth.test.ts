import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import type { AddressInfo } from 'node:net';
import {
  buildRequireAuth,
  resetServerAuthPersistenceFromEnv,
  setServerAuthPersistenceForTests,
  type VerifiedTokenClaims,
} from '../src/server/authMiddleware.ts';
import { FileBackedAuthPersistence } from '../src/server/authPersistence.ts';
import { BUILT_IN_AMU_GROUP_IDS } from '../src/server/amuGroups.ts';
import { defaultDomainDataSource } from '../src/server/domainDataSource.ts';
import { EnterpriseRole } from '../src/types/enterprise.ts';

process.env.AMU_SKIP_SERVER_LISTEN = '1';
const { registerAuthAndWorkspaceRoutes, registerSecuredApiRoutes } = await import('../server.ts');

async function withServer(
  tokenMap: Map<string, VerifiedTokenClaims>,
  tempDir: string,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  setServerAuthPersistenceForTests(new FileBackedAuthPersistence(tempDir));
  const app = express();
  app.use(express.json());
  const authMiddleware = buildRequireAuth(async (token) => {
    const claims = tokenMap.get(token);
    if (!claims) throw new Error('Invalid token');
    return claims;
  });
  registerAuthAndWorkspaceRoutes(app, {
    authMiddleware,
    dataSource: defaultDomainDataSource,
  });
  registerSecuredApiRoutes(app, {
    authMiddleware,
    dataSource: defaultDomainDataSource,
  });

  const srv = app.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const port = (srv.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    resetServerAuthPersistenceFromEnv();
  }
}

test('AMU Groups: Built-in groups, Admin isolation, custom group CRUD, invite claiming, deactivation & restart persistence', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amu-groups-auth-'));
  const prevSecret = process.env.AMU_ADMIN_BOOTSTRAP_SECRET;
  process.env.AMU_ADMIN_BOOTSTRAP_SECRET = 'amu-group-test-secret';

  const tokenMap = new Map<string, VerifiedTokenClaims>([
    ['tok-admin', { uid: 'uid_amu_admin', email: 'amu.admin@amu.company', email_verified: true, name: 'AMU Admin' }],
    ['tok-rep', { uid: 'uid_rep_real', email: 'selam.rep@amu.company', email_verified: true, name: 'Selamawit Rep' }],
    ['tok-mgr', { uid: 'uid_mgr_real', email: 'dawit.mgr@amu.company', email_verified: true, name: 'Dawit Manager' }],
    ['tok-gm', { uid: 'uid_gm_real', email: 'meron.gm@amu.company', email_verified: true, name: 'Meron GM' }],
  ]);

  try {
    await withServer(tokenMap, tempDir, async (baseUrl) => {
      // 1. Bootstrap AMU Administrator -> receives group_amu_admin with allowedAgents=[] and zero confidential business access
      const bootRes = await fetch(`${baseUrl}/api/admin/bootstrap`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-admin',
          'X-Admin-Bootstrap-Secret': 'amu-group-test-secret',
        },
      });
      assert.equal(bootRes.status, 200);
      const adminMeRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: 'Bearer tok-admin' },
      });
      assert.equal(adminMeRes.status, 200);
      const bootBody = (await adminMeRes.json()) as {
        authContext: { role: EnterpriseRole; groupIds: string[]; allowedAgents: string[]; permissions: Record<string, boolean> };
      };
      assert.equal(bootBody.authContext.role, EnterpriseRole.SYSTEM_ADMIN);
      assert.deepEqual(bootBody.authContext.groupIds, [BUILT_IN_AMU_GROUP_IDS.AMU_ADMIN]);
      assert.deepEqual(bootBody.authContext.allowedAgents, []);
      assert.equal(bootBody.authContext.permissions.viewCostsAndMargins, false);
      assert.equal(bootBody.authContext.permissions.viewCustomerPii, false);

      // Technical admin gets empty confidential datasets in /api/workspace & 403 on business agent APIs
      const adminWsRes = await fetch(`${baseUrl}/api/workspace`, {
        headers: { Authorization: 'Bearer tok-admin' },
      });
      assert.equal(adminWsRes.status, 200);
      const adminWs = (await adminWsRes.json()) as {
        customers: unknown[];
        salesOrders: unknown[];
        quotations: unknown[];
        purchaseOrders: unknown[];
        inventory: unknown[];
        assets: unknown[];
      };
      assert.equal(adminWs.customers.length, 0);
      assert.equal(adminWs.salesOrders.length, 0);
      assert.equal(adminWs.quotations.length, 0);
      assert.equal(adminWs.purchaseOrders.length, 0);
      assert.equal(adminWs.inventory.length, 0);
      assert.equal(adminWs.assets.length, 0);

      const adminSalesApi = await fetch(`${baseUrl}/api/sales-copilot/opportunities`, {
        headers: { Authorization: 'Bearer tok-admin' },
      });
      assert.equal(adminSalesApi.status, 403);

      // 2. Verify all 4 built-in groups are listed
      const groupsRes = await fetch(`${baseUrl}/api/admin/groups`, {
        headers: { Authorization: 'Bearer tok-admin' },
      });
      assert.equal(groupsRes.status, 200);
      const groupsPayload = (await groupsRes.json()) as { groups: Array<{ id: string; name: string }> };
      assert.deepEqual(
        new Set(groupsPayload.groups.map((g) => g.id)),
        new Set([
          BUILT_IN_AMU_GROUP_IDS.SALES_REP,
          BUILT_IN_AMU_GROUP_IDS.SALES_MANAGER,
          BUILT_IN_AMU_GROUP_IDS.GENERAL_MANAGER,
          BUILT_IN_AMU_GROUP_IDS.AMU_ADMIN,
        ]),
      );

      // 3. Provision users via POST /api/admin/users before they ever sign in (invite flow)
      const invRep = await fetch(`${baseUrl}/api/admin/users`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'selam.rep@amu.company',
          displayName: 'Selamawit Rep',
          groupIds: [BUILT_IN_AMU_GROUP_IDS.SALES_REP],
          branchId: 'branch_addis',
          reason: 'Provision Sales Rep for Addis HQ',
        }),
      });
      assert.equal(invRep.status, 201);
      const invRepBody = (await invRep.json()) as { assignment: { invitedPending?: boolean; uid: string } };
      assert.equal(invRepBody.assignment.invitedPending, true);
      assert.ok(invRepBody.assignment.uid.startsWith('invited_'));

      // Provision Sales Manager and General Manager as well
      const invMgr = await fetch(`${baseUrl}/api/admin/users`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'dawit.mgr@amu.company',
          groupIds: [BUILT_IN_AMU_GROUP_IDS.SALES_MANAGER],
          branchId: 'branch_addis',
          reason: 'Provision Sales Manager',
        }),
      });
      assert.equal(invMgr.status, 201);

      const invGm = await fetch(`${baseUrl}/api/admin/users`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'meron.gm@amu.company',
          groupIds: [BUILT_IN_AMU_GROUP_IDS.GENERAL_MANAGER],
          branchId: 'branch_addis',
          reason: 'Provision General Manager',
        }),
      });
      assert.equal(invGm.status, 201);

      // 4. Sales Rep logs in -> claims pre-provisioned invite seamlessly, receives group_sales_rep entitlements
      const repMeRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: 'Bearer tok-rep' },
      });
      assert.equal(repMeRes.status, 200);
      const repMe = (await repMeRes.json()) as {
        authContext: { groupIds: string[]; allowedAgents: string[]; role: EnterpriseRole; permissions: Record<string, boolean> };
      };
      assert.equal(repMe.authContext.role, EnterpriseRole.SALES_REP);
      assert.deepEqual(repMe.authContext.groupIds, [BUILT_IN_AMU_GROUP_IDS.SALES_REP]);
      assert.deepEqual(repMe.authContext.allowedAgents, ['sales', 'product', 'customer']);
      assert.equal(repMe.authContext.permissions.viewCostsAndMargins, false);

      // Non-admin blocked from /api/admin/users and /api/admin/groups mutation
      assert.equal(
        (await fetch(`${baseUrl}/api/admin/users`, { headers: { Authorization: 'Bearer tok-rep' } })).status,
        403,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/admin/groups`, {
            method: 'POST',
            headers: { Authorization: 'Bearer tok-rep', 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Escalated', reason: 'Privilege escalation' }),
          })
        ).status,
        403,
      );

      // Self-modification blocked for Admin
      const selfEdit = await fetch(`${baseUrl}/api/admin/users/uid_amu_admin/assignment`, {
        method: 'PUT',
        headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'amu.admin@amu.company',
          groupIds: [BUILT_IN_AMU_GROUP_IDS.GENERAL_MANAGER],
          branchId: 'branch_addis',
          active: true,
          reason: 'Self-promotion attempt',
        }),
      });
      assert.equal(selfEdit.status, 403);

      // Sales Rep gets supporting demand-inventory (200) for sales quoting, but cannot access Asset/Service, Audit Logs, or Admin endpoints
      assert.equal(
        (await fetch(`${baseUrl}/api/analytics/demand-inventory`, { headers: { Authorization: 'Bearer tok-rep' } })).status,
        200,
      );
      assert.equal(
        (await fetch(`${baseUrl}/api/analytics/demand-inventory`, { headers: { Authorization: 'Bearer tok-admin' } })).status,
        403,
      );
      assert.equal(
        (await fetch(`${baseUrl}/api/installed-base/intelligence`, { headers: { Authorization: 'Bearer tok-rep' } })).status,
        403,
      );
      assert.equal(
        (await fetch(`${baseUrl}/api/audit-logs`, { headers: { Authorization: 'Bearer tok-rep' } })).status,
        403,
      );

      // 5. General Manager logs in -> receives executive/sales/product/customer + allowAllBranches, NOT administration
      const gmMe = (await (await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: 'Bearer tok-gm' } })).json()) as {
        authContext: { allowedAgents: string[]; allowAllBranches: boolean };
      };
      assert.deepEqual(
        new Set(gmMe.authContext.allowedAgents),
        new Set(['sales', 'product', 'customer', 'executive']),
      );
      assert.equal(gmMe.authContext.allowAllBranches, true);
      assert.equal(
        (await fetch(`${baseUrl}/api/analytics/summary`, { headers: { Authorization: 'Bearer tok-gm' } })).status,
        200,
      );
      assert.equal(
        (await fetch(`${baseUrl}/api/admin/users`, { headers: { Authorization: 'Bearer tok-gm' } })).status,
        403,
      );
      assert.equal(
        (await fetch(`${baseUrl}/api/audit-logs`, { headers: { Authorization: 'Bearer tok-gm' } })).status,
        403,
      );

      // Sales Manager logs in -> can access inventory & assets supporting views, cannot access /api/admin/users
      const mgrMe = (await (await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: 'Bearer tok-mgr' } })).json()) as {
        authContext: { allowedAgents: string[] };
      };
      assert.deepEqual(mgrMe.authContext.allowedAgents, ['sales', 'product', 'customer', 'inventory', 'assets']);
      assert.equal(
        (await fetch(`${baseUrl}/api/analytics/demand-inventory`, { headers: { Authorization: 'Bearer tok-mgr' } })).status,
        200,
      );

      // 6. Create custom group & assign it to Sales Rep -> takes effect on next request
      const createGroupRes = await fetch(`${baseUrl}/api/admin/groups`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Regional Asset Advisor',
          description: 'Sales rep group extended with asset insights.',
          baseRole: EnterpriseRole.SALES_REP,
          allowedAgents: ['sales', 'product', 'customer', 'assets'],
          allowAllBranches: false,
          permissions: {
            viewCustomerPii: true,
            createQuotations: true,
            manageAssetsAndService: true,
          },
          reason: 'Create specialized regional asset advisor group',
        }),
      });
      assert.equal(createGroupRes.status, 201);
      const createdGroup = (await createGroupRes.json()) as { group: { id: string } };
      assert.equal(createdGroup.group.id, 'group_regional_asset_advisor');

      const assignCustom = await fetch(`${baseUrl}/api/admin/users/uid_rep_real/assignment`, {
        method: 'PUT',
        headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'selam.rep@amu.company',
          groupIds: [createdGroup.group.id],
          branchId: 'branch_addis',
          active: true,
          reason: 'Assign regional asset advisor group',
        }),
      });
      assert.equal(assignCustom.status, 200);

      const repAfterCustom = (await (
        await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: 'Bearer tok-rep' } })
      ).json()) as { authContext: { allowedAgents: string[]; groupIds: string[] } };
      assert.deepEqual(repAfterCustom.authContext.groupIds, [createdGroup.group.id]);
      assert.ok(repAfterCustom.authContext.allowedAgents.includes('assets'));
    });

    // 7. Server restart -> custom group, claimed invite, and deactivated user persist cleanly
    await withServer(tokenMap, tempDir, async (baseUrl) => {
      const repAfterRestart = (await (
        await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: 'Bearer tok-rep' } })
      ).json()) as { authContext: { groupIds: string[] } };
      assert.deepEqual(repAfterRestart.authContext.groupIds, ['group_regional_asset_advisor']);

      // Deactivate user -> blocked immediately with 403
      const deactivateRes = await fetch(`${baseUrl}/api/admin/users/uid_rep_real/assignment`, {
        method: 'PUT',
        headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'selam.rep@amu.company',
          groupIds: ['group_regional_asset_advisor'],
          branchId: 'branch_addis',
          active: false,
          reason: 'Employee offboarding test',
        }),
      });
      assert.equal(deactivateRes.status, 200);
      assert.equal(
        (await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: 'Bearer tok-rep' } })).status,
        403,
      );

      // Verify audit logs contain invite claiming, group creation, and account deactivation events
      const auditRes = await fetch(`${baseUrl}/api/audit-logs`, {
        headers: { Authorization: 'Bearer tok-admin' },
      });
      assert.equal(auditRes.status, 200);
      const auditPayload = (await auditRes.json()) as { auditLogs: Array<{ action: string }> };
      const actions = new Set(auditPayload.auditLogs.map((l) => l.action));
      assert.ok(actions.has('USER_PROVISIONED'));
      assert.ok(actions.has('USER_INVITE_CLAIMED'));
      assert.ok(actions.has('GROUP_CREATED'));
      assert.ok(actions.has('ACCOUNT_STATUS_CHANGED'));
    });
  } finally {
    if (prevSecret === undefined) {
      delete process.env.AMU_ADMIN_BOOTSTRAP_SECRET;
    } else {
      process.env.AMU_ADMIN_BOOTSTRAP_SECRET = prevSecret;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
