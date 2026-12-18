import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ADMIN_NAVIGATION,
  PRIMARY_NAVIGATION,
  canNavigateTo,
  getVisibleAdminNavigation,
  getVisibleNavigation,
} from '../src/navigation.ts';
import { EnterpriseRole, ROLE_PERMISSIONS } from '../src/types/enterprise.ts';

function visibleKeys(role: EnterpriseRole): Set<string> {
  return new Set(getVisibleNavigation(ROLE_PERMISSIONS[role], role).map((item) => item.key));
}

function visibleAdminKeys(role: EnterpriseRole): Set<string> {
  return new Set(getVisibleAdminNavigation(ROLE_PERMISSIONS[role], role).map((item) => item.key));
}

test('primary navigation contains the command center and six business agents', () => {
  assert.deepEqual(
    PRIMARY_NAVIGATION.map((item) => item.key),
    ['home', 'sales', 'product', 'customer', 'inventory', 'assets', 'executive', 'administration'],
  );
  assert.deepEqual(
    ADMIN_NAVIGATION.map((item) => item.key),
    ['admin-users', 'admin-roles', 'admin-audit', 'admin-integrations', 'admin-settings'],
  );
});

test('agent and administration navigation follows existing role permissions', () => {
  const adminKeys = visibleKeys(EnterpriseRole.SYSTEM_ADMIN);
  assert.deepEqual(adminKeys, new Set(PRIMARY_NAVIGATION.map((item) => item.key)));
  assert.deepEqual(
    visibleAdminKeys(EnterpriseRole.SYSTEM_ADMIN),
    new Set(ADMIN_NAVIGATION.map((item) => item.key)),
  );

  const warehouseKeys = visibleKeys(EnterpriseRole.WAREHOUSE_OFFICER);
  assert.ok(warehouseKeys.has('home'));
  assert.ok(warehouseKeys.has('inventory'));
  assert.ok(warehouseKeys.has('product'));
  assert.ok(!warehouseKeys.has('sales'));
  assert.ok(!warehouseKeys.has('customer'));
  assert.ok(!warehouseKeys.has('assets'));
  assert.ok(!warehouseKeys.has('administration'));
  assert.ok(visibleAdminKeys(EnterpriseRole.WAREHOUSE_OFFICER).size === 0);

  const auditorKeys = visibleKeys(EnterpriseRole.AUDITOR);
  assert.ok(auditorKeys.has('home'));
  assert.ok(auditorKeys.has('executive'));
  assert.ok(!auditorKeys.has('sales'));
  assert.ok(!auditorKeys.has('inventory'));
  assert.ok(visibleAdminKeys(EnterpriseRole.AUDITOR).has('admin-audit'));
});

test('detail destinations enforce parent-agent and feature permissions', () => {
  const salesRepPermissions = ROLE_PERMISSIONS[EnterpriseRole.SALES_REP];
  assert.equal(canNavigateTo('sales', salesRepPermissions, EnterpriseRole.SALES_REP), true);
  assert.equal(canNavigateTo('sales-quotations', salesRepPermissions, EnterpriseRole.SALES_REP), true);
  assert.equal(canNavigateTo('sales-opportunities', salesRepPermissions, EnterpriseRole.SALES_REP), true);
  assert.equal(canNavigateTo('hardware-assets', salesRepPermissions, EnterpriseRole.SALES_REP), false);
  assert.equal(canNavigateTo('admin-users', salesRepPermissions, EnterpriseRole.SALES_REP), false);

  const warehousePermissions = ROLE_PERMISSIONS[EnterpriseRole.WAREHOUSE_OFFICER];
  assert.equal(canNavigateTo('inventory-health', warehousePermissions, EnterpriseRole.WAREHOUSE_OFFICER), true);
  assert.equal(canNavigateTo('sales-quotations', warehousePermissions, EnterpriseRole.WAREHOUSE_OFFICER), false);
  assert.equal(canNavigateTo('assistant', warehousePermissions, EnterpriseRole.WAREHOUSE_OFFICER), true);
});

test('AMU group allowedAgents overrides role defaults and isolates AMU Administrator from business agents', () => {
  const adminPermissions = ROLE_PERMISSIONS[EnterpriseRole.SYSTEM_ADMIN];
  const adminVisible = new Set(
    getVisibleNavigation(adminPermissions, EnterpriseRole.SYSTEM_ADMIN, []).map((item) => item.key),
  );
  assert.deepEqual(adminVisible, new Set(['home', 'administration']));
  assert.equal(canNavigateTo('sales', adminPermissions, EnterpriseRole.SYSTEM_ADMIN, []), false);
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
  assert.ok(gmVisible.has('executive'));
  assert.ok(gmVisible.has('sales'));
  assert.ok(gmVisible.has('product'));
  assert.ok(gmVisible.has('customer'));
  assert.ok(!gmVisible.has('inventory'));
  assert.ok(!gmVisible.has('assets'));
  assert.ok(!gmVisible.has('administration'));
});
