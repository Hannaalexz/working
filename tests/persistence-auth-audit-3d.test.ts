import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import {
  buildRequireAuth,
  resetServerAuthPersistenceFromEnv,
  setServerAuthPersistenceForTests,
  type VerifiedTokenClaims,
} from '../src/server/authMiddleware.ts';
import {
  createDefaultAuthPersistenceBundle,
  FileBackedAuthPersistence,
  UnconfiguredFailClosedAuthPersistence,
} from '../src/server/authPersistence.ts';
import { defaultDomainDataSource } from '../src/server/domainDataSource.ts';
import { EnterpriseRole } from '../src/types/enterprise.ts';

process.env.AMU_SKIP_SERVER_LISTEN = '1';
const { registerAuthAndWorkspaceRoutes } = await import('../server.ts');

test('Batch 3D: Production authorization fails closed when persistent store or GCP credentials are unconfigured', async () => {
  const app = getApps().length ? getApp() : initializeApp({ projectId: 'amu-test-proj' });

  const unconfiguredProd = createDefaultAuthPersistenceBundle(app, undefined, {
    NODE_ENV: 'production',
  });
  assert.equal(unconfiguredProd.backend, 'unconfigured-fail-closed');
  assert.equal(unconfiguredProd.durable, false);
  assert.ok(unconfiguredProd instanceof UnconfiguredFailClosedAuthPersistence);

  const missingGcpCreds = createDefaultAuthPersistenceBundle(app, undefined, {
    NODE_ENV: 'production',
    AMU_AUTH_STORE: 'firestore-admin',
  });
  assert.equal(missingGcpCreds.backend, 'unconfigured-fail-closed');
  assert.match(missingGcpCreds.readinessError || '', /GOOGLE_APPLICATION_CREDENTIALS|Cloud Run/);

  // Verify Express auth middleware returns 503 fail-closed when persistence is unconfigured
  setServerAuthPersistenceForTests(unconfiguredProd);
  const testRequireAuth = buildRequireAuth(async () => ({
    uid: 'uid_any',
    email: 'any@amu.example',
    email_verified: true,
    name: 'Any User',
  }));
  const expressApp = express();
  expressApp.use(express.json());
  registerAuthAndWorkspaceRoutes(expressApp, {
    authMiddleware: testRequireAuth,
    dataSource: defaultDomainDataSource,
  });
  const srv = expressApp.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const port = (srv.address() as AddressInfo).port;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/auth/me`, {
      headers: { Authorization: 'Bearer valid-token' },
    });
    assert.equal(res.status, 503);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    resetServerAuthPersistenceFromEnv();
  }
});

test('Batch 3D: Persistent roles, bootstrap secret, self-modification block, immediate effect, and scoped security audit survive server restarts', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amu-auth-persist-'));
  const prevBootstrapSecret = process.env.AMU_ADMIN_BOOTSTRAP_SECRET;
  process.env.AMU_ADMIN_BOOTSTRAP_SECRET = 'test-bootstrap-secret-3d';

  const tokenMap = new Map<string, VerifiedTokenClaims>([
    ['tok-admin', { uid: 'uid_admin', email: 'secadmin@amu.example', email_verified: true, name: 'Sec Admin' }],
    ['tok-rep', { uid: 'uid_rep', email: 'rep.adama@amu.example', email_verified: true, name: 'Adama Rep' }],
    ['tok-fin', { uid: 'uid_fin', email: 'fin.addis@amu.example', email_verified: true, name: 'Addis Finance' }],
  ]);
  const verifyToken = async (tok: string) => {
    const claims = tokenMap.get(tok);
    if (!claims) throw new Error('Invalid token');
    return claims;
  };

  try {
    // --- Server Instance 1 ---
    setServerAuthPersistenceForTests(new FileBackedAuthPersistence(tempDir));
    const app1 = express();
    app1.use(express.json());
    registerAuthAndWorkspaceRoutes(app1, {
      authMiddleware: buildRequireAuth(verifyToken),
      dataSource: defaultDomainDataSource,
    });
    const srv1 = app1.listen(0);
    await new Promise<void>((resolve) => srv1.once('listening', resolve));
    const url1 = `http://127.0.0.1:${(srv1.address() as AddressInfo).port}`;

    try {
      // 1. Without hardcoded personal email or bootstrap secret, uid_admin starts as Read-Only Auditor (least privilege)
      const rInit = await fetch(`${url1}/api/auth/me`, {
        headers: { Authorization: 'Bearer tok-admin' },
      });
      assert.equal(rInit.status, 200);
      const initJson = (await rInit.json()) as { authContext: { role: EnterpriseRole } };
      assert.equal(initJson.authContext.role, EnterpriseRole.AUDITOR);

      // 2. Wrong bootstrap secret is rejected (403)
      const rBadBoot = await fetch(`${url1}/api/admin/bootstrap`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-admin',
          'X-Admin-Bootstrap-Secret': 'wrong-secret',
        },
      });
      assert.equal(rBadBoot.status, 403);

      // 3. Valid bootstrap secret initializes first System Administrator; second call locks (409)
      const rGoodBoot = await fetch(`${url1}/api/admin/bootstrap`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-admin',
          'X-Admin-Bootstrap-Secret': 'test-bootstrap-secret-3d',
        },
      });
      assert.equal(rGoodBoot.status, 200);

      const rSecondBoot = await fetch(`${url1}/api/admin/bootstrap`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-rep',
          'X-Admin-Bootstrap-Secret': 'test-bootstrap-secret-3d',
        },
      });
      assert.equal(rSecondBoot.status, 409);

      // 4. Self-modification blocked (403)
      const rSelfMod = await fetch(`${url1}/api/admin/users/uid_admin/assignment`, {
        method: 'PUT',
        headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'secadmin@amu.example',
          role: EnterpriseRole.AUDITOR,
          reason: 'Self downgrade attempt',
        }),
      });
      assert.equal(rSelfMod.status, 403);

      // 5. Assign Sales Rep to branch_adama and Finance Officer to branch_addis_hq
      const rAssignRep = await fetch(`${url1}/api/admin/users/uid_rep/assignment`, {
        method: 'PUT',
        headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'rep.adama@amu.example',
          role: EnterpriseRole.SALES_REP,
          branchId: 'branch_adama',
          active: true,
          reason: 'Assigned Adama regional territory',
        }),
      });
      assert.equal(rAssignRep.status, 200);

      const rAssignFin = await fetch(`${url1}/api/admin/users/uid_fin/assignment`, {
        method: 'PUT',
        headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'fin.addis@amu.example',
          role: EnterpriseRole.FINANCE_OFFICER,
          branchId: 'branch_addis_hq',
          active: true,
          reason: 'Assigned Addis Finance oversight',
        }),
      });
      assert.equal(rAssignFin.status, 200);

      // Non-admin cannot access /api/admin/users or assign roles
      const rRepAdminList = await fetch(`${url1}/api/admin/users`, {
        headers: { Authorization: 'Bearer tok-rep' },
      });
      assert.equal(rRepAdminList.status, 403);

      // Generate branch denial audit event in Adama rep's context
      const rCrossBranch = await fetch(`${url1}/api/workspace?branchId=branch_hawassa`, {
        headers: { Authorization: 'Bearer tok-rep' },
      });
      assert.equal(rCrossBranch.status, 403);

      // Generate failed auth audit event (invalid token)
      const rBadTok = await fetch(`${url1}/api/auth/me`, {
        headers: { Authorization: 'Bearer secret-bad-jwt-value' },
      });
      assert.equal(rBadTok.status, 401);
    } finally {
      await new Promise<void>((resolve) => srv1.close(() => resolve()));
    }

    // --- Simulated Express Server Restart (brand-new persistence instance reading same disk dir) ---
    setServerAuthPersistenceForTests(new FileBackedAuthPersistence(tempDir));
    const app2 = express();
    app2.use(express.json());
    registerAuthAndWorkspaceRoutes(app2, {
      authMiddleware: buildRequireAuth(verifyToken),
      dataSource: defaultDomainDataSource,
    });
    const srv2 = app2.listen(0);
    await new Promise<void>((resolve) => srv2.once('listening', resolve));
    const url2 = `http://127.0.0.1:${(srv2.address() as AddressInfo).port}`;

    try {
      // 6. Roles & branches survived restart
      const rAdminMe = await fetch(`${url2}/api/auth/me`, {
        headers: { Authorization: 'Bearer tok-admin' },
      });
      assert.equal(rAdminMe.status, 200);
      assert.equal(((await rAdminMe.json()) as { authContext: { role: string } }).authContext.role, EnterpriseRole.SYSTEM_ADMIN);

      const rRepMe = await fetch(`${url2}/api/auth/me`, {
        headers: { Authorization: 'Bearer tok-rep' },
      });
      assert.equal(rRepMe.status, 200);
      const repMeJson = (await rRepMe.json()) as { authContext: { role: string; branchId: string } };
      assert.equal(repMeJson.authContext.role, EnterpriseRole.SALES_REP);
      assert.equal(repMeJson.authContext.branchId, 'branch_adama');

      // 7. Audit events survived restart with full metadata and ZERO leaked tokens/secrets
      const rAdminAudits = await fetch(`${url2}/api/audit-logs`, {
        headers: { Authorization: 'Bearer tok-admin' },
      });
      assert.equal(rAdminAudits.status, 200);
      const adminAuditJson = (await rAdminAudits.json()) as {
        auditLogs: Array<{
          action: string;
          category?: string;
          targetUid?: string;
          branchId?: string;
          metadata?: Record<string, unknown>;
        }>;
      };
      const rawAudits = JSON.stringify(adminAuditJson);
      assert.equal(rawAudits.includes('test-bootstrap-secret-3d'), false);
      assert.equal(rawAudits.includes('secret-bad-jwt-value'), false);
      assert.ok(adminAuditJson.auditLogs.some((e) => e.action === 'ADMIN_BOOTSTRAP'));
      assert.ok(
        adminAuditJson.auditLogs.some(
          (e) =>
            e.action === 'ROLE_ASSIGNED' &&
            e.targetUid === 'uid_rep' &&
            e.metadata?.newRole === EnterpriseRole.SALES_REP &&
            e.metadata?.reason === 'Assigned Adama regional territory',
        ),
      );
      assert.ok(adminAuditJson.auditLogs.some((e) => e.action === 'SELF_MODIFICATION_DENIED'));
      assert.ok(adminAuditJson.auditLogs.some((e) => e.action === 'AUTH_FAILED'));

      // 8. Branch-scoped Finance Officer (branch_addis_hq) cannot see ADMIN events or branch_adama events
      const rFinAudits = await fetch(`${url2}/api/audit-logs`, {
        headers: { Authorization: 'Bearer tok-fin' },
      });
      assert.equal(rFinAudits.status, 200);
      const finAuditJson = (await rFinAudits.json()) as {
        auditLogs: Array<{ category?: string; branchId?: string; actorUid: string }>;
      };
      assert.equal(finAuditJson.auditLogs.some((e) => e.category === 'ADMIN'), false);
      assert.equal(
        finAuditJson.auditLogs.some((e) => e.branchId === 'branch_adama' && e.actorUid !== 'uid_fin'),
        false,
      );

      // 9. Deactivating a user takes effect on their very next request without sign-out
      const rDeactivate = await fetch(`${url2}/api/admin/users/uid_rep/assignment`, {
        method: 'PUT',
        headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'rep.adama@amu.example',
          role: EnterpriseRole.SALES_REP,
          branchId: 'branch_adama',
          active: false,
          reason: 'Employee offboarded',
        }),
      });
      assert.equal(rDeactivate.status, 200);

      const rRepBlocked = await fetch(`${url2}/api/auth/me`, {
        headers: { Authorization: 'Bearer tok-rep' },
      });
      assert.equal(rRepBlocked.status, 403);
    } finally {
      await new Promise<void>((resolve) => srv2.close(() => resolve()));
    }
  } finally {
    if (prevBootstrapSecret === undefined) delete process.env.AMU_ADMIN_BOOTSTRAP_SECRET;
    else process.env.AMU_ADMIN_BOOTSTRAP_SECRET = prevBootstrapSecret;
    resetServerAuthPersistenceFromEnv();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
