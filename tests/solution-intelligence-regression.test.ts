import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  computeSolutionConfigFingerprint,
  generateContextualClarifyingQuestions,
  validateSolutionCompatibility,
} from '../src/engines/productIntelligence.ts';
import { SyntheticDemoDomainDataSource } from '../src/server/domainDataSource.ts';
import { executeAiTool, runEnterpriseAssistantChat } from '../src/server/aiGateway.ts';
import { FileBackedSalesWorkflowPersistence } from '../src/server/salesWorkflowRepository.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type AuthContext,
} from '../src/types/enterprise.ts';

function buildAuth(role: EnterpriseRole, branchId = 'branch_addis_hq'): AuthContext {
  const allowAllBranches = role === EnterpriseRole.SYSTEM_ADMIN;
  return {
    uid: `reg_${role}`,
    email: `${role}@amu.example`,
    displayName: role,
    role,
    branchId,
    allowedBranchIds: allowAllBranches ? [] : [branchId],
    allowAllBranches,
    permissions: ROLE_PERMISSIONS[role],
    active: true,
    emailVerified: true,
  };
}

describe('Solution Intelligence Regression Suite', () => {
  it('handles 12x MFP-5200-NET without server UPS assumptions, misclassified toner, or rack assertions', async () => {
    const ds = new SyntheticDemoDomainDataSource();
    const dataset = await ds.loadDomainDataset(buildAuth(EnterpriseRole.SALES_REP));
    const mfp = dataset.products.find((p) => p.sku === 'MFP-5200-NET');
    assert.ok(mfp, 'MFP-5200-NET must exist in demo catalog');

    // Verify toner moved out of requiredAccessories into consumableSkus
    assert.ok(!mfp.specifications?.requiredAccessories?.includes('TNR-528-HY'));
    assert.ok(mfp.specifications?.consumableSkus?.includes('TNR-528-HY'));
    assert.equal(mfp.specifications?.shipsWithStarterConsumable, 'unknown');

    const items = [{ productId: mfp.id, quantity: 12 }];
    const result = validateSolutionCompatibility(items, dataset.products, {
      requireBackupPower: true,
      requireRackEnclosure: false,
    });

    assert.equal(result.overallStatus, 'Requires Manual Verification');

    // Power breakdown must be traceable & clearly marked unverified-demo (not verified continuous draw)
    assert.equal(result.powerSummary.calculationStatus, 'qualified-estimate');
    assert.equal(result.powerSummary.perProductBreakdown.length, 1);
    const line = result.powerSummary.perProductBreakdown[0];
    assert.equal(line.sku, 'MFP-5200-NET');
    assert.equal(line.quantity, 12);
    assert.equal(line.perUnitWatts, 620);
    assert.equal(line.lineWatts, 7440);
    assert.equal(line.powerType, 'unverified-demo');
    assert.match(line.sourceNote, /unverified|demo|peak/i);
    assert.ok(result.powerSummary.assumptions.length > 0);
    assert.equal(result.powerSummary.containsHighInrushLaserPrinters, true);
    assert.equal(result.powerSummary.containsServerOrStorage, false);

    // Must NOT auto-recommend PWR-UPS-2200R or mention server/storage requirements
    assert.ok(!result.missingComponents.some((m) => m.sku === 'PWR-UPS-2200R'));
    assert.ok(!result.missingComponents.some((m) => /server\/storage infrastructure/i.test(m.reason)));

    // Toner must be classified as consumable with unknown initial-operation status
    const toner = result.missingComponents.find((m) => m.sku === 'TNR-528-HY');
    assert.ok(toner, 'TNR-528-HY should appear as a consumable notice');
    assert.equal(toner.classification, 'consumable');
    assert.equal(toner.isRecurringConsumable, true);
    assert.equal(toner.requiredForInitialOperation, 'unknown');
    assert.equal(toner.parentSku, 'MFP-5200-NET');

    // Rack must NOT apply to printers-only solution
    assert.equal(result.rackSummary.applicable, false);
    assert.equal(result.rackSummary.requiredRackUnits, 0);
    assert.match(result.rackSummary.statusNote, /not applicable/i);

    // Context-aware clarifying questions when no customer is provided
    const questions = generateContextualClarifyingQuestions(items, dataset.products, result, {
      customerName: '',
      requireBackupPower: true,
      requireRackEnclosure: false,
    });
    assert.equal(questions.length, 4);
    assert.ok(questions.some((q) => /single site|multiple branches/i.test(q)));
    assert.ok(questions.some((q) => /monthly print volume|color vs\. monochrome/i.test(q)));
    assert.ok(questions.some((q) => /toner|consumable/i.test(q)));
    assert.ok(questions.some((q) => /backup power|runtime/i.test(q)));
    assert.ok(questions.some((q) => /customer context has not been provided/i.test(q)));
  });

  it('AI tool and structured fallback preserve deterministic status and redact unauthorized cost/margin', async () => {
    const ds = new SyntheticDemoDomainDataSource();
    const auth = buildAuth(EnterpriseRole.SALES_REP);
    const dataset = await ds.loadDomainDataset(auth);

    const toolOutput = executeAiTool(
      'validate_solution_compatibility',
      {
        items: [{ sku: 'MFP-5200-NET', quantity: 12 }],
        requireBackupPower: true,
        requireRackEnclosure: false,
      },
      auth,
      dataset,
      new Set(),
      [],
      'branch_addis_hq',
    ) as {
      overallStatus: string;
      productMetadata: Array<Record<string, unknown>>;
      clarifyingQuestions: string[];
      rackSummary: { applicable: boolean };
    };

    assert.equal(toolOutput.overallStatus, 'Requires Manual Verification');
    assert.equal(toolOutput.rackSummary.applicable, false);
    assert.equal(toolOutput.productMetadata.length, 1);
    assert.equal('costPrice' in toolOutput.productMetadata[0], false);
    assert.equal('grossMarginPct' in toolOutput.productMetadata[0], false);
    assert.equal(toolOutput.clarifyingQuestions.length, 4);

    // Run fallback path with GEMINI_API_KEY cleared temporarily
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const response = await runEnterpriseAssistantChat({
        prompt:
          'Advisory request only: Call validate_solution_compatibility with items [{ sku: "MFP-5200-NET", quantity: 12 }], requireBackupPower=true, requireRackEnclosure=false.',
        history: [],
        authContext: auth,
        dataset,
        branchFilter: 'branch_addis_hq',
      });
      assert.match(response.reply, /Requires Manual Verification/);
      assert.match(response.reply, /Not applicable — no selected products require rack mounting/i);
      assert.match(response.reply, /customer context has not been provided/i);
      assert.match(response.reply, /Deterministic Rule Result/);
      assert.match(response.reply, /Verified Fact/);
      assert.ok(!/PWR-UPS-2200R/.test(response.reply));
    } finally {
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    }
  });

  it('keeps genuine server + networking bundle Compatible with accurate power and rack metrics', async () => {
    const ds = new SyntheticDemoDomainDataSource();
    const dataset = await ds.loadDomainDataset(buildAuth(EnterpriseRole.SALES_MANAGER));
    const bySku = (sku: string) => {
      const found = dataset.products.find((p) => p.sku === sku);
      assert.ok(found, `Missing ${sku}`);
      return found.id;
    };

    const result = validateSolutionCompatibility(
      [
        { productId: bySku('SRV-DL380-G11'), quantity: 1 },
        { productId: bySku('LIC-OS-SRV-STD'), quantity: 1 },
        { productId: bySku('NAS-RS1221-8B'), quantity: 1 },
        { productId: bySku('NET-SW24-POE'), quantity: 1 },
        { productId: bySku('CBL-DAC-SFP10G'), quantity: 1 },
        { productId: bySku('NET-AP6-PRO'), quantity: 2 },
        { productId: bySku('PWR-UPS-2200R'), quantity: 1 },
        { productId: bySku('INF-RACK-42U'), quantity: 1 },
      ],
      dataset.products,
      { requireBackupPower: true, requireRackEnclosure: true },
    );

    assert.equal(result.overallStatus, 'Compatible');
    assert.equal(result.powerSummary.totalLoadWatts, 1566);
    assert.equal(result.powerSummary.upsCapacityWatts, 1980);
    assert.equal(result.powerSummary.upsHeadroomWatts, 414);
    assert.equal(result.rackSummary.applicable, true);
    assert.equal(result.rackSummary.requiredRackUnits, 7);
    assert.equal(result.rackSummary.availableCabinetUnits, 42);
    assert.equal(result.missingComponents.length, 0);
  });

  it('invalidates configuration fingerprint when products, quantities, notes, or flags change', () => {
    const base = computeSolutionConfigFingerprint({
      items: [{ productId: 'p1', quantity: 12 }],
      customerName: 'Acme Corp',
      requirementsNotes: 'HQ rollout',
      requireBackupPower: true,
      requireRackEnclosure: false,
    });
    const sameOrderIndependent = computeSolutionConfigFingerprint({
      items: [{ productId: 'p1', quantity: 12 }],
      customerName: 'acme corp',
      requirementsNotes: 'HQ rollout',
      requireBackupPower: true,
      requireRackEnclosure: false,
    });
    assert.equal(base, sameOrderIndependent);

    assert.notEqual(
      base,
      computeSolutionConfigFingerprint({
        items: [{ productId: 'p1', quantity: 13 }],
        customerName: 'Acme Corp',
        requirementsNotes: 'HQ rollout',
        requireBackupPower: true,
        requireRackEnclosure: false,
      }),
    );
    assert.notEqual(
      base,
      computeSolutionConfigFingerprint({
        items: [{ productId: 'p1', quantity: 12 }],
        customerName: 'Acme Corp',
        requirementsNotes: 'HQ rollout + spare units',
        requireBackupPower: true,
        requireRackEnclosure: false,
      }),
    );
    assert.notEqual(
      base,
      computeSolutionConfigFingerprint({
        items: [{ productId: 'p1', quantity: 12 }],
        customerName: 'Acme Corp',
        requirementsNotes: 'HQ rollout',
        requireBackupPower: false,
        requireRackEnclosure: false,
      }),
    );
  });

  it('persists centralized retention policy with safe bounds and mandatory record protections', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amu-retention-test-'));
    try {
      const store = new FileBackedSalesWorkflowPersistence(tmpDir);
      const initial = await store.retentionPolicy.getRetentionPolicy();
      assert.equal(initial.draftInactivityDays, 90);
      assert.equal(initial.defaultAction, 'archive');
      assert.equal(initial.preserveApprovedAssessments, true);
      assert.equal(initial.preserveAuditHistory, true);
      assert.equal(initial.preserveOdooLinkedRecords, true);

      const updated = await store.retentionPolicy.saveRetentionPolicy({
        draftInactivityDays: 3, // below min 7 -> clamped
        archivedDraftRetentionDays: 9999, // above max 3650 -> clamped
        defaultAction: 'manual-review',
        preserveApprovedAssessments: true,
        preserveAuditHistory: true,
        preserveOdooLinkedRecords: true,
        updatedByUid: 'admin_1',
      });
      assert.equal(updated.draftInactivityDays, 7);
      assert.equal(updated.archivedDraftRetentionDays, 3650);
      assert.equal(updated.defaultAction, 'manual-review');

      const reloaded = await store.retentionPolicy.getRetentionPolicy();
      assert.equal(reloaded.draftInactivityDays, 7);
      assert.equal(reloaded.defaultAction, 'manual-review');
      assert.equal(reloaded.updatedByUid, 'admin_1');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
