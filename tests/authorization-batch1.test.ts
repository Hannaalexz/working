import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import {
  adminAuth,
  BOOTSTRAP_ADMIN_EMAIL,
  buildRequireAuth,
  getServerAuthAuditEvents,
  requireAnyPermission,
  requirePermission,
  requireRole,
  resetServerAuthStateForTests,
  setServerUserAssignment,
  type AuthRequest,
  type VerifiedTokenClaims,
} from '../src/server/authMiddleware.ts';
import { EnterpriseRole, ROLE_PERMISSIONS } from '../src/types/enterprise.ts';

async function runBatch1Tests() {
  resetServerAuthStateForTests();

  // 1. Default AUDITOR role must not grant cost/margin visibility
  assert.equal(
    ROLE_PERMISSIONS[EnterpriseRole.AUDITOR].viewCostsAndMargins,
    false,
    'Read-Only Auditor must have viewCostsAndMargins=false',
  );

  // 2. Verify Firebase Admin Auth is bound to quixotic-mix-bvg3r and rejects invalid token
  assert.equal(adminAuth.app.options.projectId, 'quixotic-mix-bvg3r');
  await assert.rejects(() => adminAuth.verifyIdToken('not-a-valid-jwt'));

  // Setup Express test server with deterministic token claims mapping
  const tokenMap = new Map<string, VerifiedTokenClaims>([
    [
      'token-admin',
      {
        uid: 'uid_admin',
        email: BOOTSTRAP_ADMIN_EMAIL,
        email_verified: true,
        name: 'Bootstrap Admin',
      },
    ],
    [
      'token-new-user',
      {
        uid: 'uid_new_user',
        email: 'new.user@amu.example',
        email_verified: true,
        name: 'New User',
      },
    ],
    [
      'token-unverified',
      {
        uid: 'uid_unverified',
        email: 'unverified@amu.example',
        email_verified: false,
        name: 'Unverified User',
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
  ]);

  setServerUserAssignment({
    uid: 'uid_sales_rep',
    email: 'rep@amu.example',
    role: EnterpriseRole.SALES_REP,
    actorUid: 'uid_admin',
  });

  const testRequireAuth = buildRequireAuth(async (token) => {
    const claims = tokenMap.get(token);
    if (!claims) throw new Error('Invalid token');
    return claims;
  });

  const app = express();
  app.use(express.json());

  app.post('/me', testRequireAuth, (req: AuthRequest, res) => {
    res.json({ authContext: req.authContext });
  });

  app.get(
    '/costs',
    testRequireAuth,
    requirePermission('viewCostsAndMargins'),
    (_req, res) => res.json({ ok: true }),
  );

  app.post(
    '/quotations',
    testRequireAuth,
    requireAnyPermission('createQuotations', 'approveQuotations'),
    (_req, res) => res.json({ ok: true }),
  );

  app.post(
    '/admin-only',
    testRequireAuth,
    requireRole(EnterpriseRole.SYSTEM_ADMIN),
    (_req, res) => res.json({ ok: true }),
  );

  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Test A: Missing token -> 401
    const rMissing = await fetch(`${baseUrl}/me`, { method: 'POST' });
    assert.equal(rMissing.status, 401);

    // Test B: Invalid token -> 401
    const rInvalid = await fetch(`${baseUrl}/me`, {
      method: 'POST',
      headers: { Authorization: 'Bearer bad-token' },
    });
    assert.equal(rInvalid.status, 401);

    // Test C: Unverified email -> 403
    const rUnverified = await fetch(`${baseUrl}/me`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-unverified' },
    });
    assert.equal(rUnverified.status, 403);

    // Test D: Unprivileged user spoofing role in body is ignored -> stays Read-Only Auditor
    const rSpoof = await fetch(`${baseUrl}/me`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-new-user',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ role: EnterpriseRole.SYSTEM_ADMIN }),
    });
    assert.equal(rSpoof.status, 200);
    const spoofBody = (await rSpoof.json()) as { authContext: AuthRequest['authContext'] };
    assert.equal(spoofBody.authContext?.role, EnterpriseRole.AUDITOR);
    assert.equal(spoofBody.authContext?.permissions.viewCostsAndMargins, false);

    // Test E: Default AUDITOR and SALES_REP denied cost access (403)
    const rAuditorCosts = await fetch(`${baseUrl}/costs`, {
      headers: { Authorization: 'Bearer token-new-user' },
    });
    assert.equal(rAuditorCosts.status, 403);

    const rRepCosts = await fetch(`${baseUrl}/costs`, {
      headers: { Authorization: 'Bearer token-sales-rep' },
    });
    assert.equal(rRepCosts.status, 403);

    // Test F: SALES_REP allowed createQuotations (200), denied admin-only (403)
    const rRepQuote = await fetch(`${baseUrl}/quotations`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-sales-rep' },
    });
    assert.equal(rRepQuote.status, 200);

    const rRepAdmin = await fetch(`${baseUrl}/admin-only`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-sales-rep' },
    });
    assert.equal(rRepAdmin.status, 403);

    // Test G: Bootstrap admin resolves as SYSTEM_ADMIN and passes costs + admin-only
    const rAdminCosts = await fetch(`${baseUrl}/costs`, {
      headers: { Authorization: 'Bearer token-admin' },
    });
    assert.equal(rAdminCosts.status, 200);

    const rAdminOnly = await fetch(`${baseUrl}/admin-only`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-admin' },
    });
    assert.equal(rAdminOnly.status, 200);

    // Test H: Deactivated user is blocked with 403 even with valid token
    setServerUserAssignment({
      uid: 'uid_sales_rep',
      email: 'rep@amu.example',
      role: EnterpriseRole.SALES_REP,
      active: false,
      actorUid: 'uid_admin',
    });
    const rInactive = await fetch(`${baseUrl}/quotations`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-sales-rep' },
    });
    assert.equal(rInactive.status, 403);

    // Test I: Audit events recorded for denied & inactive blocks
    const audits = getServerAuthAuditEvents();
    assert.ok(audits.some((e) => e.action === 'AUTHZ_DENIED'));
    assert.ok(audits.some((e) => e.action === 'INACTIVE_BLOCKED'));

    console.log('Batch 1 authorization tests passed (all 9 assertions groups).');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

runBatch1Tests().catch((err) => {
  console.error(err);
  process.exit(1);
});
