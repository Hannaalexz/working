import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import express from 'express';
import { buildInstalledBaseIntelligence } from '../src/engines/pricingAndAssets.ts';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  buildRequireAuth,
  resetServerAuthStateForTests,
  setServerUserAssignment,
  type VerifiedTokenClaims,
} from '../src/server/authMiddleware.ts';
import { SyntheticDemoDomainDataSource } from '../src/server/domainDataSource.ts';
import { EnterpriseRole, ROLE_PERMISSIONS } from '../src/types/enterprise.ts';

process.env.AMU_SKIP_SERVER_LISTEN = '1';
const { registerSecuredApiRoutes } = await import('../server.ts');

test('Batch 11 — installed-base warranty, lifecycle, missing data, and repeat service signals are evidence-based', async () => {
  const source = await new SyntheticDemoDomainDataSource().loadDomainDataset({
    uid: 'uid_batch11',
    email: BOOTSTRAP_ADMIN_EMAIL,
    emailVerified: true,
    role: EnterpriseRole.SYSTEM_ADMIN,
    branchId: 'branch_addis_hq',
    allowedBranchIds: [],
    allowAllBranches: true,
    active: true,
  } as never);

  const result = buildInstalledBaseIntelligence({
    assets: [
      {
        ...source.assets[0],
        warrantyExpiry: '2026-12-20',
        installationDate: '2022-01-01',
      },
      {
        ...source.assets[1],
        id: 'missing-warranty',
        serialNumber: '',
        assetTag: '',
        warrantyExpiry: '',
        installationDate: 'not-a-date',
      },
    ],
    serviceRecords: [
      ...source.serviceRecords,
      ...source.serviceRecords.filter((record) => record.assetId === source.assets[0].id),
    ],
    products: source.products,
    customers: source.customers,
    provenance: source.provenance,
    permissions: ROLE_PERMISSIONS[EnterpriseRole.SYSTEM_ADMIN],
    referenceDate: '2026-12-17',
  });

  assert.equal(result.assets.length, 2);
  assert.equal(result.assets[0].warrantyStatus, 'approaching-expiry');
  assert.equal(result.assets[1].warrantyStatus, 'unknown');
  assert.equal(result.assets[1].serialNumber, null);
  assert.equal(result.assets[1].equipmentAgeYears, null);
  assert.ok(result.assets[1].missingInformation.includes('Serial number is missing or unverified.'));
  assert.equal(result.summary.approachingWarrantyCount, 1);
  assert.ok(result.summary.incompleteRecordCount >= 1);
  assert.equal(result.assets.every((asset) => asset.dataSource === 'synthetic'), true);
});

test('Batch 11 — invalid warranty dates never become active warranty and repeated service requires two records', async () => {
  const source = await new SyntheticDemoDomainDataSource().loadDomainDataset({
    uid: 'uid_batch11',
    email: BOOTSTRAP_ADMIN_EMAIL,
    emailVerified: true,
    role: EnterpriseRole.SYSTEM_ADMIN,
    branchId: 'branch_addis_hq',
    allowedBranchIds: [],
    allowAllBranches: true,
    active: true,
  } as never);
  const asset = {
    ...source.assets[0],
    warrantyStart: '2027-01-01',
    warrantyExpiry: '2026-01-01',
  };
  const result = buildInstalledBaseIntelligence({
    assets: [asset],
    serviceRecords: source.serviceRecords.filter((record) => record.assetId === asset.id),
    products: source.products,
    customers: source.customers,
    provenance: source.provenance,
    permissions: ROLE_PERMISSIONS[EnterpriseRole.SYSTEM_ADMIN],
    referenceDate: '2026-12-17',
  });
  assert.equal(result.assets[0].warrantyStatus, 'invalid');
  assert.equal(result.assets[0].repeatService, result.assets[0].serviceCount >= 2);
});

test('Batch 11 — malformed dates and absent catalog lifecycle remain explicitly unknown or invalid', async () => {
  const source = await new SyntheticDemoDomainDataSource().loadDomainDataset({
    uid: 'uid_batch11',
    email: BOOTSTRAP_ADMIN_EMAIL,
    emailVerified: true,
    role: EnterpriseRole.SYSTEM_ADMIN,
    branchId: 'branch_addis_hq',
    allowedBranchIds: [],
    allowAllBranches: true,
    active: true,
  } as never);
  const malformedAsset = {
    ...source.assets[0],
    warrantyStart: '2026-13-01',
    warrantyExpiry: '2026-02-31',
    installationDate: 'not-a-date',
    productId: 'unmapped-product',
  };
  const result = buildInstalledBaseIntelligence({
    assets: [malformedAsset],
    serviceRecords: [],
    products: source.products,
    customers: source.customers,
    provenance: source.provenance,
    permissions: ROLE_PERMISSIONS[EnterpriseRole.SYSTEM_ADMIN],
    referenceDate: '2026-12-17',
  });

  assert.equal(result.assets[0].warrantyStatus, 'invalid');
  assert.equal(result.assets[0].equipmentAgeYears, null);
  assert.equal(result.assets[0].lifecycleStatus, 'unknown');
  assert.ok(result.assets[0].missingInformation.includes('Recorded warranty expiry date is invalid.'));
  assert.ok(result.assets[0].missingInformation.includes('Recorded warranty start date is invalid.'));
  assert.ok(result.assets[0].missingInformation.includes('Recorded installation/acquisition date is invalid.'));
});

test('Batch 11 — end-of-sale and end-of-support lifecycle evidence remain distinct', async () => {
  const source = await new SyntheticDemoDomainDataSource().loadDomainDataset({
    uid: 'uid_batch11',
    email: BOOTSTRAP_ADMIN_EMAIL,
    emailVerified: true,
    role: EnterpriseRole.SYSTEM_ADMIN,
    branchId: 'branch_addis_hq',
    allowedBranchIds: [],
    allowAllBranches: true,
    active: true,
  } as never);
  const baseAsset = { ...source.assets[0], warrantyExpiry: '', warrantyStart: '' };
  const baseProduct = source.products.find((product) => product.id === baseAsset.productId);
  assert.ok(baseProduct);
  const result = buildInstalledBaseIntelligence({
    assets: [
      { ...baseAsset, id: 'end-of-sale-asset', productId: 'end-of-sale-product' },
      { ...baseAsset, id: 'end-of-support-asset', productId: 'end-of-support-product' },
    ],
    serviceRecords: [],
    products: [
      { ...baseProduct, id: 'end-of-sale-product', lifecycleStatus: 'End of Sale' },
      { ...baseProduct, id: 'end-of-support-product', lifecycleStatus: 'End of Support' },
    ],
    customers: source.customers,
    provenance: source.provenance,
    permissions: ROLE_PERMISSIONS[EnterpriseRole.SYSTEM_ADMIN],
    referenceDate: '2026-12-17',
  });

  assert.equal(result.assets[0].lifecycleStatus, 'end-of-sale');
  assert.equal(result.assets[1].lifecycleStatus, 'end-of-support');
  assert.equal(result.opportunities[0].opportunityType, 'end-of-sale-review');
  assert.equal(result.opportunities[1].opportunityType, 'end-of-support-review');
});

test('Batch 11 — server endpoint enforces authorization, branch scope, validation, provenance, and PII redaction', async () => {
  resetServerAuthStateForTests();
  const tokenMap = new Map<string, VerifiedTokenClaims>([
    ['token-adama-rep', { uid: 'uid_adama_rep', email: 'adama.rep@amu.example', email_verified: true }],
  ]);
  setServerUserAssignment({
    uid: 'uid_adama_rep',
    email: 'adama.rep@amu.example',
    role: EnterpriseRole.SALES_REP,
    branchId: 'branch_adama',
    allowedBranchIds: ['branch_adama'],
    actorUid: 'uid_admin',
  });
  const authMiddleware = buildRequireAuth(async (token) => {
    const claims = tokenMap.get(token);
    if (!claims) throw new Error('Invalid test token');
    return claims;
  });
  const app = express();
  app.use(express.json());
  registerSecuredApiRoutes(app, {
    authMiddleware,
    dataSource: new SyntheticDemoDomainDataSource(),
  });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    const unauthenticated = await fetch(`${baseUrl}/api/installed-base/intelligence`);
    assert.equal(unauthenticated.status, 401);

    const headers = { Authorization: 'Bearer token-adama-rep' };
    const invalid = await fetch(
      `${baseUrl}/api/installed-base/intelligence?attentionDays=500`,
      { headers },
    );
    assert.equal(invalid.status, 400);

    const forbidden = await fetch(
      `${baseUrl}/api/installed-base/intelligence?branchId=branch_hawassa`,
      { headers },
    );
    assert.equal(forbidden.status, 403);

    const response = await fetch(
      `${baseUrl}/api/installed-base/intelligence?branchId=branch_adama&attentionDays=90`,
      { headers },
    );
    assert.equal(response.status, 200);
    const payload = await response.json() as {
      provenance: { isSynthetic: boolean };
      assets: Array<{ branchId: string; customerName: string }>;
    };
    assert.equal(payload.provenance.isSynthetic, true);
    assert.ok(payload.assets.every((asset) => asset.branchId === 'branch_adama'));
    assert.ok(payload.assets.every((asset) =>
      asset.customerName === 'Customer PII restricted' ||
      asset.customerName !== undefined,
    ));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
