import 'dotenv/config';
import assert from 'node:assert/strict';
import test from 'node:test';
import { KnowledgeService } from '../src/rag/knowledgeService.ts';
import {
  MAX_PG_SOURCE_BYTES,
  PostgresKnowledgeRepository,
  PostgresVectorIndex,
} from '../src/rag/postgresKnowledgeAdapter.ts';
import {
  checkPostgresHealth,
  createPostgresPool,
  getDatabaseUrl,
  sanitizePostgresError,
  shouldUsePostgresSsl,
} from '../src/server/db/postgresPool.ts';
import { runMigrations } from '../src/server/db/migrate.ts';
import {
  clearSyntheticRowsOnly,
  getTableCounts,
  seedSyntheticDatabase,
} from '../src/server/db/seed.ts';
import {
  handoffDraftToOdooQuotation,
  isOdooQuotationHandoffEnabled,
} from '../src/server/odooQuotationHandoff.ts';
import { PostgresAuthPersistence } from '../src/server/postgresAuthAdapter.ts';
import { PostgresSyntheticDomainDataSource } from '../src/server/postgresDomainDataSource.ts';
import { PostgresSalesWorkflowPersistence } from '../src/server/postgresSalesWorkflowAdapter.ts';
import { PostgresUserWorkspaceStore } from '../src/server/postgresUserWorkspaceAdapter.ts';
import fs from 'node:fs';
import path from 'node:path';
import {
  generateFullSyntheticDataset,
  TARGET_SEED_COUNTS,
} from '../src/server/syntheticDatasetGenerator.ts';
import { EnterpriseRole } from '../src/types/enterprise.ts';

test('SQL bootstrap separates amu_migrator and amu_app least-privilege roles without touching Odoo DBs', () => {
  const step1 = fs.readFileSync(path.resolve('db/setup_local_amu_demo.sql'), 'utf8');
  const step2 = fs.readFileSync(path.resolve('db/setup_local_amu_demo_step2_schema.sql'), 'utf8');
  const harden = fs.readFileSync(path.resolve('db/harden_app_role.sql'), 'utf8');

  const stripComments = (sql: string) =>
    sql
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith('--'))
      .join('\n');

  assert.match(step1, /CREATE ROLE amu_migrator/);
  assert.match(step1, /CREATE ROLE amu_app/);
  assert.match(step1, /CREATE DATABASE amu_demo OWNER amu_migrator/);
  assert.ok(!/\\gexec/i.test(stripComments(step1)), 'Step 1 must stay pgAdmin-safe (no \\gexec)');
  assert.ok(!/\\connect/i.test(stripComments(step2)), 'Step 2 must stay pgAdmin-safe (no \\connect)');
  assert.equal((step1.match(/NOSUPERUSER/g) ?? []).length >= 2, true);
  assert.match(harden, /REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public\.amu_security_audit FROM amu_app/);
  assert.match(harden, /GRANT SELECT, INSERT ON TABLE public\.amu_security_audit TO amu_app/);
  assert.match(harden, /REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public\.schema_migrations FROM amu_app/);
  assert.ok(!/DROP DATABASE.*mydb11|TRUNCATE.*mydb11|ALTER DATABASE.*mydb11/i.test(step1 + step2 + harden));
});

test('synthetic dataset generator matches all target counts and interconnects records', async () => {
  const ds = await generateFullSyntheticDataset();

  assert.equal(ds.branches.length, TARGET_SEED_COUNTS.branches);
  assert.equal(ds.productCategories.length, TARGET_SEED_COUNTS.productCategories);
  assert.equal(ds.suppliers.length, TARGET_SEED_COUNTS.suppliers);
  assert.equal(ds.products.length, TARGET_SEED_COUNTS.products);
  assert.equal(ds.supplierProducts.length, TARGET_SEED_COUNTS.supplierProducts);
  assert.equal(ds.inventory.length, TARGET_SEED_COUNTS.inventory);
  assert.equal(ds.customers.length, TARGET_SEED_COUNTS.customers);
  assert.equal(ds.contacts.length, TARGET_SEED_COUNTS.contacts);
  assert.equal(ds.opportunities.length, TARGET_SEED_COUNTS.opportunities);
  assert.equal(ds.interactions.length, TARGET_SEED_COUNTS.interactions);
  assert.equal(ds.rfpRequirements.length, TARGET_SEED_COUNTS.rfpRequirements);
  assert.equal(ds.solutionDesigns.length, TARGET_SEED_COUNTS.solutionDesigns);
  assert.equal(ds.complianceAssessments.length, TARGET_SEED_COUNTS.complianceAssessments);
  assert.equal(ds.quotationDrafts.length, TARGET_SEED_COUNTS.quotationDrafts);
  assert.equal(ds.followUpActivities.length, TARGET_SEED_COUNTS.followUpActivities);
  assert.equal(ds.assets.length, TARGET_SEED_COUNTS.assets);
  assert.equal(ds.knowledgeDocs.length, TARGET_SEED_COUNTS.knowledgeDocs);

  // Verify foreign-key integrity in memory
  const branchIds = new Set(ds.branches.map((b) => b.id));
  const customerIds = new Set(ds.customers.map((c) => c.id));
  const productIds = new Set(ds.products.map((p) => p.id));
  const supplierIds = new Set(ds.suppliers.map((s) => s.id));
  const oppIds = new Set(ds.opportunities.map((o) => o.id));

  for (const c of ds.customers) assert.ok(branchIds.has(c.branchId));
  for (const cnt of ds.contacts) assert.ok(customerIds.has(cnt.customerId));
  for (const sp of ds.supplierProducts) {
    assert.ok(supplierIds.has(sp.supplierId));
    assert.ok(productIds.has(sp.productId));
  }
  const uniqueInvPairs = new Set<string>();
  for (const inv of ds.inventory) {
    assert.ok(branchIds.has(inv.branchId));
    assert.ok(productIds.has(inv.productId));
    const key = `${inv.productId}|${inv.branchId}`;
    assert.ok(!uniqueInvPairs.has(key), `Duplicate inventory pair ${key}`);
    uniqueInvPairs.add(key);
  }
  for (const sol of ds.solutionDesigns) {
    if (sol.customerId) assert.ok(customerIds.has(sol.customerId));
    if (sol.opportunityId) assert.ok(oppIds.has(sol.opportunityId));
    assert.ok(sol.lines.length >= 2);
    for (const l of sol.lines) assert.ok(productIds.has(l.productId));
  }
  // Confirm zero false Odoo quote references on synthetic drafts
  for (const d of ds.quotationDrafts) {
    assert.equal(d.officialOdooQuoteRef ?? null, null);
    assert.equal(d.handoffConfirmed, false);
  }
  // Confirm ETB commercial scenarios exist
  assert.ok(ds.quotationDrafts.some((d) => d.currency === 'ETB'));
});

test('Odoo integration stays strictly disabled in synthetic-demo mode with no outbound calls', async () => {
  const demoEnv: NodeJS.ProcessEnv = {
    AMU_DATA_SOURCE_MODE: 'synthetic-demo',
    ODOO_QUOTATION_HANDOFF_ENABLED: 'true',
    ODOO_BASE_URL: 'https://altaeims.com',
    ODOO_DB: 'mydb11',
    ODOO_HANDOFF_USERNAME: 'demo-user',
    ODOO_HANDOFF_API_KEY: 'dummy-key',
  };
  assert.equal(isOdooQuotationHandoffEnabled(demoEnv), false);

  const ds = await generateFullSyntheticDataset();
  await assert.rejects(
    () => handoffDraftToOdooQuotation(ds.quotationDrafts[0], demoEnv),
    /not enabled/i,
  );
});

test('PostgreSQL pool helpers sanitize secrets and detect SSL mode correctly', async () => {
  const leaked = 'FATAL: connection failed for postgresql://amu_app:SuperSecret99@db.example.com/amu_demo?password=abc';
  const clean = sanitizePostgresError(new Error(leaked));
  assert.ok(!clean.includes('SuperSecret99'));
  assert.ok(!clean.includes('password=abc'));
  assert.ok(clean.includes('[REDACTED]'));

  assert.equal(shouldUsePostgresSsl('postgresql://amu_app:pw@127.0.0.1:5432/amu_demo', {}), false);
  assert.equal(shouldUsePostgresSsl('postgresql://amu_app:pw@localhost:5432/amu_demo', {}), false);
  assert.deepEqual(
    shouldUsePostgresSsl('postgresql://amu_app:pw@ep-demo.neon.tech/amu_demo?sslmode=require', {}),
    { rejectUnauthorized: false },
  );

  const unconfigured = await checkPostgresHealth({ DATABASE_URL: '' });
  assert.equal(unconfigured.configured, false);
  assert.equal(unconfigured.connected, false);
});

const liveDbUrl = getDatabaseUrl();

test(
  'PostgreSQL end-to-end persistence, migrations, idempotent seed, RAG, RBAC, and restart durability',
  { skip: !liveDbUrl ? 'DATABASE_URL not configured in environment yet' : false },
  async () => {
    const pool = createPostgresPool(process.env, liveDbUrl);
    try {
      // 1. Migrations repeatable
      const mig1 = await runMigrations(pool);
      const mig2 = await runMigrations(pool);
      assert.equal(mig2.applied.length, 0);
      assert.equal(mig2.skipped.length, mig1.total);

      // 2. Idempotent synthetic seed
      await seedSyntheticDatabase(pool);
      const counts1 = await getTableCounts(pool);
      assert.equal(counts1.customers, TARGET_SEED_COUNTS.customers);
      assert.equal(counts1.customer_contacts, TARGET_SEED_COUNTS.contacts);
      assert.equal(counts1.suppliers, TARGET_SEED_COUNTS.suppliers);
      assert.equal(counts1.products, TARGET_SEED_COUNTS.products);
      assert.equal(counts1.product_categories, TARGET_SEED_COUNTS.productCategories);
      assert.equal(counts1.branches, TARGET_SEED_COUNTS.branches);
      assert.equal(counts1.inventory_items, TARGET_SEED_COUNTS.inventory);
      assert.equal(counts1.supplier_products, TARGET_SEED_COUNTS.supplierProducts);
      assert.equal(counts1.saved_opportunities, TARGET_SEED_COUNTS.opportunities);
      assert.equal(counts1.customer_interactions, TARGET_SEED_COUNTS.interactions);
      assert.equal(counts1.rfp_requirements, TARGET_SEED_COUNTS.rfpRequirements);
      assert.equal(counts1.solution_designs, TARGET_SEED_COUNTS.solutionDesigns);
      assert.equal(counts1.solution_compliance_assessments, TARGET_SEED_COUNTS.complianceAssessments);
      assert.equal(counts1.quotation_drafts, TARGET_SEED_COUNTS.quotationDrafts);
      assert.equal(counts1.follow_up_activities, TARGET_SEED_COUNTS.followUpActivities);
      assert.equal(counts1.installed_assets, TARGET_SEED_COUNTS.assets);
      assert.ok(
        counts1.knowledge_documents >= TARGET_SEED_COUNTS.knowledgeDocs,
        `Expected at least ${TARGET_SEED_COUNTS.knowledgeDocs} knowledge_documents (got ${counts1.knowledge_documents})`,
      );

      // 3. Re-running seed never overwrites or deletes user-created records
      const workflow = new PostgresSalesWorkflowPersistence(pool);
      const testIntakeId = 'intake_pg_test_persist_01';
      await workflow.intakes.saveIntake({
        id: testIntakeId,
        companyName: 'User Created Test Co',
        segment: 'SME',
        branchId: 'branch_addis_hq',
        requirementsSummary: 'Created after seed',
        status: 'draft-intake',
        officialOdooCustomerId: null,
        handoffConfirmed: false,
        ownerUid: 'uid_pg_test',
        createdByEmail: 'tester@amu.example',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      await seedSyntheticDatabase(pool);
      const counts2 = await getTableCounts(pool);
      assert.equal(counts2.customers, counts1.customers);
      const stillThere = await workflow.intakes.getIntakeById(testIntakeId);
      assert.ok(stillThere, 'User-created intake must survive repeated seed');
      await clearSyntheticRowsOnly(pool);
      const afterSyntheticClear = await workflow.intakes.getIntakeById(testIntakeId);
      assert.ok(afterSyntheticClear, 'User-created intake must survive synthetic-only reseed');
      await seedSyntheticDatabase(pool);
      await workflow.intakes.deleteIntake(testIntakeId);

      // 4. Auth persistence, Firebase UID mapping, groups, and audit log
      const authStore = new PostgresAuthPersistence(pool);
      const testUid = 'firebase_uid_pg_test_01';
      await authStore.users.saveUserAssignment({
        uid: testUid,
        email: 'pg-test-user@amu.example',
        displayName: 'PG Test User',
        role: EnterpriseRole.SALES_REP,
        branchId: 'branch_adama',
        allowedBranchIds: ['branch_adama'],
        active: true,
        provisioned: true,
        updatedAt: new Date().toISOString(),
      });
      await authStore.audits.appendEvent({
        id: `aud_pg_test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        timestamp: new Date().toISOString(),
        actorUid: testUid,
        actorEmail: 'pg-test-user@amu.example',
        actorRole: EnterpriseRole.SALES_REP,
        category: 'AUTH',
        action: 'TEST_LOGIN',
        outcome: 'SUCCESS',
        path: '/api/auth/me',
        branchId: 'branch_adama',
        detail: 'PostgreSQL persistence verification login',
      });

      // 5. Simulate restart with a brand-new pool connection
      const pool2 = createPostgresPool(process.env, liveDbUrl);
      try {
        const authStore2 = new PostgresAuthPersistence(pool2);
        const reloadedUser = await authStore2.users.getUserByUid(testUid);
        assert.equal(reloadedUser?.branchId, 'branch_adama');
        assert.equal(reloadedUser?.role, EnterpriseRole.SALES_REP);

        // Domain data source reads directly from PostgreSQL
        const pgSource = new PostgresSyntheticDomainDataSource(pool2);
        const domain = await pgSource.loadDomainDataset({
          uid: testUid,
          email: 'pg-test-user@amu.example',
          emailVerified: true,
          displayName: 'PG Test User',
          role: EnterpriseRole.SALES_REP,
          branchId: 'branch_adama',
          allowedBranchIds: ['branch_adama'],
          allowAllBranches: false,
          active: true,
          permissions: {
            viewCostsAndMargins: false,
            viewCustomerPii: true,
            approveQuotations: false,
            approvePurchaseOrders: false,
            manageInventory: false,
            createQuotations: true,
            approveOutreach: false,
            manageAssetsAndService: false,
            manageUsersAndIntegrations: false,
            viewAuditLogs: false,
            exportReports: true,
          },
        });
        assert.equal(domain.products.length, TARGET_SEED_COUNTS.products);
        assert.equal(domain.customers.length, TARGET_SEED_COUNTS.customers);

        // RAG lexical retrieval & citations from PostgreSQL
        const kbRepo = new PostgresKnowledgeRepository(pool2);
        const kbSvc = new KnowledgeService({
          repository: kbRepo,
          vectorIndex: new PostgresVectorIndex(pool2),
        });
        const retrieved = await kbSvc.retrieve({
          query: 'Smart-UPS 2200VA continuous load 1980W rack',
          authContext: {
            uid: testUid,
            email: 'pg-test-user@amu.example',
            emailVerified: true,
            displayName: 'PG Test User',
            role: EnterpriseRole.SALES_REP,
            branchId: 'branch_addis_hq',
            allowedBranchIds: ['branch_addis_hq'],
            allowAllBranches: true,
            active: true,
            permissions: {
              viewCostsAndMargins: false,
              viewCustomerPii: true,
              approveQuotations: false,
              approvePurchaseOrders: false,
              manageInventory: false,
              createQuotations: true,
              approveOutreach: false,
              manageAssetsAndService: false,
              manageUsersAndIntegrations: false,
              viewAuditLogs: false,
              exportReports: true,
            },
          },
        });
        assert.equal(retrieved.insufficientEvidence, false);
        assert.ok(retrieved.citations.length > 0);
        assert.equal(retrieved.retrievalMode, 'lexical-only');

        // BYTEA roundtrip check
        const sampleBytes = Buffer.from('%PDF-1.4 AMU synthetic test bytes');
        await kbRepo.saveSourceBytes('kb_demo_ups_2200_ds', sampleBytes);
        const loadedBytes = await kbRepo.loadSourceBytes('kb_demo_ups_2200_ds');
        assert.ok(loadedBytes?.equals(sampleBytes));
        await kbRepo.deleteSourceBytes('kb_demo_ups_2200_ds');

        // Atomic ingestion regression check (parent -> source bytes -> chunks in one transaction)
        const atomicDocId = 'kb_pg_test_atomic_upload';
        const atomicBytes = Buffer.from(
          'AMU Atomic Ingestion Test\n\nWi-Fi 6 demo datasheet U6-Pro 18W PoE+ NET-AP6-PRO.',
          'utf8',
        );
        try {
          const ingestRes = await kbSvc.ingestDocument({
            id: atomicDocId,
            title: 'Atomic FK Regression Test Datasheet',
            category: 'Product Datasheet',
            resourceGroup: 'product-docs',
            productSku: 'NET-AP6-PRO',
            linkedProductIds: ['prod_ap_wifi6'],
            linkedSkus: ['NET-AP6-PRO'],
            sourceFilename: 'atomic-fk-test.txt',
            mimeType: 'text/plain',
            buffer: atomicBytes,
            provenance: 'amu-uploaded',
            uploadedByUid: testUid,
          });
          assert.equal(ingestRes.status, 'indexed');
          assert.ok(ingestRes.chunksCreated >= 1);
          const storedBytes = await kbRepo.loadSourceBytes(atomicDocId);
          assert.ok(storedBytes?.equals(atomicBytes));
          const fileMeta = await pool2.query<{ mime_type: string; byte_size: number }>(
            'SELECT mime_type, byte_size FROM knowledge_document_files WHERE document_id = $1',
            [atomicDocId],
          );
          assert.equal(fileMeta.rows[0]?.mime_type, 'text/plain');
          assert.equal(fileMeta.rows[0]?.byte_size, atomicBytes.byteLength);
        } finally {
          await kbRepo.deleteDocument(atomicDocId);
        }

        // FK constraint must remain active (23503 on missing parent)
        await assert.rejects(
          () => kbRepo.saveSourceBytes('kb_pg_nonexistent_parent_check', Buffer.from('x'), 'text/plain'),
          (err: unknown) => {
            const pgErr = err as { code?: string; constraint?: string };
            return (
              pgErr.code === '23503' &&
              pgErr.constraint === 'knowledge_document_files_document_id_fkey'
            );
          },
        );

        // Oversized buffer (>MAX_PG_SOURCE_BYTES) must roll back atomically without leaving an orphan parent row
        const oversizedId = 'kb_pg_test_oversized_rollback';
        const header = Buffer.from('AMU Oversized Rollback Test.\n\n', 'utf8');
        const oversizedBytes = Buffer.concat([
          header,
          Buffer.alloc(MAX_PG_SOURCE_BYTES + 128 - header.byteLength, 0x20),
        ]);
        await assert.rejects(
          () =>
            kbSvc.ingestDocument({
              id: oversizedId,
              title: 'Oversized Atomic Rollback Check',
              category: 'Product Datasheet',
              sourceFilename: 'oversized-rollback.txt',
              mimeType: 'text/plain',
              buffer: oversizedBytes,
              provenance: 'amu-uploaded',
              uploadedByUid: testUid,
            }),
          /exceeds PostgreSQL BYTEA storage limit/i,
        );
        assert.equal(await kbRepo.getDocumentById(oversizedId), null);
        assert.equal(await kbRepo.loadSourceBytes(oversizedId), null);

        // AI conversations & preferences owner isolation
        const userStore = new PostgresUserWorkspaceStore(pool2);
        await userStore.savePreferences(testUid, { preferredBranchId: 'branch_adama', theme: 'light' });
        assert.equal((await userStore.getPreferences(testUid))?.preferredBranchId, 'branch_adama');
        await userStore.savePreferences(testUid, { preferredBranchId: 'branch_adama', theme: 'dark' });
        assert.equal((await userStore.getPreferences(testUid))?.theme, 'dark');
        assert.equal(await userStore.getPreferences('other_user_uid'), null);

        await authStore2.users.deleteUserByUid?.(testUid);
      } finally {
        await pool2.end();
      }
    } finally {
      await pool.end();
    }
  },
);
