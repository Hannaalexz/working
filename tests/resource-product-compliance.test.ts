import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  evaluateMultiProductCompliance,
  findSupportingKnowledgeDocs,
} from '../src/engines/productIntelligence.ts';
import { computeWorkspaceNotifications } from '../src/engines/notifications.ts';
import {
  deriveResourceGroup,
  extractRequirementsFromPages,
  extractStructuredSpecsFromPages,
} from '../src/rag/documentIntelligence.ts';
import {
  InMemoryKnowledgeRepository,
  KnowledgeService,
  isDocumentAuthorized,
} from '../src/rag/knowledgeService.ts';
import { InMemoryVectorIndex } from '../src/rag/vectorIndex.ts';
import { fetchTenderOpportunities } from '../src/server/tenderConnector.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type AuthContext,
  type Customer,
  type FilteredProduct,
  type InventoryItem,
  type KnowledgeDoc,
  type Quotation,
  type Asset,
} from '../src/types/enterprise.ts';

function makeAuth(overrides: Partial<AuthContext> = {}): AuthContext {
  const role = overrides.role ?? EnterpriseRole.SALES_MANAGER;
  return {
    uid: 'user_test_1',
    email: 'tester@amu.local',
    emailVerified: true,
    displayName: 'Test Manager',
    role,
    branchId: 'branch_addis_hq',
    allowedBranchIds: ['branch_addis_hq'],
    allowAllBranches: false,
    active: true,
    permissions: ROLE_PERMISSIONS[role],
    allowedAgents: ['sales', 'product', 'customer', 'inventory', 'assets', 'executive'],
    ...overrides,
  };
}

const SAMPLE_PRODUCTS: FilteredProduct[] = [
  {
    id: 'prod_laptop_14',
    sku: 'LPT-PRO-14',
    name: 'ProBook 14 Business Laptop',
    brand: 'HP',
    model: 'ProBook 14 G10',
    category: 'Computers & Laptops',
    productType: 'Hardware',
    lifecycleStatus: 'Active',
    sellingPrice: 1200,
    maxDiscountPct: 10,
    warrantyMonths: 36,
    supplierName: 'HP Dist',
    specsSummary: '16GB RAM, 512GB NVMe SSD, Thunderbolt 4 / USB-C, Windows 11 Pro',
    compatibleSkus: ['DCK-USBC-DUAL', 'MON-27-4K'],
    specifications: {
      interfaces: ['USB-C', 'Thunderbolt 4', 'HDMI'],
      connectivity: ['Wi-Fi 6E', 'RJ45'],
      compatibleWithSkus: ['DCK-USBC-DUAL', 'MON-27-4K'],
    },
    active: true,
  },
  {
    id: 'prod_mon_27',
    sku: 'MON-27-4K',
    name: 'UltraSharp 27" 4K Display',
    brand: 'Dell',
    model: 'U2723QE',
    category: 'Monitors & Displays',
    productType: 'Hardware',
    lifecycleStatus: 'Active',
    sellingPrice: 540,
    maxDiscountPct: 10,
    warrantyMonths: 36,
    supplierName: 'Dell Dist',
    specsSummary: '27-inch 4K IPS display, HDMI, DisplayPort, USB-C',
    compatibleSkus: ['DCK-USBC-DUAL'],
    specifications: {
      interfaces: ['HDMI', 'DisplayPort', 'USB-C'],
    },
    active: true,
  },
  {
    id: 'prod_dock_dual',
    sku: 'DCK-USBC-DUAL',
    name: 'USB-C Dual Display Dock',
    brand: 'HP',
    model: 'USB-C G5 Dock',
    category: 'Accessories & Peripherals',
    productType: 'Accessory',
    lifecycleStatus: 'Active',
    sellingPrice: 220,
    maxDiscountPct: 12,
    warrantyMonths: 24,
    supplierName: 'HP Dist',
    specsSummary: 'Dual monitor support via HDMI + DisplayPort, 100W USB-C power delivery',
    compatibleSkus: ['LPT-PRO-14', 'MON-27-4K'],
    specifications: {
      interfaces: ['USB-C', 'HDMI', 'DisplayPort'],
      powerOutputWatts: 100,
    },
    active: true,
  },
  {
    id: 'prod_bare_no_specs',
    sku: 'GEN-SW-01',
    name: 'Generic Network Adapter',
    brand: 'Generic',
    model: 'GN-01',
    category: 'Infrastructure Components',
    productType: 'Hardware',
    lifecycleStatus: 'Active',
    sellingPrice: 45,
    maxDiscountPct: 5,
    warrantyMonths: 0,
    supplierName: 'Generic OEM',
    specsSummary: 'Basic adapter with minimal catalog info',
    active: true,
  },
];

describe('Resources & Product Intelligence — Multi-Product Linking, Extraction & Honest RAG', () => {
  it('derives resource groups accurately across product docs, commercial resources, and customer RFPs', () => {
    assert.equal(deriveResourceGroup('Product Datasheet'), 'product-docs');
    assert.equal(deriveResourceGroup('Product Catalogue'), 'product-docs');
    assert.equal(deriveResourceGroup('Technical Certificate'), 'product-docs');
    assert.equal(deriveResourceGroup('Pricing Policy'), 'commercial-resources');
    assert.equal(deriveResourceGroup('Sales Playbook'), 'commercial-resources');
    assert.equal(deriveResourceGroup('Service SOP'), 'commercial-resources');
    assert.equal(deriveResourceGroup('Customer RFP'), 'customer-requirements');
    assert.equal(deriveResourceGroup('Customer RFQ'), 'customer-requirements');
    assert.equal(deriveResourceGroup('Clarification Document'), 'customer-requirements');
  });

  it('prioritizes explicit linkedProductIds and linkedSkus in findSupportingKnowledgeDocs()', () => {
    const docs: KnowledgeDoc[] = [
      {
        id: 'doc_linked_by_id',
        title: 'Official Dual-Display Dock Datasheet',
        category: 'Product Datasheet',
        resourceGroup: 'product-docs',
        contentText: 'Supports two 4K monitors via HDMI and DisplayPort. Windows 11 Pro certified.',
        uploadedByUid: 'admin',
        linkedProductIds: ['prod_dock_dual', 'prod_laptop_14'],
        linkedSkus: ['DCK-USBC-DUAL', 'LPT-PRO-14'],
        status: 'indexed',
      },
      {
        id: 'doc_unrelated',
        title: 'Unrelated Toner Guide',
        category: 'Product Manual',
        resourceGroup: 'product-docs',
        contentText: 'Replacement instructions for laser toner cartridges.',
        uploadedByUid: 'admin',
        linkedProductIds: ['prod_other'],
        linkedSkus: ['TNR-999'],
        status: 'indexed',
      },
    ];

    const matchedLaptop = findSupportingKnowledgeDocs([SAMPLE_PRODUCTS[0]], docs);
    assert.equal(matchedLaptop.length, 1);
    assert.equal(matchedLaptop[0].doc.id, 'doc_linked_by_id');
    assert.match(matchedLaptop[0].matchReason, /prod_laptop_14/);

    const matchedDock = findSupportingKnowledgeDocs([SAMPLE_PRODUCTS[2]], docs);
    assert.equal(matchedDock.length, 1);
    assert.equal(matchedDock[0].doc.id, 'doc_linked_by_id');
  });

  it('extracts page-cited specs and marks extracted customer requirements pending-review', () => {
    const specs = extractStructuredSpecsFromPages(
      [
        {
          pageNumber: 2,
          text: 'Processor: Intel Core i7-1355U\nMemory: 16GB DDR4\nPorts: 2x USB-C Thunderbolt 4, HDMI 2.1\nWarranty: 36 months on-site',
        },
      ],
      'doc_spec_1',
      'ProBook 14 Datasheet',
    );
    assert.ok(specs.length >= 3);
    assert.ok(specs.every((s) => s.pageNumber === 2 && s.sourceDocumentId === 'doc_spec_1'));

    const reqs = extractRequirementsFromPages(
      [
        {
          pageNumber: 4,
          text: '1. Each workstation must include dual 27-inch monitors and a USB-C docking station.\n2. Minimum 24-month warranty is required for all hardware items.\n3. Optional carrying sleeve if available.',
        },
      ],
      'doc_rfp_1',
      'Lab Tender RFP',
    );
    assert.equal(reqs.length, 3);
    assert.ok(reqs.every((r) => r.reviewStatus === 'pending-review'));
    assert.equal(reqs[0].sourcePage, 4);
    assert.equal(reqs[0].mandatory, true);
    assert.equal(reqs[2].mandatory, false);
  });

  it('reports honest lexical-fallback diagnostics when 0 vectors exist', async () => {
    const repo = new InMemoryKnowledgeRepository();
    const index = new InMemoryVectorIndex();
    const service = new KnowledgeService({
      repository: repo,
      vectorIndex: index,
      embeddingProvider: undefined,
    });

    const diagnostics = await service.getIndexDiagnostics();
    assert.equal(diagnostics.indexingEnabled, true);
    assert.equal(diagnostics.embeddingConfigured, false);
    assert.equal(diagnostics.vectorsGenerated, false);
    assert.equal(diagnostics.vectorCount, 0);
    assert.equal(diagnostics.activeRetrievalMode, 'lexical-fallback');
    assert.match(diagnostics.modeExplanation, /lexical/i);

    const ingested = await service.ingestDocument({
      title: 'Bank RFP 2026',
      category: 'Customer RFP',
      sourceFilename: 'bank-rfp-2026.txt',
      mimeType: 'text/plain',
      textContent: 'REQ-01: Must provide 36-month on-site warranty coverage.\nREQ-02: Dual monitor USB-C docking required.',
      uploadedByUid: 'user_1',
      linkedCustomerId: 'cust_bank',
      linkedOpportunityRef: 'ALTA-2026-041',
    });
    const doc = ingested.document;
    assert.equal(doc.resourceGroup, 'customer-requirements');
    assert.equal(doc.linkedCustomerId, 'cust_bank');
    assert.ok((doc.extractedRequirements ?? []).length >= 1);
    assert.equal(doc.extractedRequirements?.[0].reviewStatus, 'pending-review');

    // Approve first requirement, then reprocess and verify reviewed item is preserved
    const approved = doc.extractedRequirements!.map((r, i) =>
      i === 0 ? { ...r, reviewStatus: 'approved' as const, reviewedByName: 'Reviewer A' } : r,
    );
    await service.updateDocumentMetadata(doc.id, { extractedRequirements: approved });
    const reprocessed = await service.reprocessDocument(doc.id);
    assert.equal(reprocessed.document.extractedRequirements?.[0].reviewStatus, 'approved');
  });

  it('enforces role and branch visibility on knowledge documents', () => {
    const pricingDoc: KnowledgeDoc = {
      id: 'doc_pricing',
      title: 'Enterprise Discount Matrix',
      category: 'Pricing Policy',
      resourceGroup: 'commercial-resources',
      contentText: 'Confidential margin floor rules.',
      uploadedByUid: 'admin',
      allowedRoles: [EnterpriseRole.SYSTEM_ADMIN, EnterpriseRole.SALES_MANAGER],
      allowedBranchIds: ['branch_addis_hq'],
    };

    assert.equal(isDocumentAuthorized(pricingDoc, makeAuth({ role: EnterpriseRole.SALES_MANAGER })), true);
    assert.equal(isDocumentAuthorized(pricingDoc, makeAuth({ role: EnterpriseRole.SALES_REP })), false);
    assert.equal(
      isDocumentAuthorized(
        pricingDoc,
        makeAuth({ role: EnterpriseRole.SALES_MANAGER, branchId: 'branch_adama', allowedBranchIds: ['branch_adama'] }),
      ),
      false,
    );
  });
});

describe('Multi-Product Compliance Engine — Levels A, B, and C', () => {
  it('evaluates workstation bundle (laptop + dual monitors + dock + warranty) with evidence and pending-review default', () => {
    const docs: KnowledgeDoc[] = [
      {
        id: 'doc_dock',
        title: 'HP USB-C G5 Dock Datasheet',
        category: 'Product Datasheet',
        resourceGroup: 'product-docs',
        contentText: 'Dual monitor support up to 4K. Windows 11 Pro driver package certified. Warranty: 24 months.',
        uploadedByUid: 'admin',
        linkedProductIds: ['prod_dock_dual', 'prod_laptop_14'],
        linkedSkus: ['DCK-USBC-DUAL', 'LPT-PRO-14'],
        pageCount: 2,
        status: 'indexed',
        extractedSpecs: [
          {
            key: 'Operating System',
            value: 'Windows 11 Pro driver package certified',
            pageNumber: 2,
            sourceDocumentId: 'doc_dock',
            sourceDocumentTitle: 'HP USB-C G5 Dock Datasheet',
          },
        ],
      },
    ];

    const result = evaluateMultiProductCompliance({
      solutionId: 'sol_lab_01',
      solutionTitle: 'University Lab Dual-Display Workstation',
      branchId: 'branch_addis_hq',
      items: [
        { productId: 'prod_laptop_14', quantity: 1 },
        { productId: 'prod_mon_27', quantity: 2 },
        { productId: 'prod_dock_dual', quantity: 1 },
      ],
      catalog: SAMPLE_PRODUCTS,
      knowledgeDocs: docs,
      requirements: [
        {
          id: 'req_dual',
          requirementCode: 'REQ-01',
          title: 'Dual-display docking capability',
          specification: 'Must support dual monitors connected via USB-C dock.',
          category: 'display',
          mandatory: true,
          sourceDocumentId: 'doc_rfp_lab',
          sourceDocumentTitle: 'Lab RFP',
          sourcePage: 3,
        },
        {
          id: 'req_warranty',
          requirementCode: 'REQ-02',
          title: 'Warranty coverage',
          specification: 'Minimum 24-month warranty coverage across bundle items.',
          category: 'warranty',
          mandatory: true,
        },
      ],
    });

    assert.equal(result.reviewStatus, 'pending-review');
    assert.ok(result.matrixRows.length >= 2);
    const dualRow = result.matrixRows.find((r) => r.requirementCode === 'REQ-01');
    const warrantyRow = result.matrixRows.find((r) => r.requirementCode === 'REQ-02');
    assert.equal(dualRow?.overallStatus, 'Compliant');
    assert.equal(warrantyRow?.overallStatus, 'Compliant');
    assert.equal(dualRow?.sourceDocumentTitle, 'Lab RFP');
    assert.equal(dualRow?.sourcePage, 3);
  });

  it('never marks missing technical evidence or unverified warranty as Compliant', () => {
    const result = evaluateMultiProductCompliance({
      solutionId: 'sol_unverified',
      solutionTitle: 'Unverified Bundle',
      branchId: 'branch_addis_hq',
      items: [{ productId: 'prod_bare_no_specs', quantity: 1 }],
      catalog: SAMPLE_PRODUCTS,
      knowledgeDocs: [],
      requirements: [
        {
          id: 'req_os',
          requirementCode: 'REQ-OS',
          title: 'Linux Kernel 6.8 Driver Support',
          specification: 'Must ship with signed Linux Kernel 6.8 driver certification.',
          category: 'software',
          mandatory: true,
        },
        {
          id: 'req_war',
          requirementCode: 'REQ-WAR',
          title: '3-Year Warranty',
          specification: 'Minimum 3-year hardware warranty required.',
          category: 'warranty',
          mandatory: true,
        },
      ],
    });

    assert.equal(result.reviewStatus, 'pending-review');
    const osRow = result.matrixRows.find((r) => r.requirementCode === 'REQ-OS');
    const warRow = result.matrixRows.find((r) => r.requirementCode === 'REQ-WAR');
    assert.notEqual(osRow?.overallStatus, 'Compliant');
    assert.notEqual(warRow?.overallStatus, 'Compliant');
    assert.equal(result.overallStatus, 'Requires clarification');
  });
});

describe('Proactive Notifications & ALTA Tender Boundary Safety', () => {
  it('computes role- and branch-scoped proactive alerts across stock, customers, warranties, quotes, RFPs, and tenders', () => {
    const inventory: InventoryItem[] = [
      {
        id: 'inv_low',
        productId: 'prod_laptop_14',
        sku: 'LPT-PRO-14',
        branchId: 'branch_addis_hq',
        availableQty: 3,
        committedQty: 1,
        onOrderQty: 0,
        safetyStock: 3,
        reorderPoint: 6,
        avgDailyDemand: 1,
        updatedBy: 'sys',
      },
    ];
    const customers: Customer[] = [
      {
        id: 'cust_quiet',
        name: 'Quiet Corp',
        segment: 'SME',
        city: 'Addis Ababa',
        branchId: 'branch_addis_hq',
        contactName: 'Jane',
        contactEmail: 'jane@example.com',
        consentEmail: true,
        consentSms: false,
        consentWhatsapp: false,
        lifetimeValue: 10000,
        purchaseFrequencyDays: 30,
        lastPurchaseDate: '2026-06-01',
        retentionTier: 'At-Risk',
      },
    ];
    const assets: Asset[] = [
      {
        id: 'ast_1',
        assetTag: 'AT-1',
        serialNumber: 'SN-123',
        productId: 'prod_laptop_14',
        sku: 'LPT-PRO-14',
        brand: 'HP',
        model: 'ProBook 14',
        customerId: 'cust_quiet',
        customerName: 'Quiet Corp',
        branchId: 'branch_addis_hq',
        installationLocation: 'HQ',
        installationDate: '2024-01-01',
        warrantyStart: '2024-01-01',
        warrantyExpiry: '2027-01-05',
        status: 'Active',
        createdByUid: 'admin',
      },
    ];
    const quotations: Quotation[] = [
      {
        id: 'qt_1',
        quoteNumber: 'QT-100',
        version: 1,
        customerId: 'cust_quiet',
        customerName: 'Quiet Corp',
        branchId: 'branch_addis_hq',
        status: 'Pending Approval',
        items: [],
        subtotal: 5000,
        discountPct: 0,
        taxAmount: 0,
        totalAmount: 5000,
        createdByUid: 'rep',
      },
    ];

    const adminAlerts = computeWorkspaceNotifications({
      authContext: makeAuth({ role: EnterpriseRole.SYSTEM_ADMIN }),
      products: SAMPLE_PRODUCTS as never[],
      inventory,
      customers,
      assets,
      quotations,
      branches: [{ id: 'branch_addis_hq', name: 'Addis HQ' }],
      knowledgeDocs: [
        {
          id: 'doc_rfp',
          title: 'Pending RFP',
          category: 'Customer RFP',
          contentText: '',
          uploadedByUid: 'rep',
          extractedRequirements: [
            {
              id: 'r1',
              requirementCode: 'REQ-01',
              title: 'Dual display',
              specification: 'Dual monitors required',
              category: 'display',
              mandatory: true,
              reviewStatus: 'pending-review',
            },
          ],
        },
      ],
      tenders: [
        {
          id: 't1',
          source: 'demo-fixture',
          isExternalLive: false,
          tenderRef: 'ALTA-001',
          title: 'Urgent Print Tender',
          procuringOrganization: 'Demo Bank',
          deadline: '2026-12-26',
          category: 'Printing',
          branchId: 'branch_addis_hq',
          requiredItemsSummary: 'MFPs',
          requiredDocuments: [],
          suppliedEligibilityFacts: [],
          eligibilityStatusSupplied: 'Unknown',
          advisoryReadinessSummary: 'Advisory',
          advisoryComplianceReadiness: 'Requires clarification',
          internalStatus: 'Reviewing',
        },
      ],
      referenceDate: '2026-12-21T00:00:00.000Z',
    });

    const categories = new Set(adminAlerts.map((a) => a.category));
    assert.ok(categories.has('stock'));
    assert.ok(categories.has('customer'));
    assert.ok(categories.has('warranty'));
    assert.ok(categories.has('quotation'));
    assert.ok(categories.has('requirement'));
    assert.ok(categories.has('tender'));

    // Sales Rep without asset permission should not get warranty alerts
    const repAlerts = computeWorkspaceNotifications({
      authContext: makeAuth({
        role: EnterpriseRole.SALES_REP,
        allowedAgents: ['sales', 'product', 'customer'],
      }),
      products: SAMPLE_PRODUCTS as never[],
      inventory,
      customers,
      assets,
      quotations,
      branches: [{ id: 'branch_addis_hq', name: 'Addis HQ' }],
      knowledgeDocs: [],
      referenceDate: '2026-12-21T00:00:00.000Z',
    });
    assert.equal(repAlerts.some((a) => a.category === 'warranty'), false);
    assert.equal(repAlerts.some((a) => a.category === 'stock'), false);
  });

  it('blocks SSRF/private URLs in tenderConnector and returns clearly labeled demo fixtures when unconfigured', async () => {
    const prevUrl = process.env.AMU_TENDER_API_URL;
    const prevKey = process.env.AMU_TENDER_API_KEY;
    try {
      delete process.env.AMU_TENDER_API_URL;
      delete process.env.AMU_TENDER_API_KEY;
      const demo = await fetchTenderOpportunities({ allowDemoFixtures: true });
      assert.equal(demo.mode, 'demo-fixture');
      assert.equal(demo.configured, false);
      assert.ok(demo.tenders.length > 0);
      assert.ok(demo.tenders.every((t) => t.isExternalLive === false && t.source === 'demo-fixture'));
      assert.ok(demo.missingIntegrationFields.length >= 2);

      process.env.AMU_TENDER_API_URL = 'http://127.0.0.1:8080/internal-admin';
      const blocked = await fetchTenderOpportunities({ allowDemoFixtures: true });
      assert.equal(blocked.mode, 'unconfigured');
      assert.equal(blocked.tenders.length, 0);
      assert.match(blocked.notice, /blocked/i);
    } finally {
      if (prevUrl === undefined) delete process.env.AMU_TENDER_API_URL;
      else process.env.AMU_TENDER_API_URL = prevUrl;
      if (prevKey === undefined) delete process.env.AMU_TENDER_API_KEY;
      else process.env.AMU_TENDER_API_KEY = prevKey;
    }
  });
});
