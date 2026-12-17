import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  compareProductsDeterministic,
  findAlternativeProducts,
  findRelatedProducts,
  formatAdvisorySolutionMarkdown,
  normalizeCatalogProduct,
  searchAndFilterProducts,
  validateSolutionCompatibility,
  type SolutionDraft,
} from '../src/engines/productIntelligence.ts';
import {
  SyntheticDemoDomainDataSource,
  filterProductForPermissions,
} from '../src/server/domainDataSource.ts';
import {
  mapOdooVariantToProduct,
  normalizeCategory,
} from '../src/server/odooMapping.ts';
import { executeAiTool } from '../src/server/aiGateway.ts';
import {
  EnterpriseRole,
  PRODUCT_CATEGORIES,
  ROLE_PERMISSIONS,
  type AuthContext,
  type FilteredProduct,
} from '../src/types/enterprise.ts';

function buildAuth(role: EnterpriseRole, branchId = 'branch_addis_hq'): AuthContext {
  const allowAllBranches = role === EnterpriseRole.SYSTEM_ADMIN;
  return {
    uid: `test_${role}`,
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

describe('Batch 4B: Product Intelligence, Solution Builder & Deterministic Compatibility', () => {
  it('synthetic catalog preserves explicit synthetic provenance and covers broader IT infrastructure categories', async () => {
    const ds = new SyntheticDemoDomainDataSource();
    const dataset = await ds.loadDomainDataset(buildAuth(EnterpriseRole.SALES_MANAGER));

    assert.equal(dataset.provenance.source, 'synthetic-demo');
    assert.equal(dataset.provenance.isSynthetic, true);
    assert.ok(dataset.products.length >= 20);

    const presentCategories = new Set(dataset.products.map((p) => p.category));
    for (const requiredCat of [
      'Computers & Laptops',
      'Servers & Storage',
      'Networking Equipment',
      'Monitors & Displays',
      'Power Protection & UPS',
      'Software & Licensing',
      'Accessories & Peripherals',
      'Infrastructure Components',
      'Multifunction Printer',
      'Toner Cartridge',
    ] as const) {
      assert.ok(
        presentCategories.has(requiredCat),
        `Expected category "${requiredCat}" in synthetic catalog`,
      );
    }

    for (const p of dataset.products) {
      assert.equal(p.provenance?.source, 'synthetic-demo');
      assert.equal(p.provenance?.isSynthetic, true);
      assert.equal(p.provenance?.authoritativeForBusinessOps, false);
    }

    assert.ok(PRODUCT_CATEGORIES.includes('Servers & Storage'));
    assert.ok(PRODUCT_CATEGORIES.includes('Power Protection & UPS'));
  });

  it('Odoo category normalization and variant mapping assign authoritative provenance without inventing specs', () => {
    assert.equal(normalizeCategory('Servers / Rackmount Storage'), 'Servers & Storage');
    assert.equal(normalizeCategory('Network Switches & WiFi'), 'Networking Equipment');
    assert.equal(normalizeCategory('UPS & Power Protection'), 'Power Protection & UPS');
    assert.equal(normalizeCategory('Business Laptops'), 'Computers & Laptops');
    assert.equal(normalizeCategory('Software Licenses'), 'Software & Licensing');

    const warnings = new Set<string>();
    const mapped = mapOdooVariantToProduct(
      {
        id: 404,
        default_code: 'ODOO-SW-48',
        display_name: '48-Port Switch [24PoE]',
        categ_id: [12, 'Networking Equipment'],
        lst_price: 2100,
        standard_price: 1550,
        active: true,
      },
      { id: 88, name: '48-Port Switch' },
      { supplierName: 'Authorized Vendor', delayDays: 10 },
      warnings,
    );

    assert.equal(mapped.id, 'odoo_prod_404');
    assert.equal(mapped.category, 'Networking Equipment');
    assert.equal(mapped.productType, 'Infrastructure');
    assert.equal(mapped.lifecycleStatus, 'Active');
    assert.equal(mapped.provenance?.source, 'odoo-live');
    assert.equal(mapped.provenance?.isSynthetic, false);
    assert.equal(mapped.provenance?.authoritativeForBusinessOps, true);
    assert.equal(mapped.specifications, undefined);
  });

  it('normalizes missing specifications honestly and never reports incomplete items as Compatible', async () => {
    const ds = new SyntheticDemoDomainDataSource();
    const dataset = await ds.loadDomainDataset(buildAuth(EnterpriseRole.SALES_REP));

    const bareProduct: FilteredProduct = {
      id: 'prod_bare',
      sku: 'BARE-HW-001',
      name: 'Unverified Rack Appliance',
      brand: 'Unconfirmed',
      model: 'X1',
      category: 'Servers & Storage',
      sellingPrice: 1200,
      maxDiscountPct: 5,
      warrantyMonths: 12,
      supplierName: 'Demo Supplier',
      specsSummary: 'Minimal catalog record',
      active: true,
    };

    const normalized = normalizeCatalogProduct(bareProduct);
    assert.equal(normalized.hasStructuredSpecs, false);
    assert.ok(normalized.missingSpecFields.includes('interfaces/connectivity'));
    assert.ok(normalized.missingSpecFields.includes('formFactor'));
    assert.ok(normalized.missingSpecFields.includes('powerSpecWatts'));

    const legacyItem = dataset.products.find((p) => p.sku === 'INF-PATCH-24E');
    assert.ok(legacyItem);
    const validation = validateSolutionCompatibility(
      [{ productId: legacyItem.id, quantity: 1 }],
      dataset.products,
    );
    assert.equal(validation.overallStatus, 'Incomplete Information');
    assert.ok(
      validation.checks.some((c) => c.status === 'Incomplete Information'),
    );
  });

  it('filters catalog by search text, category, brand, lifecycle, and branch stock', async () => {
    const ds = new SyntheticDemoDomainDataSource();
    const dataset = await ds.loadDomainDataset(buildAuth(EnterpriseRole.SALES_MANAGER));

    const byCategory = searchAndFilterProducts(dataset.products, dataset.inventory, {
      category: 'Power Protection & UPS',
    });
    assert.equal(byCategory.length, 2);
    assert.ok(byCategory.every((item) => item.product.category === 'Power Protection & UPS'));

    const byStandardQuery = searchAndFilterProducts(dataset.products, dataset.inventory, {
      query: '802.3at',
    });
    assert.ok(byStandardQuery.some((item) => item.product.sku === 'NET-SW24-POE'));
    assert.ok(byStandardQuery.some((item) => item.product.sku === 'NET-AP6-PRO'));

    const eosItems = searchAndFilterProducts(dataset.products, dataset.inventory, {
      lifecycleStatus: 'End of Sale',
    });
    assert.ok(eosItems.some((item) => item.product.sku === 'INF-PATCH-24E'));

    const inStockAddis = searchAndFilterProducts(dataset.products, dataset.inventory, {
      category: 'Power Protection & UPS',
      inStockOnly: true,
      branchId: 'branch_addis_hq',
    });
    assert.deepEqual(
      inStockAddis.map((i) => i.product.sku),
      ['PWR-UPS-2200R'],
    );
  });

  it('compares products deterministically, preserving Unavailable labels and cost redaction', async () => {
    const ds = new SyntheticDemoDomainDataSource();
    const repAuth = buildAuth(EnterpriseRole.SALES_REP);
    const dataset = await ds.loadDomainDataset(repAuth);

    const targets = dataset.products
      .filter((p) => ['SRV-DL380-G11', 'INF-PATCH-24E'].includes(p.sku))
      .map((p) => filterProductForPermissions(p, repAuth.permissions));

    for (const filtered of targets) {
      assert.equal('costPrice' in filtered, false);
    }

    const cmp = compareProductsDeterministic(targets, dataset.inventory, 'branch_addis_hq');
    assert.equal(cmp.products.length, 2);
    assert.ok(cmp.unavailableNotice?.includes('Unavailable'));

    const powerRow = cmp.rows.find((r) => r.attribute === 'Power Draw / Output');
    assert.ok(powerRow);
    assert.equal(powerRow.differs, true);
    const legacyCell = powerRow.values.find((v) => v.sku === 'INF-PATCH-24E');
    assert.equal(legacyCell?.available, false);
    assert.equal(legacyCell?.value, 'Unavailable');
  });

  it('validates a complete compatible infrastructure bundle cleanly', async () => {
    const ds = new SyntheticDemoDomainDataSource();
    const dataset = await ds.loadDomainDataset(buildAuth(EnterpriseRole.SALES_MANAGER));

    const bySku = new Map(dataset.products.map((p) => [p.sku, p]));
    const bundle = [
      { productId: bySku.get('SRV-DL380-G11')!.id, quantity: 1 }, // 800W, 2U
      { productId: bySku.get('LIC-OS-SRV-STD')!.id, quantity: 1 },
      { productId: bySku.get('NAS-RS1221-8B')!.id, quantity: 1 }, // 320W, 2U
      { productId: bySku.get('NET-SW24-POE')!.id, quantity: 1 }, // 410W, 1U
      { productId: bySku.get('CBL-DAC-SFP10G')!.id, quantity: 1 },
      { productId: bySku.get('NET-AP6-PRO')!.id, quantity: 2 }, // 36W total PoE
      { productId: bySku.get('PWR-UPS-2200R')!.id, quantity: 1 }, // 1980W, 2U (Total = 1566W)
      { productId: bySku.get('INF-RACK-42U')!.id, quantity: 1 }, // 42U cabinet (Used = 7U)
    ];

    const validation = validateSolutionCompatibility(bundle, dataset.products, {
      requireBackupPower: true,
      requireRackEnclosure: true,
    });

    assert.equal(validation.overallStatus, 'Compatible');
    assert.equal(validation.missingComponents.length, 0);
    assert.equal(validation.powerSummary.totalLoadWatts, 1566);
    assert.equal(validation.powerSummary.upsCapacityWatts, 1980);
    assert.equal(validation.powerSummary.upsHeadroomWatts, 414);
    assert.equal(validation.rackSummary.requiredRackUnits, 7);
    assert.equal(validation.rackSummary.availableCabinetUnits, 42);
  });

  it('flags undersized desktop UPS, mismatched consumables, and missing dependencies accurately', async () => {
    const ds = new SyntheticDemoDomainDataSource();
    const dataset = await ds.loadDomainDataset(buildAuth(EnterpriseRole.SALES_REP));
    const bySku = new Map(dataset.products.map((p) => [p.sku, p]));

    // 1. Undersized desktop UPS (390W) paired with 800W rack server + missing OS license
    const badPower = validateSolutionCompatibility(
      [
        { productId: bySku.get('SRV-DL380-G11')!.id, quantity: 1 },
        { productId: bySku.get('PWR-UPS-650D')!.id, quantity: 1 },
      ],
      dataset.products,
    );
    assert.equal(badPower.overallStatus, 'Incompatible');
    assert.ok(badPower.checks.some((c) => c.id === 'chk_ups_overload' && c.status === 'Incompatible'));
    assert.ok(badPower.checks.some((c) => c.id === 'chk_ups_form_mismatch' && c.status === 'Incompatible'));
    assert.ok(badPower.missingComponents.some((m) => m.sku === 'LIC-OS-SRV-STD'));
    const upsSuggestion = badPower.suggestedAlternatives.find(
      (s) => s.forSku === 'PWR-UPS-650D',
    );
    assert.ok(upsSuggestion?.alternatives.some((a) => a.sku === 'PWR-UPS-2200R'));

    // 2. Mismatched HP toner paired with Canon MFP 8500
    const badToner = validateSolutionCompatibility(
      [
        { productId: bySku.get('MFP-8500-PRO')!.id, quantity: 1 },
        { productId: bySku.get('TNR-528-HY')!.id, quantity: 2 },
      ],
      dataset.products,
    );
    assert.equal(badToner.overallStatus, 'Incompatible');
    assert.ok(
      badToner.checks.some(
        (c) => c.dimension === 'Required Accessories & Consumables' && c.status === 'Incompatible',
      ),
    );
    assert.ok(badToner.missingComponents.some((m) => m.sku === 'TNR-8500-BLK'));
  });

  it('finds active alternatives and related products cleanly', async () => {
    const ds = new SyntheticDemoDomainDataSource();
    const dataset = await ds.loadDomainDataset(buildAuth(EnterpriseRole.SALES_REP));
    const ups650 = dataset.products.find((p) => p.sku === 'PWR-UPS-650D')!;
    const mfp8500 = dataset.products.find((p) => p.sku === 'MFP-8500-PRO')!;

    const upsAlts = findAlternativeProducts(ups650, dataset.products, dataset.inventory);
    assert.ok(upsAlts.some((p) => p.sku === 'PWR-UPS-2200R'));

    const mfpRelated = findRelatedProducts(mfp8500, dataset.products);
    const relSkus = mfpRelated.map((p) => p.sku);
    assert.ok(relSkus.includes('TNR-8500-BLK'));
    assert.ok(relSkus.includes('KIT-MNT-850'));
  });

  it('formats advisory solution markdown without creating official Odoo quotations', async () => {
    const ds = new SyntheticDemoDomainDataSource();
    const dataset = await ds.loadDomainDataset(buildAuth(EnterpriseRole.SALES_REP));
    const bySku = new Map(dataset.products.map((p) => [p.sku, p]));

    const draft: SolutionDraft = {
      id: 'sol_demo_1',
      title: 'Branch Networking Rollout',
      customerName: 'Nile Bank Ethiopia (Demo)',
      customerContext: '3-floor branch Wi-Fi and PoE core',
      targetBranchId: 'branch_addis_hq',
      groups: ['Networking & Wi-Fi'],
      items: [
        { productId: bySku.get('NET-SW24-POE')!.id, quantity: 1, groupName: 'Networking & Wi-Fi' },
        { productId: bySku.get('CBL-DAC-SFP10G')!.id, quantity: 1, groupName: 'Networking & Wi-Fi' },
        { productId: bySku.get('NET-AP6-PRO')!.id, quantity: 4, groupName: 'Networking & Wi-Fi' },
      ],
      requirementsNotes: 'Ceiling mount PoE+ coverage',
      updatedAt: new Date().toISOString(),
      advisoryOnly: true,
    };

    const validation = validateSolutionCompatibility(draft.items, dataset.products);
    assert.equal(validation.overallStatus, 'Compatible');

    const md = formatAdvisorySolutionMarkdown(draft, dataset.products, validation, true);
    assert.match(md, /ADVISORY ONLY/i);
    assert.match(md, /NOT.*official Odoo 18 quotation/i);
    assert.match(md, /NET-SW24-POE/);
    assert.match(md, /Networking & Wi-Fi/);
  });

  it('AI Gateway exposes deterministic validate_solution_compatibility tool gated by advisory rules', async () => {
    const ds = new SyntheticDemoDomainDataSource();
    const repAuth = buildAuth(EnterpriseRole.SALES_REP);
    const dataset = await ds.loadDomainDataset(repAuth);

    const out = executeAiTool(
      'validate_solution_compatibility',
      {
        items: [
          { sku: 'SRV-DL380-G11', quantity: 1 },
          { sku: 'PWR-UPS-650D', quantity: 1 },
        ],
      },
      repAuth,
      dataset,
    ) as {
      advisoryOnly: boolean;
      deterministicAuthority: boolean;
      overallStatus: string;
    };

    assert.equal(out.advisoryOnly, true);
    assert.equal(out.deterministicAuthority, true);
    assert.equal(out.overallStatus, 'Incompatible');
  });

  it('Batch 4B source files contain zero Firestore operational writes, zero ALTA branding, and zero Odoo mutations', () => {
    const targets = [
      path.join(process.cwd(), 'src', 'engines', 'productIntelligence.ts'),
      path.join(process.cwd(), 'src', 'components', 'ProductIntelligenceView.tsx'),
    ];
    for (const filePath of targets) {
      const content = fs.readFileSync(filePath, 'utf8');
      assert.equal(content.includes('firebase/firestore'), false);
      assert.equal(/\b(setDoc|updateDoc|addDoc|deleteDoc|writeBatch)\b/.test(content), false);
      assert.equal(/\b(ALTA|Meridian|MERIDIAN)\b/.test(content), false);
      assert.equal(/\b(execute_kw|sale\.order|purchase\.order)\b/.test(content), false);
    }
  });
});
