import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import type { AddressInfo } from 'node:net';
import {
  buildRequireAuth,
  isExplicitProvisioningRequired,
  resetServerAuthPersistenceFromEnv,
  resolveServerAuthContextAsync,
  setServerAuthPersistenceForTests,
  setServerUserAssignmentAsync,
  type VerifiedTokenClaims,
} from '../src/server/authMiddleware.ts';
import {
  AuthPersistenceUnavailableError,
  FileBackedAuthPersistence,
  InMemoryAuthPersistence,
  sanitizeAuditEvent,
} from '../src/server/authRepository.ts';
import { defaultDomainDataSource } from '../src/server/domainDataSource.ts';
import { EnterpriseRole } from '../src/types/enterprise.ts';

process.env.AMU_SKIP_SERVER_LISTEN = '1';
const { registerAuthAndWorkspaceRoutes } = await import('../server.ts');

test('Batch 3E: Default Read-Only Auditor provisioning fails closed in production and live Odoo modes', async () => {
  assert.equal(isExplicitProvisioningRequired({ NODE_ENV: 'development', AMU_DATA_SOURCE_MODE: 'synthetic-demo' }), false);
  assert.equal(isExplicitProvisioningRequired({ NODE_ENV: 'production', AMU_DATA_SOURCE_MODE: 'synthetic-demo' }), true);
  assert.equal(isExplicitProvisioningRequired({ NODE_ENV: 'development', AMU_DATA_SOURCE_MODE: 'odoo-readonly' }), true);
  assert.equal(
    isExplicitProvisioningRequired({
      NODE_ENV: 'development',
      AMU_DATA_SOURCE_MODE: 'synthetic-demo',
      AMU_REQUIRE_EXPLICIT_PROVISIONING: 'true',
    }),
    true,
  );

  setServerAuthPersistenceForTests(new InMemoryAuthPersistence());
  try {
    // Unknown verified user in live-Odoo mode must be denied (403), never auto-granted branch_addis_hq Auditor access
    await assert.rejects(
      () =>
        resolveServerAuthContextAsync(
          { uid: 'uid_unknown', email: 'stranger@example.com', email_verified: true, name: 'Stranger' },
          { NODE_ENV: 'production', AMU_DATA_SOURCE_MODE: 'odoo-readonly' },
        ),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 403,
    );
  } finally {
    resetServerAuthPersistenceFromEnv();
  }
});

test('Batch 3E: Concurrent bootstrap requests cannot create competing admins, rate-limiting blocks brute force, and unequal-length secrets fail safely', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amu-boot-race-'));
  const prevSecret = process.env.AMU_ADMIN_BOOTSTRAP_SECRET;
  process.env.AMU_ADMIN_BOOTSTRAP_SECRET = 'exact-length-32-bootstrap-secret!';

  const claimsByToken = new Map<string, VerifiedTokenClaims>([
    ['t1', { uid: 'u1', email: 'u1@amu.example', email_verified: true, name: 'User 1' }],
    ['t2', { uid: 'u2', email: 'u2@amu.example', email_verified: true, name: 'User 2' }],
    ['t3', { uid: 'u3', email: 'u3@amu.example', email_verified: true, name: 'User 3' }],
    ['t4', { uid: 'u4', email: 'u4@amu.example', email_verified: true, name: 'User 4' }],
    ['t5', { uid: 'u5', email: 'u5@amu.example', email_verified: true, name: 'User 5' }],
  ]);

  try {
    setServerAuthPersistenceForTests(new FileBackedAuthPersistence(tempDir));
    const app = express();
    app.use(express.json());
    registerAuthAndWorkspaceRoutes(app, {
      authMiddleware: buildRequireAuth(async (tok) => {
        const c = claimsByToken.get(tok);
        if (!c) throw new Error('bad token');
        return c;
      }),
      dataSource: defaultDomainDataSource,
    });
    const srv = app.listen(0);
    await new Promise<void>((resolve) => srv.once('listening', resolve));
    const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;

    try {
      // 1. Unequal-length secret must return 403 cleanly (no RangeError)
      const rShort = await fetch(`${url}/api/admin/bootstrap`, {
        method: 'POST',
        headers: { Authorization: 'Bearer t1', 'X-Admin-Bootstrap-Secret': 'short' },
      });
      assert.equal(rShort.status, 403);

      // 2. Concurrent bootstrap race: 4 simultaneous requests from different users with valid secret
      const raceResults = await Promise.all(
        ['t2', 't3', 't4', 't5'].map((tok) =>
          fetch(`${url}/api/admin/bootstrap`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${tok}`,
              'X-Admin-Bootstrap-Secret': 'exact-length-32-bootstrap-secret!',
            },
          }),
        ),
      );
      const statuses = raceResults.map((r) => r.status);
      assert.equal(statuses.filter((s) => s === 200).length, 1, 'Exactly one concurrent bootstrap may succeed');
      assert.equal(statuses.filter((s) => s === 409).length, 3, 'All losing concurrent bootstraps must return 409');

      // 3. Rate limiter blocks 6th request from same IP (already sent 5: 1 short + 4 race = 5)
      const rLimited = await fetch(`${url}/api/admin/bootstrap`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer t1',
          'X-Admin-Bootstrap-Secret': 'another-wrong-secret',
        },
      });
      assert.equal(rLimited.status, 429);

      // 4. Bootstrap lock persists across restart
      setServerAuthPersistenceForTests(new FileBackedAuthPersistence(tempDir));
      const storeUsers = await new FileBackedAuthPersistence(tempDir).users.listUsers();
      const admins = storeUsers.filter((u) => u.role === EnterpriseRole.SYSTEM_ADMIN);
      assert.equal(admins.length, 1);

      // 5. Bootstrap secret never appears in audit file
      const auditRaw = fs.readFileSync(path.join(tempDir, 'security-audit.ndjson'), 'utf8');
      assert.equal(auditRaw.includes('exact-length-32-bootstrap-secret!'), false);
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  } finally {
    if (prevSecret === undefined) delete process.env.AMU_ADMIN_BOOTSTRAP_SECRET;
    else process.env.AMU_ADMIN_BOOTSTRAP_SECRET = prevSecret;
    resetServerAuthPersistenceFromEnv();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Batch 3E: File store rejects web-served paths, serializes concurrent role updates, and aborts privilege changes if mandatory audit fails', async () => {
  // 1. Web-served directories (public/ or dist/) rejected
  assert.throws(
    () => new FileBackedAuthPersistence(path.join(process.cwd(), 'public', 'auth')),
    AuthPersistenceUnavailableError,
  );
  assert.throws(
    () => new FileBackedAuthPersistence(path.join(process.cwd(), 'dist', 'auth')),
    AuthPersistenceUnavailableError,
  );

  // 2. Concurrent updates increment monotonic version without losing writes
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amu-conc-upd-'));
  try {
    const store = new FileBackedAuthPersistence(tempDir);
    setServerAuthPersistenceForTests(store);

    await Promise.all([
      setServerUserAssignmentAsync({
        uid: 'u_target',
        email: 'target@amu.example',
        role: EnterpriseRole.SALES_REP,
        branchId: 'branch_adama',
        actorUid: 'u_admin',
        reason: 'Concurrent update 1',
      }),
      setServerUserAssignmentAsync({
        uid: 'u_target',
        email: 'target@amu.example',
        role: EnterpriseRole.SALES_MANAGER,
        branchId: 'branch_hawassa',
        actorUid: 'u_admin',
        reason: 'Concurrent update 2',
      }),
    ]);

    const finalRec = await store.users.getUserByUid('u_target');
    assert.ok(finalRec);
    assert.equal(finalRec.version, 2);

    // 3. Mandatory audit persistence failure aborts role change rather than silently succeeding
    const brokenAuditStore = new InMemoryAuthPersistence();
    brokenAuditStore.audits.appendEvent = async () => {
      throw new Error('Disk full');
    };
    setServerAuthPersistenceForTests(brokenAuditStore);

    await assert.rejects(
      () =>
        setServerUserAssignmentAsync({
          uid: 'u_target',
          email: 'target@amu.example',
          role: EnterpriseRole.INVENTORY_MANAGER,
          actorUid: 'u_admin',
          reason: 'Should abort on audit failure',
        }),
      AuthPersistenceUnavailableError,
    );
  } finally {
    resetServerAuthPersistenceFromEnv();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Batch 3E: Database portability & audit sanitization checks pass across domain, server, and component modules', () => {
  const root = process.cwd();
  const mustBeFirebaseFree = [
    'server.ts',
    'src/types/enterprise.ts',
    'src/engines/forecasting.ts',
    'src/engines/pricingAndAssets.ts',
    'src/server/domainDataSource.ts',
    'src/server/odooConfig.ts',
    'src/server/odooClient.ts',
    'src/server/odooMapping.ts',
    'src/server/odooDataSource.ts',
    'src/server/aiGateway.ts',
    'src/server/authRepository.ts',
  ];

  for (const rel of mustBeFirebaseFree) {
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.equal(
      /from\s+['"]firebase/.test(content),
      false,
      `${rel} must remain free of direct Firebase/Firestore SDK imports`,
    );
  }

  // Audit sanitizer strips secrets, JWTs, Bearer tokens, and sensitive metadata keys
  const sanitized = sanitizeAuditEvent({
    id: 'aud_1',
    timestamp: new Date().toISOString(),
    actorUid: 'u1',
    actorEmail: 'u1@amu.example',
    actorRole: EnterpriseRole.SYSTEM_ADMIN,
    category: 'ADMIN',
    action: 'TEST',
    outcome: 'SUCCESS',
    path: '/api/admin/bootstrap',
    detail: 'Authorization Bearer secretToken123 jwt=eyJhbGciOiJIUzI1NiJ9.eyJ1aWQiOiIxIn0.sig bootstrap_secret=mysecret',
    metadata: {
      bootstrap_secret: 'leaked',
      apiKey: 'leaked',
      jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJ1aWQiOiIxIn0.sig',
      reason: 'Safe audit reason',
    },
  });
  const serialized = JSON.stringify(sanitized);
  assert.equal(serialized.includes('secretToken123'), false);
  assert.equal(serialized.includes('mysecret'), false);
  assert.equal(serialized.includes('eyJhbGciOiJIUzI1NiJ9'), false);
  assert.equal(serialized.includes('leaked'), false);
  assert.equal(sanitized.metadata?.reason, 'Safe audit reason');
});
