import assert from 'node:assert/strict';
import test from 'node:test';
import { canNavigateTo, getVisibleNavigation, NAVIGATION_GROUPS } from '../src/navigation.ts';
import { EnterpriseRole, ROLE_PERMISSIONS } from '../src/types/enterprise.ts';

function visibleKeys(role: EnterpriseRole): Set<string> {
  return new Set(
    getVisibleNavigation(ROLE_PERMISSIONS[role], role).flatMap((group) =>
      group.items.map((item) => item.key),
    ),
  );
}

test('enterprise navigation has the six requested groups and maps unsupported market intelligence explicitly', () => {
  assert.deepEqual(
    NAVIGATION_GROUPS.map((group) => group.label),
    [
      'Command Center',
      'Sales & Supply Chain',
      'Customer Lifecycle',
      'Fleet & Field Service',
      'Business Intelligence',
      'Administration',
    ],
  );
  const marketItem = NAVIGATION_GROUPS.flatMap((group) => group.items).find(
    (item) => item.key === 'market',
  );
  assert.equal(marketItem?.available, false);
  assert.match(marketItem?.unavailableReason ?? '', /No market-data capability/);
  assert.equal(
    canNavigateTo('market', ROLE_PERMISSIONS[EnterpriseRole.SYSTEM_ADMIN], EnterpriseRole.SYSTEM_ADMIN),
    false,
  );
});

test('navigation visibility follows server-resolved permissions and system-admin route restrictions', () => {
  const adminKeys = visibleKeys(EnterpriseRole.SYSTEM_ADMIN);
  assert.ok(adminKeys.has('users'));
  assert.ok(adminKeys.has('integrations'));
  assert.ok(adminKeys.has('audit'));
  assert.ok(adminKeys.has('opportunities'));

  const warehouseKeys = visibleKeys(EnterpriseRole.WAREHOUSE_OFFICER);
  assert.ok(warehouseKeys.has('inventory'));
  assert.ok(warehouseKeys.has('reports'));
  assert.ok(warehouseKeys.has('customers'));
  assert.ok(warehouseKeys.has('assets'));
  assert.ok(!warehouseKeys.has('users'));
  assert.ok(!warehouseKeys.has('integrations'));
  assert.ok(!warehouseKeys.has('audit'));
  assert.equal(
    canNavigateTo('audit', ROLE_PERMISSIONS[EnterpriseRole.WAREHOUSE_OFFICER], EnterpriseRole.WAREHOUSE_OFFICER),
    false,
  );

  const financeKeys = visibleKeys(EnterpriseRole.FINANCE_OFFICER);
  assert.ok(financeKeys.has('forecasting'));
  assert.ok(financeKeys.has('sales'));
});
