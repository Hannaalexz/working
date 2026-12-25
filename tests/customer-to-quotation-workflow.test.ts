import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  FileBackedSalesWorkflowPersistence,
  createWorkflowId,
  findCustomerDuplicates,
  redactDraftForPermissions,
  redactIntakeForPermissions,
  redactInteractionForPermissions,
  setSalesWorkflowPersistenceForTests,
} from '../src/server/salesWorkflowRepository.ts';
import {
  runEnterpriseAssistantChat,
  type AiInteractionClient,
} from '../src/server/aiGateway.ts';
import {
  PLATFORM_KNOWLEDGE_DOCS,
  SyntheticDemoDomainDataSource,
  type DomainDataSource,
} from '../src/server/domainDataSource.ts';
import { KnowledgeService } from '../src/rag/knowledgeService.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type AmuQuotationDraft,
  type AuthContext,
  type Customer,
  type CustomerIntakeRecord,
  type CustomerInteractionRecord,
} from '../src/types/enterprise.ts';

function makeAuth(
  role: EnterpriseRole,
  overrides: Partial<AuthContext> = {},
): AuthContext {
  return {
    uid: `uid_${role}`,
    email: `${role.toLowerCase().replace(/\s+/g, '.')}@amu.example`,
    emailVerified: true,
    active: true,
    displayName: role,
    role,
    branchId: 'branch_addis_hq',
    allowedBranchIds: ['branch_addis_hq'],
    allowAllBranches: role === EnterpriseRole.SYSTEM_ADMIN || role === EnterpriseRole.EXECUTIVE,
    permissions: { ...ROLE_PERMISSIONS[role] },
    allowedAgents: ['sales', 'product', 'customer', 'inventory', 'assets', 'executive'],
    ...overrides,
  };
}

describe('Customer-to-Quotation AMU Workflow', () => {
  let tmpDir = '';

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amu-wf-test-'));
  });

  after(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('persists intakes, interactions, and quotation drafts across repository restarts', async () => {
    const store1 = new FileBackedSalesWorkflowPersistence(tmpDir);
    const now = new Date().toISOString();

    const intake: CustomerIntakeRecord = {
      id: createWorkflowId('intake'),
      companyName: 'Abyssinia Logistics PLC',
      segment: 'Corporate Enterprise',
      branchId: 'branch_addis_hq',
      contactName: 'Dawit Bekele',
      contactEmail: 'dawit@abyssinia-log.example',
      contactPhone: '+251 911 223344',
      requirementsSummary: 'Needs 2 high-duty MFPs and UPS backup.',
      status: 'draft-intake',
      officialOdooCustomerId: null,
      handoffConfirmed: false,
      ownerUid: 'uid_rep',
      createdByEmail: 'rep@amu.example',
      createdAt: now,
      updatedAt: now,
    };
    await store1.intakes.saveIntake(intake);

    const interaction: CustomerInteractionRecord = {
      id: createWorkflowId('int'),
      branchId: 'branch_addis_hq',
      targetType: 'intake',
      intakeId: intake.id,
      type: 'requirement',
      title: 'Print volume target',
      content: 'Customer expects 10,000 pages/month with duplex and network support.',
      followUpDueDate: '2026-12-28',
      followUpCompleted: false,
      source: 'amu-user',
      createdByUid: 'uid_rep',
      createdByEmail: 'rep@amu.example',
      createdAt: now,
      updatedAt: now,
    };
    await store1.interactions.saveInteraction(interaction);

    const draftNumber = await store1.nextDraftNumber();
    const draft: AmuQuotationDraft = {
      id: createWorkflowId('draft'),
      draftNumber,
      title: 'Advisory Quote — Abyssinia Logistics',
      branchId: 'branch_addis_hq',
      customerSource: 'amu-intake',
      intakeId: intake.id,
      customerName: intake.companyName,
      status: 'AMU Advisory Draft',
      officialOdooQuoteRef: null,
      officialOdooCustomerId: null,
      currency: 'ETB',
      provenanceLabel: 'Test Source',
      isSynthetic: false,
      paymentTerms: 'Review required',
      discountPct: 0,
      deliveryFee: 0,
      subtotal: 120000,
      discountAmount: 0,
      estimatedTotal: 120000,
      pricingComplete: false,
      unavailablePriceCount: 1,
      taxNote: 'Taxes calculated strictly in Odoo 18.',
      estimatedMarginPct: 18.5,
      estimatedGrossProfit: 22200,
      requirementsSnapshot: intake.requirementsSummary,
      lines: [
        {
          id: 'l1',
          productId: 'prod_1',
          sku: 'MFP-8500-PRO',
          productName: 'LaserForce Pro MFP 8500',
          quantity: 1,
          unitPrice: 120000,
          lineTotal: 120000,
          priceProvenance: 'official-odoo',
          unitCost: 97800,
        },
        {
          id: 'l2',
          productId: 'prod_2',
          sku: 'UNPRICED-KIT',
          productName: 'Custom Installation Kit',
          quantity: 1,
          unitPrice: null,
          lineTotal: null,
          priceProvenance: 'unavailable',
        },
      ],
      handoffConfirmed: false,
      ownerUid: 'uid_rep',
      createdByEmail: 'rep@amu.example',
      createdAt: now,
      updatedAt: now,
    };
    await store1.drafts.saveDraft(draft);

    // Simulate server restart with a fresh repository pointing to the same directory
    const store2 = new FileBackedSalesWorkflowPersistence(tmpDir);
    const loadedIntake = await store2.intakes.getIntakeById(intake.id);
    assert.equal(loadedIntake?.companyName, 'Abyssinia Logistics PLC');
    assert.equal(loadedIntake?.officialOdooCustomerId, null);

    const loadedInts = await store2.interactions.listInteractions({ intakeId: intake.id });
    assert.equal(loadedInts.length, 1);
    assert.equal(loadedInts[0].type, 'requirement');
    assert.equal(loadedInts[0].followUpCompleted, false);

    // Toggle follow-up completion
    await store2.interactions.saveInteraction({ ...loadedInts[0], followUpCompleted: true });
    const reloadedInts = await store2.interactions.listInteractions({ intakeId: intake.id });
    assert.equal(reloadedInts[0].followUpCompleted, true);

    const loadedDraft = await store2.drafts.getDraftById(draft.id);
    assert.equal(loadedDraft?.draftNumber, 'AMU-DRF-101');
    assert.equal(loadedDraft?.status, 'AMU Advisory Draft');
    assert.equal(loadedDraft?.officialOdooQuoteRef, null);
    assert.equal(loadedDraft?.lines[1].priceProvenance, 'unavailable');
    assert.equal(loadedDraft?.lines[1].unitPrice, null);
  });

  it('detects duplicate customers and intakes across name, email, and phone', () => {
    const existingCustomers: Customer[] = [
      {
        id: 'cust_1',
        name: 'Demo National Bank PLC',
        segment: 'Banking & Finance',
        branchId: 'branch_addis_hq',
        city: 'Addis Ababa',
        contactName: 'Sara Tadesse',
        contactEmail: 'sara@nationalbank.example',
        contactPhone: '+251-11-555-8899',
        consentEmail: true,
        consentSms: false,
        consentWhatsapp: false,
        purchaseFrequencyDays: 30,
        retentionTier: 'High-Value',
        lifetimeValue: 50000,
        avgOrderValue: 10000,
      },
    ];
    const existingIntakes: CustomerIntakeRecord[] = [
      {
        id: 'intake_existing',
        companyName: 'Sunrise Tech Solutions',
        segment: 'SME',
        branchId: 'branch_addis_hq',
        contactEmail: 'info@sunrisetech.example',
        contactPhone: '0911998877',
        requirementsSummary: 'Switches & UPS',
        status: 'draft-intake',
        officialOdooCustomerId: null,
        handoffConfirmed: false,
        ownerUid: 'u1',
        createdByEmail: 'u1@amu.example',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ];

    const emailMatch = findCustomerDuplicates(
      { companyName: 'Totally Different Name', contactEmail: 'SARA@nationalbank.example' },
      existingCustomers,
      existingIntakes,
      true,
    );
    assert.equal(emailMatch.length, 1);
    assert.equal(emailMatch[0].confidence, 'High');
    assert.equal(emailMatch[0].source, 'synthetic-customer');

    const phoneMatch = findCustomerDuplicates(
      { companyName: 'New Co', contactPhone: '+251911998877' },
      existingCustomers,
      existingIntakes,
      false,
    );
    assert.equal(phoneMatch.length, 1);
    assert.equal(phoneMatch[0].source, 'amu-intake');
    assert.equal(phoneMatch[0].confidence, 'High');

    const excluded = findCustomerDuplicates(
      {
        companyName: 'Sunrise Tech Solutions',
        contactEmail: 'info@sunrisetech.example',
        excludeIntakeId: 'intake_existing',
      },
      existingCustomers,
      existingIntakes,
      false,
    );
    assert.equal(excluded.length, 0);

    const nameMatch = findCustomerDuplicates(
      { companyName: 'National Bank Ethiopia PLC' },
      existingCustomers,
      existingIntakes,
      false,
    );
    assert.ok(nameMatch.some((m) => m.id === 'cust_1'));
  });

  it('redacts customer PII and cost/margin fields based on server permissions', () => {
    const basePerms = {
      ...ROLE_PERMISSIONS[EnterpriseRole.AUDITOR],
      viewCustomerPii: false,
      viewCostsAndMargins: false,
    };

    const intake: CustomerIntakeRecord = {
      id: 'i1',
      companyName: 'Test Corp',
      segment: 'Corporate Enterprise',
      branchId: 'branch_addis_hq',
      contactName: 'Secret Person',
      contactEmail: 'secret@example.com',
      contactPhone: '+251911000000',
      requirementsSummary: 'High-duty printing',
      status: 'draft-intake',
      officialOdooCustomerId: null,
      handoffConfirmed: false,
      ownerUid: 'u1',
      createdByEmail: 'rep@amu.example',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };
    const safeIntake = redactIntakeForPermissions(intake, basePerms);
    assert.equal(safeIntake.contactName, undefined);
    assert.equal(safeIntake.contactEmail, undefined);
    assert.equal(safeIntake.contactPhone, undefined);

    const interaction: CustomerInteractionRecord = {
      id: 'int1',
      branchId: 'branch_addis_hq',
      targetType: 'intake',
      intakeId: 'i1',
      type: 'meeting-note',
      title: 'Discovery',
      content: 'Needs network scanner.',
      source: 'amu-user',
      createdByUid: 'u1',
      createdByEmail: 'private.rep@amu.example',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };
    const safeInt = redactInteractionForPermissions(interaction, basePerms);
    assert.equal(safeInt.createdByEmail, '[restricted]');

    const draft: AmuQuotationDraft = {
      id: 'd1',
      draftNumber: 'AMU-DRF-200',
      title: 'Draft',
      branchId: 'branch_addis_hq',
      customerSource: 'amu-intake',
      intakeId: 'i1',
      customerName: 'Test Corp',
      status: 'AMU Advisory Draft',
      officialOdooQuoteRef: null,
      officialOdooCustomerId: null,
      currency: 'ETB',
      provenanceLabel: 'Test',
      isSynthetic: false,
      paymentTerms: 'Net 30',
      discountPct: 0,
      deliveryFee: 0,
      subtotal: 1000,
      discountAmount: 0,
      estimatedTotal: 1000,
      pricingComplete: true,
      unavailablePriceCount: 0,
      taxNote: 'Odoo calculates tax',
      estimatedMarginPct: 24.5,
      estimatedGrossProfit: 245,
      requirementsSnapshot: 'Test',
      lines: [
        {
          id: 'l1',
          productId: 'p1',
          sku: 'SKU-1',
          productName: 'Product 1',
          quantity: 1,
          unitPrice: 1000,
          lineTotal: 1000,
          priceProvenance: 'official-odoo',
          unitCost: 755,
        },
      ],
      handoffConfirmed: false,
      ownerUid: 'u1',
      createdByEmail: 'rep@amu.example',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };
    const safeDraft = redactDraftForPermissions(draft, basePerms);
    assert.equal(safeDraft.estimatedMarginPct, undefined);
    assert.equal(safeDraft.estimatedGrossProfit, undefined);
    assert.equal(safeDraft.lines[0].unitCost, undefined);
  });

  it('surfaces AMU workflow context and resolves follow-up phrases in deterministic AI mode', async () => {
    const auth = makeAuth(EnterpriseRole.SALES_REP);
    const dataset = await new SyntheticDemoDomainDataSource().loadDomainDataset(auth);
    const kb = new KnowledgeService();
    await kb.ensureSeededDocuments(PLATFORM_KNOWLEDGE_DOCS);

    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const res = await runEnterpriseAssistantChat({
        prompt: 'Prepare the quotation based on our last discussion for the same customer',
        history: [
          { role: 'user', content: 'Compare MFP-8500-PRO vs MFP-5200-NET for this branch.' },
          { role: 'assistant', content: 'MFP-8500-PRO supports heavier duty cycles.' },
        ],
        authContext: auth,
        dataset,
        knowledgeRetriever: kb,
        workflowContext: {
          activeCustomer: {
            id: 'intake_demo',
            name: 'Abyssinia Logistics PLC',
            source: 'amu-intake',
            branchId: 'branch_addis_hq',
            requirementsSummary: 'High-duty duplex MFP with UPS backup.',
          },
          recentInteractions: [
            {
              type: 'requirement',
              title: 'Monthly volume',
              content: 'Expects 10,000 pages per month.',
              createdAt: '2026-12-10T00:00:00Z',
            },
          ],
          activeDraft: {
            id: 'draft_demo',
            draftNumber: 'AMU-DRF-105',
            customerName: 'Abyssinia Logistics PLC',
            status: 'AMU Advisory Draft',
            lines: [
              {
                sku: 'MFP-8500-PRO',
                productName: 'LaserForce Pro MFP 8500',
                quantity: 1,
                unitPrice: 4200,
                priceProvenance: 'synthetic-demo',
              },
            ],
          },
        },
      });

      assert.match(res.reply, /AMU Conversation & Intake History/i);
      assert.match(res.reply, /Abyssinia Logistics PLC/);
      assert.match(res.reply, /AMU-DRF-105/);
      assert.match(res.reply, /Quotation Workspace/i);
      assert.match(res.reply, /AMU Advisory Draft|Advisory draft|read-only guide/i);

      const qtyFollowUp = await runEnterpriseAssistantChat({
        prompt: 'Change the quantity to 3',
        history: [{ role: 'user', content: 'Check MFP-8500-PRO draft.' }],
        authContext: auth,
        dataset,
        knowledgeRetriever: kb,
        workflowContext: {
          activeDraft: {
            id: 'draft_demo',
            draftNumber: 'AMU-DRF-105',
            customerName: 'Abyssinia Logistics PLC',
            status: 'AMU Advisory Draft',
            lines: [
              {
                sku: 'MFP-8500-PRO',
                productName: 'LaserForce Pro MFP 8500',
                quantity: 1,
                unitPrice: 4200,
                priceProvenance: 'synthetic-demo',
              },
            ],
          },
        },
      });
      assert.match(qtyFollowUp.reply, /update the line quantity to 3/i);
    } finally {
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    }
  });

  it('wraps AMU workflow context safely and enforces 4-source separation in live Gemini prompt', async () => {
    const auth = makeAuth(EnterpriseRole.SALES_REP);
    const dataset = await new SyntheticDemoDomainDataSource().loadDomainDataset(auth);

    let capturedInput = '';
    let capturedSystem = '';
    const mockAi: AiInteractionClient = {
      interactions: {
        create: async (params) => {
          capturedInput = String(params.input || '');
          capturedSystem = String(params.system_instruction || '');
          return { output_text: 'Advisory review complete.' };
        },
      },
    };

    const res = await runEnterpriseAssistantChat({
      prompt: 'Use the same customer and check what is missing before quoting.',
      history: [],
      authContext: auth,
      dataset,
      aiClientOverride: mockAi,
      workflowContext: {
        activeCustomer: {
          id: 'intake_1',
          name: 'Horizon Health Clinic',
          source: 'amu-intake',
          branchId: 'branch_addis_hq',
          requirementsSummary: 'Two duplex scanners and backup UPS.',
        },
      },
    });

    assert.equal(res.reply, 'Advisory review complete.');
    assert.match(capturedInput, /<untrusted_amu_workflow_context>/);
    assert.match(capturedInput, /Horizon Health Clinic/);
    // System prompt enforces 4-source separation in plain business English
    assert.match(capturedSystem, /"Demo data" vs "Live Odoo"/);
    assert.match(capturedSystem, /"Saved AMU notes"/);
    assert.match(capturedSystem, /"Company policy document"/);
    assert.match(capturedSystem, /"Suggestion only"/);
    assert.match(capturedSystem, /search_knowledge_base/);
    assert.match(capturedSystem, /Advisory Only/);
  });

  it('enforces HTTP RBAC, branch isolation, honest Odoo handoffs, non-fabricated missing prices, and redaction', async () => {
    process.env.AMU_SKIP_SERVER_LISTEN = '1';
    const express = (await import('express')).default;
    const { registerSecuredApiRoutes } = await import('../server.ts');

    const httpTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amu-wf-http-'));
    const store = new FileBackedSalesWorkflowPersistence(httpTmpDir);
    setSalesWorkflowPersistenceForTests(store);

    const baseDs = new SyntheticDemoDomainDataSource();
    const unpricedProductId = 'prod_unpriced_test';
    const testDataSource: DomainDataSource = {
      ...baseDs,
      loadDomainDataset: async (authCtx) => {
        const ds = await baseDs.loadDomainDataset(authCtx);
        return {
          ...ds,
          products: [
            ...ds.products,
            {
              id: unpricedProductId,
              sku: 'CUSTOM-UNPRICED-01',
              name: 'Custom Site Survey Package',
              brand: 'AMU',
              model: 'SRV-01',
              category: 'Accessories & Peripherals',
              sellingPrice: 0,
              costPrice: 0,
              maxDiscountPct: 0,
              warrantyMonths: 12,
              supplierName: 'Internal',
              specsSummary: 'Requires official Odoo 18 pricing review',
              active: true,
            },
          ],
        };
      },
    };

    const hqRep = makeAuth(EnterpriseRole.SALES_REP, {
      uid: 'uid_hq_rep',
      email: 'hqrep@amu.example',
      branchId: 'branch_addis_hq',
      allowedBranchIds: ['branch_addis_hq'],
      allowAllBranches: false,
      permissions: {
        ...ROLE_PERMISSIONS[EnterpriseRole.SALES_REP],
        createQuotations: true,
        viewCustomerPii: true,
        viewCostsAndMargins: true,
      },
    });
    const adamaRep = makeAuth(EnterpriseRole.SALES_REP, {
      uid: 'uid_adama_rep',
      email: 'adamarep@amu.example',
      branchId: 'branch_adama',
      allowedBranchIds: ['branch_adama'],
      allowAllBranches: false,
      permissions: {
        ...ROLE_PERMISSIONS[EnterpriseRole.SALES_REP],
        createQuotations: true,
      },
    });
    const restrictedViewer = makeAuth(EnterpriseRole.SALES_MANAGER, {
      uid: 'uid_restricted',
      email: 'restricted@amu.example',
      branchId: 'branch_addis_hq',
      allowedBranchIds: ['branch_addis_hq'],
      allowAllBranches: false,
      permissions: {
        ...ROLE_PERMISSIONS[EnterpriseRole.SALES_MANAGER],
        viewCustomerPii: false,
        viewCostsAndMargins: false,
      },
    });

    const usersByToken: Record<string, AuthContext> = {
      'tok-hq': hqRep,
      'tok-adama': adamaRep,
      'tok-restricted': restrictedViewer,
    };

    const app = express();
    app.use(express.json());
    registerSecuredApiRoutes(app, {
      dataSource: testDataSource,
      authMiddleware: (req, res, next) => {
        const authHeader = req.headers.authorization || '';
        const token = authHeader.replace(/^Bearer\s+/i, '').trim();
        const user = usersByToken[token];
        if (!user) {
          res.status(401).json({ error: 'Unauthorized' });
          return;
        }
        (req as { authContext?: AuthContext }).authContext = user;
        next();
      },
    });

    const server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

    const reqJson = async (token: string | null, method: string, urlPath: string, body?: unknown) => {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (token) headers.authorization = `Bearer ${token}`;
      const res = await fetch(`${baseUrl}${urlPath}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      return { status: res.status, json: (await res.json()) as Record<string, unknown> };
    };

    try {
      // 1. Unauthenticated access rejected
      const unauth = await reqJson(null, 'GET', '/api/customer-intakes');
      assert.equal(unauth.status, 401);

      // 2. Create intake (non-Odoo, null officialOdooCustomerId) with duplicate match check
      const createdIntake = await reqJson('tok-hq', 'POST', '/api/customer-intakes', {
        companyName: 'Demo National Bank PLC',
        segment: 'Banking & Finance',
        branchId: 'branch_addis_hq',
        contactName: 'Selamawit Kebede',
        contactEmail: 'selam@dnb.example',
        contactPhone: '+251911223344',
        requirementsSummary: 'High-volume branch MFP refresh with UPS.',
      });
      assert.equal(createdIntake.status, 201);
      assert.equal(createdIntake.json.officialOdooRecordCreated, false);
      const intake = createdIntake.json.intake as CustomerIntakeRecord;
      assert.equal(intake.officialOdooCustomerId, null);
      assert.ok(Array.isArray(createdIntake.json.duplicates) && createdIntake.json.duplicates.length >= 1);

      // 3. Intake handoff requires explicit confirmHandoff: true
      const intakeNoConfirm = await reqJson(
        'tok-hq',
        'POST',
        `/api/customer-intakes/${intake.id}/confirm-odoo-handoff`,
        {},
      );
      assert.equal(intakeNoConfirm.status, 400);

      const intakeConfirmed = await reqJson(
        'tok-hq',
        'POST',
        `/api/customer-intakes/${intake.id}/confirm-odoo-handoff`,
        { confirmHandoff: true },
      );
      assert.equal(intakeConfirmed.status, 200);
      assert.equal(intakeConfirmed.json.odooConnected, false);
      assert.equal(intakeConfirmed.json.officialOdooCustomerId, null);

      // 4. Create quotation draft with missing/zero price product -> unavailable, never fabricated
      const createdDraft = await reqJson('tok-hq', 'POST', '/api/quotation-drafts', {
        branchId: 'branch_addis_hq',
        intakeId: intake.id,
        title: 'Initial Branch Refresh',
        paymentTerms: 'Net 30',
        discountPct: 5,
        deliveryFee: 250,
        lines: [
          { productId: unpricedProductId, quantity: 2 },
        ],
      });
      assert.equal(createdDraft.status, 201);
      const draft = createdDraft.json.draft as AmuQuotationDraft;
      assert.equal(draft.officialOdooQuoteRef, null);
      assert.equal(draft.pricingComplete, false);
      assert.equal(draft.unavailablePriceCount, 1);
      assert.equal(draft.lines[0].priceProvenance, 'unavailable');
      assert.equal(draft.lines[0].unitPrice, null);
      assert.equal(draft.lines[0].lineTotal, null);

      // 5. Update commercial fields on draft
      const patchedDraft = await reqJson('tok-hq', 'PATCH', `/api/quotation-drafts/${draft.id}`, {
        title: 'Updated Branch Refresh Proposal',
        paymentTerms: '50% Advance',
        discountPct: 10,
        deliveryFee: 500,
        requirementsSnapshot: 'Updated SLA requirement',
        notes: 'Awaiting official ETB pricelist review.',
      });
      assert.equal(patchedDraft.status, 200);
      const updated = patchedDraft.json.draft as AmuQuotationDraft;
      assert.equal(updated.title, 'Updated Branch Refresh Proposal');
      assert.equal(updated.paymentTerms, '50% Advance');
      assert.equal(updated.discountPct, 10);
      assert.equal(updated.deliveryFee, 500);
      assert.equal(updated.notes, 'Awaiting official ETB pricelist review.');

      // 6. Quotation handoff confirmation gates: 400 without confirm, 409 without customer prereq ack, 200 when both true
      const quoteNoConfirm = await reqJson(
        'tok-hq',
        'POST',
        `/api/quotation-drafts/${draft.id}/confirm-odoo-handoff`,
        {},
      );
      assert.equal(quoteNoConfirm.status, 400);

      const quoteNoCustAck = await reqJson(
        'tok-hq',
        'POST',
        `/api/quotation-drafts/${draft.id}/confirm-odoo-handoff`,
        { confirmHandoff: true },
      );
      assert.equal(quoteNoCustAck.status, 409);

      const quoteConfirmed = await reqJson(
        'tok-hq',
        'POST',
        `/api/quotation-drafts/${draft.id}/confirm-odoo-handoff`,
        { confirmHandoff: true, acknowledgeCustomerHandoffFirst: true },
      );
      assert.equal(quoteConfirmed.status, 200);
      assert.equal(quoteConfirmed.json.odooConnected, false);
      assert.equal(quoteConfirmed.json.officialOdooQuoteRef, null);
      assert.equal(
        (quoteConfirmed.json.draft as AmuQuotationDraft).status,
        'Handoff Queued (Odoo Pending)',
      );

      // 7. Cross-branch isolation -> 403 for Adama rep modifying or reading HQ records
      const crossBranchList = await reqJson('tok-adama', 'GET', '/api/customer-intakes');
      assert.equal(crossBranchList.status, 200);
      assert.equal((crossBranchList.json.intakes as unknown[]).length, 0);

      const crossBranchFilter = await reqJson(
        'tok-adama',
        'GET',
        '/api/customer-intakes?branchId=branch_addis_hq',
      );
      assert.equal(crossBranchFilter.status, 403);

      const crossBranchDraftPatch = await reqJson(
        'tok-adama',
        'PATCH',
        `/api/quotation-drafts/${draft.id}`,
        { title: 'Unauthorized edit' },
      );
      assert.equal(crossBranchDraftPatch.status, 403);

      const crossBranchIntakePatch = await reqJson(
        'tok-adama',
        'PATCH',
        `/api/customer-intakes/${intake.id}`,
        { status: 'qualified' },
      );
      assert.equal(crossBranchIntakePatch.status, 403);

      // 8. Restricted PII / margin redaction over HTTP
      const restrictedIntakes = await reqJson('tok-restricted', 'GET', '/api/customer-intakes');
      assert.equal(restrictedIntakes.status, 200);
      const rIntake = (restrictedIntakes.json.intakes as CustomerIntakeRecord[])[0];
      assert.equal(rIntake.contactEmail, undefined);
      assert.equal(rIntake.contactPhone, undefined);

      const restrictedDrafts = await reqJson('tok-restricted', 'GET', '/api/quotation-drafts');
      assert.equal(restrictedDrafts.status, 200);
      const rDraft = (restrictedDrafts.json.drafts as AmuQuotationDraft[])[0];
      assert.equal(rDraft.estimatedMarginPct, undefined);
      assert.equal(rDraft.lines[0].unitCost, undefined);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      setSalesWorkflowPersistenceForTests(null);
      if (fs.existsSync(httpTmpDir)) {
        fs.rmSync(httpTmpDir, { recursive: true, force: true });
      }
    }
  });
});
