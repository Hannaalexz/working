import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ADMIN_NAVIGATION,
  PRIMARY_NAVIGATION,
  canNavigateTo,
  getPrimaryNavigationKey,
  getVisibleAdminNavigation,
  getVisibleNavigation,
  resolveCanonicalNavigationKey,
} from '../src/navigation.ts';
import { EnterpriseRole, ROLE_PERMISSIONS } from '../src/types/enterprise.ts';

function visibleKeys(role: EnterpriseRole): Set<string> {
  return new Set(getVisibleNavigation(ROLE_PERMISSIONS[role], role).map((item) => item.key));
}

function visibleAdminKeys(role: EnterpriseRole): Set<string> {
  return new Set(getVisibleAdminNavigation(ROLE_PERMISSIONS[role], role).map((item) => item.key));
}

test('primary navigation contains the exact 10 simplified business menus and submenus', () => {
  assert.deepEqual(
    PRIMARY_NAVIGATION.map((item) => item.key),
    [
      'home',
      'customers',
      'products',
      'opportunities',
      'requirements-solutions',
      'quotations',
      'inventory',
      'insights',
      'assistant',
      'administration',
    ],
  );
  assert.deepEqual(
    PRIMARY_NAVIGATION.map((item) => item.title),
    [
      'Home',
      'Customers',
      'Products & References',
      'Opportunities',
      'Requirements & Solutions',
      'Quotations',
      'Inventory & Availability',
      'Business Insights',
      'Ask AMU',
      'Administration',
    ],
  );
  assert.deepEqual(
    ADMIN_NAVIGATION.map((item) => item.key),
    ['admin-users', 'admin-audit', 'admin-integrations', 'admin-settings'],
  );
  assert.deepEqual(
    ADMIN_NAVIGATION.map((item) => item.title),
    ['Users & Access', 'Audit Logs', 'Integrations', 'Platform Settings'],
  );

  const byKey = new Map(PRIMARY_NAVIGATION.map((item) => [item.key, item]));
  assert.deepEqual(
    byKey.get('home')?.children?.map((c) => c.title),
    ['Dashboard', 'My Activities'],
  );
  assert.deepEqual(
    byKey.get('customers')?.children?.map((c) => c.title),
    ['Customer Directory', 'New Customer Intake & Leads', 'Retention & Replenishment'],
  );
  assert.deepEqual(
    byKey.get('products')?.children?.map((c) => c.title),
    ['Product Catalogue'],
  );
  assert.deepEqual(
    byKey.get('opportunities')?.children?.map((c) => c.title),
    ['Opportunity Workspace'],
  );
  assert.deepEqual(
    byKey.get('requirements-solutions')?.children?.map((c) => c.title),
    ['RFPs & Customer Requirements', 'Solution Design & Compliance'],
  );
  assert.deepEqual(
    byKey.get('quotations')?.children?.map((c) => c.title),
    ['Quotation Workspace'],
  );
  assert.deepEqual(
    byKey.get('inventory')?.children?.map((c) => c.title),
    ['Inventory Workspace'],
  );
  assert.deepEqual(
    byKey.get('insights')?.children?.map((c) => c.title),
    ['Insights & Reports'],
  );
  assert.equal(byKey.get('assistant')?.children, undefined);
});

test('workspace, submenu, and administration navigation follows existing role permissions', () => {
  const adminKeys = visibleKeys(EnterpriseRole.SYSTEM_ADMIN);
  assert.deepEqual(adminKeys, new Set(PRIMARY_NAVIGATION.map((item) => item.key)));
  assert.deepEqual(
    visibleAdminKeys(EnterpriseRole.SYSTEM_ADMIN),
    new Set(ADMIN_NAVIGATION.map((item) => item.key)),
  );

  const warehouseKeys = visibleKeys(EnterpriseRole.WAREHOUSE_OFFICER);
  assert.ok(warehouseKeys.has('home'));
  assert.ok(warehouseKeys.has('inventory'));
  assert.ok(warehouseKeys.has('products'));
  assert.ok(warehouseKeys.has('requirements-solutions'));
  assert.ok(warehouseKeys.has('assistant'));
  assert.ok(!warehouseKeys.has('opportunities'));
  assert.ok(!warehouseKeys.has('quotations'));
  assert.ok(!warehouseKeys.has('customers'));
  assert.ok(!warehouseKeys.has('administration'));
  assert.ok(visibleAdminKeys(EnterpriseRole.WAREHOUSE_OFFICER).size === 0);

  const auditorKeys = visibleKeys(EnterpriseRole.AUDITOR);
  assert.ok(auditorKeys.has('home'));
  assert.ok(auditorKeys.has('insights'));
  assert.ok(auditorKeys.has('assistant'));
  assert.ok(!auditorKeys.has('opportunities'));
  assert.ok(!auditorKeys.has('quotations'));
  assert.ok(!auditorKeys.has('inventory'));
  assert.ok(visibleAdminKeys(EnterpriseRole.AUDITOR).has('admin-audit'));
});

test('submenu, contextual, and legacy destinations enforce parent-agent and feature permissions', () => {
  const salesRepPermissions = ROLE_PERMISSIONS[EnterpriseRole.SALES_REP];
  assert.equal(canNavigateTo('home-notifications', salesRepPermissions, EnterpriseRole.SALES_REP), true);
  assert.equal(canNavigateTo('sales', salesRepPermissions, EnterpriseRole.SALES_REP), true);
  assert.equal(canNavigateTo('quotations', salesRepPermissions, EnterpriseRole.SALES_REP), true);
  assert.equal(canNavigateTo('quotations-workspace', salesRepPermissions, EnterpriseRole.SALES_REP), true);
  assert.equal(canNavigateTo('quotations-prepare', salesRepPermissions, EnterpriseRole.SALES_REP), true);
  assert.equal(canNavigateTo('quotations-official', salesRepPermissions, EnterpriseRole.SALES_REP), true);
  assert.equal(canNavigateTo('sales-quotations', salesRepPermissions, EnterpriseRole.SALES_REP), true);
  assert.equal(canNavigateTo('opportunities-workspace', salesRepPermissions, EnterpriseRole.SALES_REP), true);
  assert.equal(canNavigateTo('opportunities-discover', salesRepPermissions, EnterpriseRole.SALES_REP), true);
  assert.equal(canNavigateTo('sales-opportunities', salesRepPermissions, EnterpriseRole.SALES_REP), true);
  assert.equal(canNavigateTo('customers-retention', salesRepPermissions, EnterpriseRole.SALES_REP), true);
  assert.equal(canNavigateTo('service-warranty', salesRepPermissions, EnterpriseRole.SALES_REP), false);
  assert.equal(canNavigateTo('hardware-assets', salesRepPermissions, EnterpriseRole.SALES_REP), false);
  assert.equal(canNavigateTo('admin-users', salesRepPermissions, EnterpriseRole.SALES_REP), false);
  assert.equal(canNavigateTo('admin-roles', salesRepPermissions, EnterpriseRole.SALES_REP), false);

  const warehousePermissions = ROLE_PERMISSIONS[EnterpriseRole.WAREHOUSE_OFFICER];
  assert.equal(canNavigateTo('inventory-workspace', warehousePermissions, EnterpriseRole.WAREHOUSE_OFFICER), true);
  assert.equal(canNavigateTo('inventory-risks', warehousePermissions, EnterpriseRole.WAREHOUSE_OFFICER), true);
  assert.equal(canNavigateTo('inventory-health', warehousePermissions, EnterpriseRole.WAREHOUSE_OFFICER), true);
  assert.equal(canNavigateTo('quotations-drafts', warehousePermissions, EnterpriseRole.WAREHOUSE_OFFICER), false);
  assert.equal(canNavigateTo('sales-quotations', warehousePermissions, EnterpriseRole.WAREHOUSE_OFFICER), false);
  assert.equal(canNavigateTo('assistant', warehousePermissions, EnterpriseRole.WAREHOUSE_OFFICER), true);

  // Legacy and retired route resolution into consolidated workspaces
  assert.equal(resolveCanonicalNavigationKey('home-notifications'), 'home-notifications');
  assert.equal(resolveCanonicalNavigationKey('service-warranty'), 'service-warranty');
  assert.equal(resolveCanonicalNavigationKey('customer-360'), 'customers-directory');
  assert.equal(resolveCanonicalNavigationKey('customers-profile'), 'customers-directory');
  assert.equal(resolveCanonicalNavigationKey('customer-retention'), 'customers-retention');
  assert.equal(resolveCanonicalNavigationKey('customers-replenishment'), 'customers-retention');
  assert.equal(resolveCanonicalNavigationKey('product-catalog'), 'products-catalogue');
  assert.equal(resolveCanonicalNavigationKey('products-documents'), 'products-catalogue');
  assert.equal(resolveCanonicalNavigationKey('products-compatibility'), 'products-catalogue');
  assert.equal(resolveCanonicalNavigationKey('knowledge'), 'products-catalogue');
  assert.equal(resolveCanonicalNavigationKey('opportunities-saved'), 'opportunities-workspace');
  assert.equal(resolveCanonicalNavigationKey('requirements-extracted'), 'requirements-rfps');
  assert.equal(resolveCanonicalNavigationKey('requirements-compliance'), 'requirements-solution-design');
  assert.equal(resolveCanonicalNavigationKey('quotations-prepare'), 'quotations-workspace');
  assert.equal(resolveCanonicalNavigationKey('demand-forecast'), 'inventory-workspace');
  assert.equal(resolveCanonicalNavigationKey('insights-sales'), 'insights-reports');
  assert.equal(resolveCanonicalNavigationKey('admin-roles'), 'admin-users');
  assert.equal(getPrimaryNavigationKey('requirements-compliance'), 'requirements-solutions');
  assert.equal(getPrimaryNavigationKey('quotations-followups'), 'quotations');
  assert.equal(getPrimaryNavigationKey('insights-executive'), 'insights');
  assert.equal(getPrimaryNavigationKey('admin-roles'), 'administration');
});

test('AMU group allowedAgents overrides role defaults and isolates AMU Administrator from business workspaces', () => {
  const adminPermissions = ROLE_PERMISSIONS[EnterpriseRole.SYSTEM_ADMIN];
  const adminVisible = new Set(
    getVisibleNavigation(adminPermissions, EnterpriseRole.SYSTEM_ADMIN, []).map((item) => item.key),
  );
  assert.deepEqual(adminVisible, new Set(['home', 'assistant', 'administration']));
  assert.equal(canNavigateTo('sales', adminPermissions, EnterpriseRole.SYSTEM_ADMIN, []), false);
  assert.equal(canNavigateTo('customers', adminPermissions, EnterpriseRole.SYSTEM_ADMIN, []), false);
  assert.equal(canNavigateTo('customers-directory', adminPermissions, EnterpriseRole.SYSTEM_ADMIN, []), false);
  assert.equal(canNavigateTo('products', adminPermissions, EnterpriseRole.SYSTEM_ADMIN, []), false);
  assert.equal(canNavigateTo('opportunities', adminPermissions, EnterpriseRole.SYSTEM_ADMIN, []), false);
  assert.equal(canNavigateTo('requirements-solutions', adminPermissions, EnterpriseRole.SYSTEM_ADMIN, []), false);
  assert.equal(canNavigateTo('quotations', adminPermissions, EnterpriseRole.SYSTEM_ADMIN, []), false);
  assert.equal(canNavigateTo('inventory', adminPermissions, EnterpriseRole.SYSTEM_ADMIN, []), false);
  assert.equal(canNavigateTo('service-warranty', adminPermissions, EnterpriseRole.SYSTEM_ADMIN, []), false);
  assert.equal(canNavigateTo('insights', adminPermissions, EnterpriseRole.SYSTEM_ADMIN, []), false);
  assert.equal(canNavigateTo('executive', adminPermissions, EnterpriseRole.SYSTEM_ADMIN, []), false);
  assert.equal(canNavigateTo('admin-users', adminPermissions, EnterpriseRole.SYSTEM_ADMIN, []), true);
  assert.equal(canNavigateTo('admin-roles', adminPermissions, EnterpriseRole.SYSTEM_ADMIN, []), true);

  const gmPermissions = {
    ...ROLE_PERMISSIONS[EnterpriseRole.EXECUTIVE],
    viewAuditLogs: false,
    manageUsersAndIntegrations: false,
  };
  const gmAgents = ['executive', 'sales', 'product', 'customer'] as const;
  const gmVisible = new Set(
    getVisibleNavigation(gmPermissions, EnterpriseRole.EXECUTIVE, [...gmAgents]).map((item) => item.key),
  );
  assert.ok(gmVisible.has('insights'));
  assert.ok(gmVisible.has('opportunities'));
  assert.ok(gmVisible.has('quotations'));
  assert.ok(gmVisible.has('products'));
  assert.ok(gmVisible.has('customers'));
  assert.ok(gmVisible.has('requirements-solutions'));
  assert.ok(!gmVisible.has('inventory'));
  assert.equal(canNavigateTo('service-warranty', gmPermissions, EnterpriseRole.EXECUTIVE, [...gmAgents]), false);
  assert.ok(!gmVisible.has('administration'));
});
