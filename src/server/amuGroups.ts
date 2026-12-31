import {
  ALL_AGENT_KEYS,
  EnterpriseRole,
  type AgentKey,
  type AmuGroup,
  type RolePermissions,
} from '../types/enterprise.ts';

export const BUILT_IN_AMU_GROUP_IDS = {
  SALES_REP: 'group_sales_rep',
  SALES_MANAGER: 'group_sales_manager',
  GENERAL_MANAGER: 'group_general_manager',
  AMU_ADMIN: 'group_amu_admin',
} as const;

const PERMISSION_KEYS: Array<keyof RolePermissions> = [
  'viewCostsAndMargins',
  'viewCustomerPii',
  'approveQuotations',
  'approvePurchaseOrders',
  'manageInventory',
  'createQuotations',
  'approveOutreach',
  'manageAssetsAndService',
  'manageUsersAndIntegrations',
  'viewAuditLogs',
  'exportReports',
];

function createEmptyPermissions(overrides: Partial<RolePermissions> = {}): RolePermissions {
  return {
    viewCostsAndMargins: false,
    viewCustomerPii: false,
    approveQuotations: false,
    approvePurchaseOrders: false,
    manageInventory: false,
    createQuotations: false,
    approveOutreach: false,
    manageAssetsAndService: false,
    manageUsersAndIntegrations: false,
    viewAuditLogs: false,
    exportReports: false,
    ...overrides,
  };
}

const DEFAULT_BUILT_IN_GROUPS: AmuGroup[] = [
  {
    id: BUILT_IN_AMU_GROUP_IDS.SALES_REP,
    name: 'Sales Representative',
    description:
      'Sales Intelligence, Product & Solution, permitted Customer Intelligence, and supporting sales capabilities without confidential margins or administration.',
    isSystemBuiltIn: true,
    baseRole: EnterpriseRole.SALES_REP,
    allowedAgents: ['sales', 'product', 'customer'],
    allowAllBranches: false,
    permissions: createEmptyPermissions({
      viewCustomerPii: true,
      createQuotations: true,
    }),
    updatedAt: '2026-12-18T00:00:00.000Z',
    updatedByUid: 'system-default',
  },
  {
    id: BUILT_IN_AMU_GROUP_IDS.SALES_MANAGER,
    name: 'Sales Manager',
    description:
      'All Sales Representative capabilities plus sales team performance, broader permitted customer/inventory/asset insights, quotation approvals, and sales reporting.',
    isSystemBuiltIn: true,
    baseRole: EnterpriseRole.SALES_MANAGER,
    allowedAgents: ['sales', 'product', 'customer', 'inventory', 'assets'],
    allowAllBranches: false,
    permissions: createEmptyPermissions({
      viewCostsAndMargins: true,
      viewCustomerPii: true,
      createQuotations: true,
      approveQuotations: true,
      approveOutreach: true,
      manageInventory: true,
      manageAssetsAndService: true,
      exportReports: true,
    }),
    updatedAt: '2026-12-18T00:00:00.000Z',
    updatedByUid: 'system-default',
  },
  {
    id: BUILT_IN_AMU_GROUP_IDS.GENERAL_MANAGER,
    name: 'General Manager',
    description:
      'Executive Intelligence alongside company-wide authorized sales performance and approved sales & customer insights.',
    isSystemBuiltIn: true,
    baseRole: EnterpriseRole.EXECUTIVE,
    allowedAgents: ['executive', 'sales', 'product', 'customer', 'assets'],
    allowAllBranches: true,
    permissions: createEmptyPermissions({
      viewCostsAndMargins: true,
      viewCustomerPii: true,
      createQuotations: true,
      approveQuotations: true,
      approveOutreach: true,
      manageInventory: true,
      manageAssetsAndService: true,
      exportReports: true,
    }),
    updatedAt: '2026-12-18T00:00:00.000Z',
    updatedByUid: 'system-default',
  },
  {
    id: BUILT_IN_AMU_GROUP_IDS.AMU_ADMIN,
    name: 'Platform Administrator',
    description:
      'Full system administration and commercial workspace access across all departments, assistants, permissions, integrations, and audit logs.',
    isSystemBuiltIn: true,
    baseRole: EnterpriseRole.SYSTEM_ADMIN,
    allowedAgents: [...ALL_AGENT_KEYS],
    allowAllBranches: true,
    permissions: createEmptyPermissions({
      viewCostsAndMargins: true,
      viewCustomerPii: true,
      approveQuotations: true,
      approvePurchaseOrders: true,
      manageInventory: true,
      createQuotations: true,
      approveOutreach: true,
      manageAssetsAndService: true,
      manageUsersAndIntegrations: true,
      viewAuditLogs: true,
      exportReports: true,
    }),
    updatedAt: '2026-12-18T00:00:00.000Z',
    updatedByUid: 'system-default',
  },
];

export function cloneAmuGroup(group: AmuGroup): AmuGroup {
  return {
    ...group,
    allowedAgents: [...group.allowedAgents],
    permissions: { ...group.permissions },
  };
}

export function getDefaultBuiltInAmuGroups(): AmuGroup[] {
  return DEFAULT_BUILT_IN_GROUPS.map(cloneAmuGroup);
}

const ROLE_PRECEDENCE: EnterpriseRole[] = [
  EnterpriseRole.SYSTEM_ADMIN,
  EnterpriseRole.EXECUTIVE,
  EnterpriseRole.SALES_MANAGER,
  EnterpriseRole.FINANCE_OFFICER,
  EnterpriseRole.INVENTORY_MANAGER,
  EnterpriseRole.PROCUREMENT_OFFICER,
  EnterpriseRole.ASSET_MANAGER,
  EnterpriseRole.CRM_MANAGER,
  EnterpriseRole.SALES_REP,
  EnterpriseRole.WAREHOUSE_OFFICER,
  EnterpriseRole.SERVICE_TECH,
  EnterpriseRole.AUDITOR,
];

export function resolvePrimaryRoleForGroups(
  groups: AmuGroup[],
  fallbackRole: EnterpriseRole,
): EnterpriseRole {
  if (groups.length === 0) return fallbackRole;
  const set = new Set(groups.map((g) => g.baseRole));
  for (const r of ROLE_PRECEDENCE) {
    if (set.has(r)) return r;
  }
  return fallbackRole;
}

export function resolveEffectiveAccessFromGroups(params: {
  groups: AmuGroup[];
  fallbackRole: EnterpriseRole;
}): {
  role: EnterpriseRole;
  allowedAgents: AgentKey[];
  permissions: RolePermissions;
  allowAllBranches: boolean;
  groupIds: string[];
  groupNames: string[];
} {
  const { groups, fallbackRole } = params;
  const agentSet = new Set<AgentKey>();
  const perms = createEmptyPermissions();
  let allowAllBranches = false;

  for (const g of groups) {
    for (const a of g.allowedAgents) {
      if (ALL_AGENT_KEYS.includes(a)) {
        agentSet.add(a);
      }
    }
    for (const pKey of PERMISSION_KEYS) {
      if (g.permissions[pKey]) {
        perms[pKey] = true;
      }
    }
    if (g.allowAllBranches) {
      allowAllBranches = true;
    }
  }

  const orderedAgents = ALL_AGENT_KEYS.filter((k) => agentSet.has(k));
  return {
    role: resolvePrimaryRoleForGroups(groups, fallbackRole),
    allowedAgents: orderedAgents,
    permissions: perms,
    allowAllBranches,
    groupIds: groups.map((g) => g.id),
    groupNames: groups.map((g) => g.name),
  };
}

export function sanitizeGroupSlugId(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return `group_${slug || 'custom'}`;
}

export function normalizeAndValidateAmuGroup(input: {
  id?: string;
  name: unknown;
  description: unknown;
  baseRole: unknown;
  allowedAgents: unknown;
  permissions: unknown;
  allowAllBranches?: unknown;
  existing?: AmuGroup | null;
  actorUid: string;
}): AmuGroup {
  if (typeof input.name !== 'string' || input.name.trim().length < 2 || input.name.trim().length > 80) {
    throw new Error('Group name must be between 2 and 80 characters.');
  }
  const cleanName = input.name.trim();
  const cleanDesc =
    typeof input.description === 'string' && input.description.trim()
      ? input.description.trim().slice(0, 400)
      : 'Custom access group.';

  const resolvedBaseRole: EnterpriseRole =
    typeof input.baseRole === 'string' &&
    Object.values(EnterpriseRole).includes(input.baseRole as EnterpriseRole)
      ? (input.baseRole as EnterpriseRole)
      : input.existing?.baseRole ?? EnterpriseRole.AUDITOR;

  if (!Array.isArray(input.allowedAgents)) {
    throw new Error('allowedAgents must be an array of assistant keys.');
  }
  const cleanAgents: AgentKey[] = [];
  for (const raw of input.allowedAgents) {
    if (typeof raw !== 'string' || !ALL_AGENT_KEYS.includes(raw as AgentKey)) {
      throw new Error(`Invalid agent key '${String(raw)}' in allowedAgents.`);
    }
    if (!cleanAgents.includes(raw as AgentKey)) {
      cleanAgents.push(raw as AgentKey);
    }
  }
  const orderedAgents = ALL_AGENT_KEYS.filter((k) => cleanAgents.includes(k));

  if (typeof input.permissions !== 'object' || input.permissions === null || Array.isArray(input.permissions)) {
    throw new Error('permissions must be an object.');
  }
  const rawPerms = input.permissions as Record<string, unknown>;
  const perms = createEmptyPermissions();
  for (const key of PERMISSION_KEYS) {
    if (key in rawPerms) {
      if (typeof rawPerms[key] !== 'boolean') {
        throw new Error(`Permission '${key}' must be a boolean.`);
      }
      perms[key] = rawPerms[key] as boolean;
    } else if (input.existing) {
      perms[key] = input.existing.permissions[key];
    }
  }

  const groupId = input.existing?.id || (input.id ? input.id.trim() : sanitizeGroupSlugId(cleanName));
  if (!/^[a-z0-9_]{3,64}$/.test(groupId)) {
    throw new Error('Group ID must contain 3-64 lowercase alphanumeric or underscore characters.');
  }

  return {
    id: groupId,
    name: cleanName,
    description: cleanDesc,
    isSystemBuiltIn: input.existing?.isSystemBuiltIn ?? false,
    baseRole: resolvedBaseRole,
    allowedAgents: orderedAgents,
    permissions: perms,
    allowAllBranches:
      typeof input.allowAllBranches === 'boolean'
        ? input.allowAllBranches
        : input.existing?.allowAllBranches ?? false,
    updatedAt: new Date().toISOString(),
    updatedByUid: input.actorUid,
  };
}
