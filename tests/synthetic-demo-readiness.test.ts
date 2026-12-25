import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { SyntheticDemoDomainDataSource } from '../src/server/domainDataSource.ts';
import {
  isOdooQuotationHandoffEnabled,
  loadOdooQuotationHandoffConfig,
} from '../src/server/odooQuotationHandoff.ts';
import { FileBackedSalesWorkflowPersistence } from '../src/server/salesWorkflowRepository.ts';
import {
  SYNTHETIC_DEMO_KNOWLEDGE_DOCS,
  getAllSyntheticDemoSeedData,
  seedSyntheticWorkflowStateIfEmpty,
} from '../src/server/syntheticDemoSeed.ts';
import { runEnterpriseAssistantChat } from '../src/server/aiGateway.ts';
import { InMemoryKnowledgeRepository, KnowledgeService } from '../src/rag/knowledgeService.ts';
import { InMemoryVectorIndex } from '../src/rag/vectorIndex.ts';
import { EnterpriseRole, ROLE_PERMISSIONS, type AuthContext } from '../src/types/enterprise.ts';

function makeAuth(role: EnterpriseRole, allowedBranchIds: string[] = ['branch_addis_hq']): AuthContext {
  return {
    uid: `test_${role.toLowerCase().replace(/\s+/g, '_')}`,
    email: `${role.toLowerCase().replace(/\s+/g, '.')}@amu.example`,
    emailVerified: true,
    displayName: `Test ${role}`,
    role,
    branchId: allowedBranchIds[0] || 'branch_addis_hq',
    allowedBranchIds,
    allowAllBranches: role === EnterpriseRole.SYSTEM_ADMIN,
    active: true,
    permissions: { ...ROLE_PERMISSIONS[role] },
  };
}

test('Odoo quotation handoff is strictly disabled in synthetic-demo mode', () => {
  const envWithCreds: NodeJS.ProcessEnv = {
    AMU_DATA_SOURCE_MODE: 'synthetic-demo',
    ODOO_QUOTATION_HANDOFF_ENABLED: 'true',
    ODOO_HANDOFF_USERNAME: 'writer@example.com',
    ODOO_HANDOFF_API_KEY: 'dummy-test-key',
    ODOO_BASE_URL: 'https://odoo.example.com',
    ODOO_DB: 'demo_db',
  };
  assert.equal(isOdooQuotationHandoffEnabled(envWithCreds), false);
  assert.equal(loadOdooQuotationHandoffConfig(envWithCreds), null);

  // Default empty mode resolves to synthetic-demo -> also disabled
  const envDefaultMode: NodeJS.ProcessEnv = {
    ...envWithCreds,
    AMU_DATA_SOURCE_MODE: '',
  };
  assert.equal(isOdooQuotationHandoffEnabled(envDefaultMode), false);
});

test('synthetic demo seed populates interconnected records referencing real catalog SKUs and never overwrites user data', async () => {
  const tmpDir1 = fs.mkdtempSync(path.join(os.tmpdir(), 'amu-demo-seed-1-'));
  const tmpDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'amu-demo-seed-2-'));
  try {
    const store = new FileBackedSalesWorkflowPersistence(tmpDir1);
    const dataset = await new SyntheticDemoDomainDataSource().loadDomainDataset(
      makeAuth(EnterpriseRole.SYSTEM_ADMIN),
    );
    const realSkus = new Set(dataset.products.map((p) => p.sku));
    const realBranches = new Set(dataset.branches.map((b) => b.id));
    const realCustomers = new Set(dataset.customers.map((c) => c.id));

    // Verify foreign references match real synthetic dataset
    const seed = getAllSyntheticDemoSeedData();
    for (const draft of seed.quotationDrafts) {
      assert.equal(draft.isSynthetic, true);
      assert.equal(draft.officialOdooQuoteRef, null);
      assert.equal(realBranches.has(draft.branchId), true);
      if (draft.customerId) {
        assert.equal(realCustomers.has(draft.customerId), true);
      }
      for (const line of draft.lines) {
        assert.equal(realSkus.has(line.sku), true, `Unknown SKU in draft seed: ${line.sku}`);
      }
    }
    for (const opp of seed.savedOpportunities) {
      assert.equal(opp.isDemoFixture, true);
      assert.equal(realBranches.has(opp.branchId), true);
    }

    // Disabled when AMU_DATA_SOURCE_MODE is odoo-readonly
    const skippedMode = await seedSyntheticWorkflowStateIfEmpty(store, {
      env: { AMU_DATA_SOURCE_MODE: 'odoo-readonly' },
    });
    assert.equal(skippedMode.seeded, false);

    // First seed succeeds in synthetic-demo mode
    const first = await seedSyntheticWorkflowStateIfEmpty(store, {
      env: { AMU_DATA_SOURCE_MODE: 'synthetic-demo' },
    });
    assert.equal(first.seeded, true);
    assert.equal(first.counts.intakes, seed.intakes.length);
    assert.equal(first.counts.savedOpportunities, seed.savedOpportunities.length);
    assert.equal(first.counts.quotationDrafts, seed.quotationDrafts.length);
    assert.equal(first.counts.complianceAssessments, seed.complianceAssessments.length);

    // Second run MUST NOT overwrite or duplicate
    const second = await seedSyntheticWorkflowStateIfEmpty(store, {
      env: { AMU_DATA_SOURCE_MODE: 'synthetic-demo' },
    });
    assert.equal(second.seeded, false);
    assert.equal(second.reason, 'store-not-empty');

    // Verify AMU_DISABLE_DEMO_SEED=1 stops seeding on empty store
    const emptyStore2 = new FileBackedSalesWorkflowPersistence(tmpDir2);
    const disabled = await seedSyntheticWorkflowStateIfEmpty(emptyStore2, {
      env: { AMU_DATA_SOURCE_MODE: 'synthetic-demo', AMU_DISABLE_DEMO_SEED: '1' },
    });
    assert.equal(disabled.seeded, false);
    assert.equal(disabled.reason, 'AMU_DISABLE_DEMO_SEED=1');
  } finally {
    fs.rmSync(tmpDir1, { recursive: true, force: true });
    fs.rmSync(tmpDir2, { recursive: true, force: true });
  }
});

test('Ask AMU deterministic fallback answers grounded workflow questions without leaking restricted fields', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const auth = makeAuth(EnterpriseRole.SALES_REP, ['branch_addis_hq']);
    const dataset = await new SyntheticDemoDomainDataSource().loadDomainDataset(auth);
    const kb = new KnowledgeService({
      repository: new InMemoryKnowledgeRepository(),
      vectorIndex: new InMemoryVectorIndex(),
    });
    await kb.ensureSeededDocuments(SYNTHETIC_DEMO_KNOWLEDGE_DOCS);

    const seed = getAllSyntheticDemoSeedData();
    const workflowContext = {
      savedOpportunities: seed.savedOpportunities
        .filter((o) => o.branchId === 'branch_addis_hq')
        .map((o) => ({
          id: o.id,
          title: o.title,
          procuringOrganization: o.procuringOrganization,
          internalStatus: o.internalStatus,
          priority: o.priority,
          followUpDate: o.followUpDate,
          deadline: o.deadline,
          branchId: o.branchId,
          isDemoFixture: o.isDemoFixture,
        })),
      complianceSummaries: seed.complianceAssessments.map((a) => {
        const openRows = a.matrixRows.filter((r) => r.overallStatus !== 'Compliant');
        return {
          id: a.id,
          solutionTitle: a.solutionTitle,
          customerName: a.customerName,
          overallStatus: a.overallStatus,
          unsatisfiedCount: openRows.length,
          unsatisfiedItems: openRows.map((r) => `${r.requirementCode}: ${r.requirementTitle} (${r.overallStatus})`),
          missingComponents: a.missingComponents,
          branchId: a.branchId,
        };
      }),
      draftSummaries: seed.quotationDrafts.map((d) => ({
        id: d.id,
        draftNumber: d.draftNumber,
        title: d.title,
        customerName: d.customerName,
        customerSource: d.customerSource,
        status: d.status,
        branchId: d.branchId,
        isSynthetic: d.isSynthetic,
        lineSummary: d.lines.map((l) => `${l.quantity}x ${l.sku} (${l.productName})`).join(', '),
      })),
    };

    const oppRes = await runEnterpriseAssistantChat({
      prompt: 'Which saved opportunities need follow-up?',
      history: [],
      authContext: auth,
      dataset,
      knowledgeRetriever: kb,
      workflowContext,
    });
    assert.match(oppRes.reply, /Demo National Bank PLC/i);
    assert.match(oppRes.reply, /Synthetic Demo Fixture/i);

    const cmpRes = await runEnterpriseAssistantChat({
      prompt: 'Which compliance requirements are still unsatisfied?',
      history: [],
      authContext: auth,
      dataset,
      knowledgeRetriever: kb,
      workflowContext,
    });
    assert.match(cmpRes.reply, /REQ-03|REQ-04/i);
    assert.match(cmpRes.reply, /starter toner/i);

    const drfRes = await runEnterpriseAssistantChat({
      prompt: 'What is in my saved quotation drafts?',
      history: [],
      authContext: auth,
      dataset,
      knowledgeRetriever: kb,
      workflowContext,
    });
    assert.match(drfRes.reply, /AMU-DRF-091/i);
    assert.match(drfRes.reply, /MFP-5200-NET/i);
    assert.match(drfRes.reply, /not official Odoo/i);
    // Ensure restricted cost/margin values are NOT leaked in reply
    assert.doesNotMatch(drfRes.reply, /1320|3463|27\.7%/);
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});
