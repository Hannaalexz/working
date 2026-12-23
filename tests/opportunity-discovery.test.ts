import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { computeWorkspaceNotifications } from '../src/engines/notifications.ts';
import { analyzeOpportunityIntelligence } from '../src/server/aiGateway.ts';
import {
  PUBLIC_OPPORTUNITY_SOURCES,
  discoverOpportunitiesFromPublicUrl,
  discoverPublicOpportunities,
  isSafePublicUrl,
  sanitizeExternalLink,
} from '../src/server/opportunityDiscovery.ts';
import { FileBackedSalesWorkflowPersistence } from '../src/server/salesWorkflowRepository.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type AuthContext,
  type DiscoveredOpportunityRecord,
  type FilteredProduct,
  type SavedOpportunityRecord,
} from '../src/types/enterprise.ts';

function makeAuth(overrides: Partial<AuthContext> = {}): AuthContext {
  const role = overrides.role ?? EnterpriseRole.SALES_MANAGER;
  return {
    uid: 'user_opp_1',
    email: 'sales@amu.local',
    emailVerified: true,
    displayName: 'Sales Tester',
    role,
    branchId: 'branch_addis_hq',
    allowedBranchIds: ['branch_addis_hq'],
    allowAllBranches: false,
    active: true,
    permissions: ROLE_PERMISSIONS[role],
    allowedAgents: ['sales', 'product', 'customer'],
    ...overrides,
  };
}

const SAMPLE_CATALOG: FilteredProduct[] = [
  {
    id: 'p_mfp_8500',
    sku: 'MFP-8500-PRO',
    name: 'LaserForce Pro MFP 8500',
    brand: 'Canon',
    model: '8500',
    category: 'Multifunction Printer',
    sellingPrice: 3200,
    maxDiscountPct: 10,
    warrantyMonths: 24,
    supplierName: 'Canon Dist',
    specsSummary: '50 ppm duplex networked multifunction printer',
    specifications: { connectivity: ['Ethernet'] },
    active: true,
  },
  {
    id: 'p_toner_8500',
    sku: 'TNR-8500-BLK',
    name: 'LaserForce 8500 High-Yield Black Toner',
    brand: 'Canon',
    model: '8500',
    category: 'Toner Cartridge',
    sellingPrice: 165,
    maxDiscountPct: 10,
    warrantyMonths: 12,
    supplierName: 'Canon Dist',
    specsSummary: 'High-yield black toner cartridge for MFP 8500',
    active: true,
  },
  {
    id: 'p_scanner_900',
    sku: 'SCN-900-ADF',
    name: 'DocuScan 900 High-Speed ADF',
    brand: 'Fujitsu',
    model: '900',
    category: 'Scanner',
    sellingPrice: 980,
    maxDiscountPct: 10,
    warrantyMonths: 24,
    supplierName: 'Fujitsu Dist',
    specsSummary: 'High-speed automatic document feeder scanner',
    specifications: { interfaces: ['USB-C'] },
    active: true,
  },
];

describe('External Tender & Opportunity Discovery — Safety & Honest Provenance', () => {
  it('exposes registered public procurement sources without requiring ALTA tender API env vars', () => {
    assert.ok(PUBLIC_OPPORTUNITY_SOURCES.length >= 4);
    assert.ok(PUBLIC_OPPORTUNITY_SOURCES.some((s) => s.id === 'world-bank-proc' && s.accessMethod === 'public-json-api'));
    assert.ok(PUBLIC_OPPORTUNITY_SOURCES.some((s) => s.id === 'demo-fixtures' && s.accessMethod === 'demo-fixture'));
  });

  it('validates public URLs and blocks loopback, private, metadata, credentialed, and non-HTTP schemes', () => {
    assert.equal(isSafePublicUrl('https://search.worldbank.org/api/v2/procnotices?format=json'), true);
    assert.equal(isSafePublicUrl('http://localhost:8069/xmlrpc'), false);
    assert.equal(isSafePublicUrl('http://127.0.0.1:8080/internal'), false);
    assert.equal(isSafePublicUrl('http://169.254.169.254/latest/meta-data/'), false);
    assert.equal(isSafePublicUrl('http://10.0.0.5/api'), false);
    assert.equal(isSafePublicUrl('http://192.168.1.10/admin'), false);
    assert.equal(isSafePublicUrl('http://172.16.0.1/admin'), false);
    assert.equal(isSafePublicUrl('https://user:pass@example.com/feed'), false);
    assert.equal(isSafePublicUrl('javascript:alert(1)'), false);
    assert.equal(isSafePublicUrl('data:text/html,<h1>hi</h1>'), false);

    assert.equal(sanitizeExternalLink('javascript:alert(1)'), undefined);
    assert.equal(sanitizeExternalLink('https://example.org/tender/1'), 'https://example.org/tender/1');
  });

  it('blocks unsafe URLs safely in discoverOpportunitiesFromPublicUrl()', async () => {
    const blocked = await discoverOpportunitiesFromPublicUrl('http://127.0.0.1:3000/api/workspace');
    assert.equal(blocked.blockedByPolicy, true);
    assert.equal(blocked.opportunities.length, 0);
  });

  it('clearly distinguishes demo fixtures and supports keyword/country/type filtering', async () => {
    const res = await discoverPublicOpportunities({
      sourceId: 'demo-fixtures',
      q: 'multifunction',
      country: 'Ethiopia',
      opportunityType: 'RFP',
      includeDemo: true,
    });
    assert.equal(res.liveCount, 0);
    assert.equal(res.demoCount, 1);
    assert.equal(res.hasLiveData, false);
    assert.ok(res.opportunities.every((o) => o.isDemoFixture === true && o.discoveryMode === 'demo-fixture'));
    assert.match(res.notice, /demo/i);
  });
});

describe('AI Opportunity Intelligence — Evidence Grounding & No Fabricated Facts', () => {
  it('matches catalog products honestly and preserves missing deadline/eligibility notices without inventing facts', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const opp: DiscoveredOpportunityRecord = {
        id: 'opp_test_sparse',
        sourceId: 'public-page-url',
        sourceName: 'Public Test Notice',
        sourceType: 'public-portal',
        discoveryMode: 'live-public-page',
        isDemoFixture: false,
        sourceUrl: 'https://example.org/notice/99',
        originalLink: 'https://example.org/notice/99',
        title: 'Supply of Multifunction Printers, ADF Scanners, and Toner Cartridges',
        procuringOrganization: 'Public Test Agency',
        category: 'Printing',
        opportunityType: 'RFP',
        description: 'Need networked multifunction printers, high-speed ADF scanners, and black toner cartridges.',
        rawSourceText: 'Need networked multifunction printers, high-speed ADF scanners, and black toner cartridges.',
        discoveredAt: '2026-12-21T00:00:00.000Z',
      };

      const assessment = await analyzeOpportunityIntelligence({
        opportunity: opp,
        catalog: SAMPLE_CATALOG,
        isLiveOdooCatalog: false,
      });

      assert.equal(assessment.analysisMode, 'deterministic-fallback');
      assert.equal(assessment.statedDeadline, null);
      assert.ok(assessment.productMatches.length >= 2);
      assert.ok(assessment.productMatches.every((m) => m.catalogSource === 'synthetic-demo'));
      assert.ok(assessment.missingProductInfo.some((m) => /deadline/i.test(m)));
      assert.ok(assessment.missingProductInfo.some((m) => /eligibility/i.test(m)));
      assert.ok(assessment.evidenceSnippets.length >= 1);
      assert.match(assessment.disclaimer, /advisory/i);
    } finally {
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    }
  });
});

describe('Saved Opportunities Persistence & Proactive Notifications', () => {
  it('persists saved opportunities, internal status updates, and deletes cleanly in FileBackedSalesWorkflowPersistence', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amu-opp-test-'));
    try {
      const store = new FileBackedSalesWorkflowPersistence(tmpDir);
      const record: SavedOpportunityRecord = {
        id: 'opp_saved_1',
        sourceId: 'demo-fixtures',
        sourceName: 'AMU Demo',
        sourceType: 'institutional-procurement',
        discoveryMode: 'demo-fixture',
        isDemoFixture: true,
        sourceUrl: 'https://example.org/amu-demo/1',
        originalLink: 'https://example.org/amu-demo/1',
        referenceNumber: 'REF-01',
        title: 'Saved MFP Opportunity',
        procuringOrganization: 'Demo Bank',
        category: 'Printing',
        opportunityType: 'RFP',
        deadline: '2026-12-26',
        description: 'Sample RFP for branch printers.',
        extractedRequirements: ['Minimum 24-month warranty'],
        relevantProductMatches: [],
        assignedOwnerUid: 'user_opp_1',
        assignedOwnerName: 'Sales Tester',
        priority: 'High',
        internalStatus: 'New',
        followUpDate: '2026-12-22',
        branchId: 'branch_addis_hq',
        createdByUid: 'user_opp_1',
        createdByEmail: 'sales@amu.local',
        createdAt: '2026-12-21T00:00:00.000Z',
        updatedAt: '2026-12-21T00:00:00.000Z',
        isInternalTrackingOnly: true,
      };

      await store.savedOpportunities.saveOpportunity(record);
      const list = await store.savedOpportunities.listOpportunities({ branchId: 'branch_addis_hq' });
      assert.equal(list.length, 1);
      assert.equal(list[0].internalStatus, 'New');
      assert.equal(list[0].isInternalTrackingOnly, true);

      const updated: SavedOpportunityRecord = {
        ...list[0],
        internalStatus: 'Preparing Response',
        followUpNotes: 'Confirmed datasheets ready for technical review.',
        updatedAt: '2026-12-21T01:00:00.000Z',
      };
      await store.savedOpportunities.saveOpportunity(updated);
      const reloaded = new FileBackedSalesWorkflowPersistence(tmpDir);
      const fetched = await reloaded.savedOpportunities.getOpportunityById('opp_saved_1');
      assert.equal(fetched?.internalStatus, 'Preparing Response');
      assert.equal(fetched?.followUpNotes, 'Confirmed datasheets ready for technical review.');

      // Notifications surface deadline & follow-up alerts for Sales agent, not Inventory-only user
      const salesAlerts = computeWorkspaceNotifications({
        authContext: makeAuth({ allowedAgents: ['sales'] }),
        products: [],
        inventory: [],
        customers: [],
        assets: [],
        quotations: [],
        branches: [{ id: 'branch_addis_hq', name: 'Addis HQ' }],
        knowledgeDocs: [],
        savedOpportunities: [fetched!],
        referenceDate: '2026-12-21T00:00:00.000Z',
      });
      assert.ok(salesAlerts.some((a) => a.category === 'opportunity' && /deadline/i.test(a.title)));
      assert.ok(salesAlerts.some((a) => a.category === 'opportunity' && /follow-up/i.test(a.title)));

      const inventoryOnlyAlerts = computeWorkspaceNotifications({
        authContext: makeAuth({ role: EnterpriseRole.WAREHOUSE_OFFICER, allowedAgents: ['inventory'] }),
        products: [],
        inventory: [],
        customers: [],
        assets: [],
        quotations: [],
        branches: [{ id: 'branch_addis_hq', name: 'Addis HQ' }],
        knowledgeDocs: [],
        savedOpportunities: [fetched!],
        referenceDate: '2026-12-21T00:00:00.000Z',
      });
      assert.equal(inventoryOnlyAlerts.some((a) => a.category === 'opportunity'), false);

      assert.equal(await reloaded.savedOpportunities.deleteOpportunity('opp_saved_1'), true);
      assert.equal((await reloaded.savedOpportunities.listOpportunities()).length, 0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
