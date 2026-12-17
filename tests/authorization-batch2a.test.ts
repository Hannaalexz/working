import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  buildRequireAuth,
  resetServerAuthStateForTests,
  setServerUserAssignment,
  type VerifiedTokenClaims,
} from '../src/server/authMiddleware.ts';
import {
  defaultDomainDataSource,
  filterPricingResultForPermissions,
  type FilteredWorkspacePayload,
} from '../src/server/domainDataSource.ts';
import { calculateQuotationDeterministic } from '../src/engines/pricingAndAssets.ts';
import { EnterpriseRole, ROLE_PERMISSIONS } from '../src/types/enterprise.ts';

process.env.AMU_SKIP_SERVER_LISTEN = '1';
const { registerAuthAndWorkspaceRoutes } = await import('../server.ts');

async function runBatch2ATests() {
  resetServerAuthStateForTests();

  const tokenMap = new Map<string, VerifiedTokenClaims>([
    [
      'token-admin',
      {
        uid: 'uid_admin',
        email: BOOTSTRAP_ADMIN_EMAIL,
        email_verified: true,
        name: 'AMU System Admin',
      },
    ],
    [
      'token-auditor',
      {
        uid: 'uid_auditor',
        email: 'auditor@amu.example',
        email_verified: true,
        name: 'Default Auditor',
      },
    ],
    [
      'token-sales-rep',
      {
        uid: 'uid_sales_rep',
        email: 'sales.rep@amu.example',
        email_verified: true,
        name: 'Sales Rep',
      },
    ],
    [
      'token-inv-manager',
      {
        uid: 'uid_inv_mgr',
        email: 'inventory@amu.example',
        email_verified: true,
        name: 'Inventory Manager',
      },
    ],
    [
      'token-asset-manager',
      {
        uid: 'uid_asset_mgr',
        email: 'asset.mgr@amu.example',
        email_verified: true,
        name: 'Asset Manager',
      },
    ],
    [
      'token-service-tech',
      {
        uid: 'uid_service_tech',
        email: 'service.tech@amu.example',
        email_verified: true,
        name: 'Service Technician',
      },
    ],
    [
      'token-finance',
      {
        uid: 'uid_finance',
        email: 'finance@amu.example',
        email_verified: true,
        name: 'Finance Officer',
      },
    ],
  ]);

  setServerUserAssignment({
    uid: 'uid_sales_rep',
    email: 'sales.rep@amu.example',
    role: EnterpriseRole.SALES_REP,
    actorUid: 'uid_admin',
  });
  setServerUserAssignment({
    uid: 'uid_inv_mgr',
    email: 'inventory@amu.example',
    role: EnterpriseRole.INVENTORY_MANAGER,
    actorUid: 'uid_admin',
  });
  setServerUserAssignment({
    uid: 'uid_asset_mgr',
    email: 'asset.mgr@amu.example',
    role: EnterpriseRole.ASSET_MANAGER,
    actorUid: 'uid_admin',
  });
  setServerUserAssignment({
    uid: 'uid_service_tech',
    email: 'service.tech@amu.example',
    role: EnterpriseRole.SERVICE_TECH,
    actorUid: 'uid_admin',
  });
  setServerUserAssignment({
    uid: 'uid_finance',
    email: 'finance@amu.example',
    role: EnterpriseRole.FINANCE_OFFICER,
    actorUid: 'uid_admin',
  });

  const testRequireAuth = buildRequireAuth(async (token) => {
    const claims = tokenMap.get(token);
    if (!claims) throw new Error('Invalid test token');
    return claims;
  });

  const app = express();
  app.use(express.json());
  registerAuthAndWorkspaceRoutes(app, {
    authMiddleware: testRequireAuth,
    dataSource: defaultDomainDataSource,
  });

  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Unauthenticated access rejected
    const rNoAuthMe = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(rNoAuthMe.status, 401);
    const rNoAuthWs = await fetch(`${baseUrl}/api/workspace`);
    assert.equal(rNoAuthWs.status, 401);

    // 2. GET /api/auth/me returns server AuthContext and ignores spoofed headers/query
    const rAuditorMe = await fetch(
      `${baseUrl}/api/auth/me?role=System+Administrator&viewCostsAndMargins=true`,
      {
        headers: {
          Authorization: 'Bearer token-auditor',
          'x-role': EnterpriseRole.SYSTEM_ADMIN,
        },
      },
    );
    assert.equal(rAuditorMe.status, 200);
    const meJson = (await rAuditorMe.json()) as {
      authContext: { role: EnterpriseRole; permissions: typeof ROLE_PERMISSIONS[EnterpriseRole] };
    };
    assert.equal(meJson.authContext.role, EnterpriseRole.AUDITOR);
    assert.equal(meJson.authContext.permissions.viewCostsAndMargins, false);
    assert.equal(meJson.authContext.permissions.viewCustomerPii, false);

    // 3. Default Read-Only Auditor workspace redacts costs, margins, customer PII, service costs, and integration endpoints
    const rAuditorWs = await fetch(
      `${baseUrl}/api/workspace?role=System+Administrator`,
      {
        headers: {
          Authorization: 'Bearer token-auditor',
          'x-role': EnterpriseRole.SYSTEM_ADMIN,
        },
      },
    );
    assert.equal(rAuditorWs.status, 200);
    const auditorWs = (await rAuditorWs.json()) as FilteredWorkspacePayload;

    assert.equal(auditorWs.provenance.source, 'synthetic-demo');
    assert.equal(auditorWs.provenance.isSynthetic, true);
    assert.equal(auditorWs.provenance.authoritativeForBusinessOps, false);
    assert.equal(auditorWs.viewer.role, EnterpriseRole.AUDITOR);
    assert.equal(auditorWs.redactions.costsAndMarginsRedacted, true);
    assert.equal(auditorWs.redactions.customerPiiRedacted, true);
    assert.equal(auditorWs.redactions.serviceCostsRedacted, true);
    assert.equal(auditorWs.redactions.integrationEndpointsRedacted, true);

    assert.ok(auditorWs.products.length > 0);
    for (const p of auditorWs.products) {
      assert.equal('costPrice' in p, false, 'Auditor must not receive costPrice key');
      assert.equal('grossMarginPct' in p, false, 'Auditor must not receive grossMarginPct key');
    }
    for (const po of auditorWs.purchaseOrders) {
      assert.equal('unitCost' in po, false, 'Auditor must not receive PO unitCost');
      assert.equal('totalCost' in po, false, 'Auditor must not receive PO totalCost');
    }
    for (const q of auditorWs.quotations) {
      assert.equal('estimatedMarginPct' in q, false, 'Auditor must not receive quotation margin');
    }
    for (const c of auditorWs.customers) {
      assert.equal('contactName' in c, false, 'Auditor must not receive customer contactName');
      assert.equal('contactEmail' in c, false, 'Auditor must not receive customer contactEmail');
      assert.equal('contactPhone' in c, false, 'Auditor must not receive customer contactPhone');
    }
    for (const r of auditorWs.replenishmentOpportunities) {
      assert.equal('draftMessage' in r, false, 'Auditor must not receive outreach draftMessage containing contact name');
    }
    for (const s of auditorWs.serviceRecords) {
      assert.equal('laborCost' in s, false, 'Auditor must not receive service laborCost');
      assert.equal('serviceCost' in s, false, 'Auditor must not receive serviceCost');
    }
    for (const intg of auditorWs.integrations) {
      assert.equal('endpointUrl' in intg, false, 'Auditor must not receive integration endpointUrl');
    }

    // 4. Sales Representative sees customer PII (viewCustomerPii=true) but NOT costs/margins or integration endpoints
    const rRepWs = await fetch(`${baseUrl}/api/workspace`, {
      headers: { Authorization: 'Bearer token-sales-rep' },
    });
    assert.equal(rRepWs.status, 200);
    const repWs = (await rRepWs.json()) as FilteredWorkspacePayload;
    assert.equal(repWs.viewer.role, EnterpriseRole.SALES_REP);
    assert.equal(repWs.redactions.costsAndMarginsRedacted, true);
    assert.equal(repWs.redactions.customerPiiRedacted, false);
    assert.equal(repWs.redactions.integrationEndpointsRedacted, true);
    assert.equal('costPrice' in repWs.products[0], false);
    assert.equal('estimatedMarginPct' in repWs.quotations[0], false);
    assert.ok(repWs.customers[0].contactEmail && repWs.customers[0].contactEmail.includes('@'));
    assert.equal('endpointUrl' in repWs.integrations[0], false);

    // 5. Inventory Manager sees costs/margins (viewCostsAndMargins=true) but NOT customer PII or integration endpoints
    const rInvWs = await fetch(`${baseUrl}/api/workspace`, {
      headers: { Authorization: 'Bearer token-inv-manager' },
    });
    assert.equal(rInvWs.status, 200);
    const invWs = (await rInvWs.json()) as FilteredWorkspacePayload;
    assert.equal(invWs.viewer.role, EnterpriseRole.INVENTORY_MANAGER);
    assert.equal(invWs.redactions.costsAndMarginsRedacted, false);
    assert.equal(invWs.redactions.customerPiiRedacted, true);
    assert.equal(invWs.redactions.integrationEndpointsRedacted, true);
    assert.ok(typeof invWs.products[0].costPrice === 'number');
    assert.ok(typeof invWs.purchaseOrders[0].unitCost === 'number');
    assert.equal('contactEmail' in invWs.customers[0], false);
    assert.equal('endpointUrl' in invWs.integrations[0], false);

    // 6. System Administrator receives full view including costs, margins, customer PII, and integration endpoints
    const rAdminWs = await fetch(`${baseUrl}/api/workspace`, {
      headers: { Authorization: 'Bearer token-admin' },
    });
    assert.equal(rAdminWs.status, 200);
    const adminWs = (await rAdminWs.json()) as FilteredWorkspacePayload;
    assert.equal(adminWs.viewer.role, EnterpriseRole.SYSTEM_ADMIN);
    assert.equal(adminWs.redactions.costsAndMarginsRedacted, false);
    assert.equal(adminWs.redactions.customerPiiRedacted, false);
    assert.equal(adminWs.redactions.integrationEndpointsRedacted, false);
    assert.ok(typeof adminWs.products[0].costPrice === 'number');
    assert.ok(typeof adminWs.products[0].grossMarginPct === 'number');
    assert.ok(typeof adminWs.quotations[0].estimatedMarginPct === 'number');
    assert.ok(typeof adminWs.purchaseOrders[0].totalCost === 'number');
    assert.ok(typeof adminWs.customers[0].contactEmail === 'string');
    assert.ok(typeof adminWs.integrations[0].endpointUrl === 'string');

    // 7. Self-role modification / self-promotion / self-deactivation prevention
    assert.throws(() => {
      setServerUserAssignment({
        uid: 'uid_auditor',
        email: 'auditor@amu.example',
        role: EnterpriseRole.SYSTEM_ADMIN,
        actorUid: 'uid_auditor',
      });
    }, /cannot promote themselves/i);

    assert.throws(() => {
      setServerUserAssignment({
        uid: 'uid_admin',
        email: BOOTSTRAP_ADMIN_EMAIL,
        role: EnterpriseRole.SYSTEM_ADMIN,
        active: false,
        actorUid: 'uid_admin',
      });
    }, /cannot promote themselves|cannot be deactivated/i);

    // 8. Pricing margin filtering helper strips estimatedMarginPct for non-cost roles
    const rawDomain = await defaultDomainDataSource.loadDomainDataset({
      uid: 'uid_admin',
      email: BOOTSTRAP_ADMIN_EMAIL,
      emailVerified: true,
      displayName: 'Admin',
      role: EnterpriseRole.SYSTEM_ADMIN,
      branchId: 'branch_addis_hq',
      allowedBranchIds: ['branch_addis_hq'],
      allowAllBranches: true,
      active: true,
      permissions: ROLE_PERMISSIONS[EnterpriseRole.SYSTEM_ADMIN],
    });
    const calc = calculateQuotationDeterministic(
      [{ productId: rawDomain.products[0].id, quantity: 2 }],
      rawDomain.products,
      rawDomain.inventory,
      'branch_addis_hq',
      5,
    );
    const filteredForRep = filterPricingResultForPermissions(
      calc,
      ROLE_PERMISSIONS[EnterpriseRole.SALES_REP],
    );
    const filteredForMgr = filterPricingResultForPermissions(
      calc,
      ROLE_PERMISSIONS[EnterpriseRole.SALES_MANAGER],
    );
    assert.equal('estimatedMarginPct' in filteredForRep, false);
    assert.ok(typeof filteredForMgr.estimatedMarginPct === 'number');

    // 9. Asset Manager cannot see laborCost/serviceCost or customer PII
    const rAssetWs = await fetch(`${baseUrl}/api/workspace`, {
      headers: { Authorization: 'Bearer token-asset-manager' },
    });
    assert.equal(rAssetWs.status, 200);
    const assetWs = (await rAssetWs.json()) as FilteredWorkspacePayload;
    assert.equal(assetWs.viewer.role, EnterpriseRole.ASSET_MANAGER);
    assert.equal(assetWs.viewer.permissions.manageAssetsAndService, true);
    assert.equal(assetWs.viewer.permissions.viewCostsAndMargins, false);
    assert.equal(assetWs.viewer.permissions.viewCustomerPii, false);
    assert.equal(assetWs.redactions.serviceCostsRedacted, true);
    assert.equal(assetWs.redactions.customerPiiRedacted, true);
    for (const s of assetWs.serviceRecords) {
      assert.equal('laborCost' in s, false, 'Asset Manager must not see laborCost');
      assert.equal('serviceCost' in s, false, 'Asset Manager must not see serviceCost');
    }
    for (const c of assetWs.customers) {
      assert.equal('contactEmail' in c, false, 'Asset Manager must not see customer contactEmail');
    }

    // 10. Service Technician cannot see laborCost/serviceCost or customer PII
    const rTechWs = await fetch(`${baseUrl}/api/workspace`, {
      headers: { Authorization: 'Bearer token-service-tech' },
    });
    assert.equal(rTechWs.status, 200);
    const techWs = (await rTechWs.json()) as FilteredWorkspacePayload;
    assert.equal(techWs.viewer.role, EnterpriseRole.SERVICE_TECH);
    assert.equal(techWs.viewer.permissions.manageAssetsAndService, true);
    assert.equal(techWs.viewer.permissions.viewCostsAndMargins, false);
    assert.equal(techWs.viewer.permissions.viewCustomerPii, false);
    assert.equal(techWs.redactions.serviceCostsRedacted, true);
    assert.equal(techWs.redactions.customerPiiRedacted, true);
    for (const s of techWs.serviceRecords) {
      assert.equal('laborCost' in s, false, 'Service Technician must not see laborCost');
      assert.equal('serviceCost' in s, false, 'Service Technician must not see serviceCost');
    }
    for (const c of techWs.customers) {
      assert.equal('contactPhone' in c, false, 'Service Technician must not see customer contactPhone');
    }

    // 11. Finance Officer sees financial costs/margins & service costs, but NOT customer PII or integration endpoints
    const rFinWs = await fetch(`${baseUrl}/api/workspace`, {
      headers: { Authorization: 'Bearer token-finance' },
    });
    assert.equal(rFinWs.status, 200);
    const finWs = (await rFinWs.json()) as FilteredWorkspacePayload;
    assert.equal(finWs.viewer.role, EnterpriseRole.FINANCE_OFFICER);
    assert.equal(finWs.viewer.permissions.viewCostsAndMargins, true);
    assert.equal(finWs.viewer.permissions.viewCustomerPii, false);
    assert.equal(finWs.redactions.costsAndMarginsRedacted, false);
    assert.equal(finWs.redactions.serviceCostsRedacted, false);
    assert.equal(finWs.redactions.customerPiiRedacted, true);
    assert.equal(finWs.redactions.integrationEndpointsRedacted, true);
    assert.ok(typeof finWs.serviceRecords[0].laborCost === 'number');
    assert.ok(typeof finWs.serviceRecords[0].serviceCost === 'number');
    assert.ok(typeof finWs.products[0].costPrice === 'number');
    for (const c of finWs.customers) {
      assert.equal('contactName' in c, false, 'Finance Officer must not see customer contactName');
      assert.equal('contactEmail' in c, false, 'Finance Officer must not see customer contactEmail');
      assert.equal('contactPhone' in c, false, 'Finance Officer must not see customer contactPhone');
    }
    for (const r of finWs.replenishmentOpportunities) {
      assert.equal('draftMessage' in r, false, 'Finance Officer must not see outreach draftMessage');
    }

    console.log('Batch 2A DomainDataSource & field-filtering tests passed (all 11 assertion groups).');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

runBatch2ATests().catch((err) => {
  console.error(err);
  process.exit(1);
});
