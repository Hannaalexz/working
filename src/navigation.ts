import {
  Activity,
  BarChart3,
  Boxes,
  CheckSquare,
  ClipboardCheck,
  FileSpreadsheet,
  FileText,
  Home,
  Layers,
  LayoutDashboard,
  Lightbulb,
  Package,
  Settings,
  Sparkles,
  UserPlus,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { EnterpriseRole, type AgentKey, type RolePermissions } from './types/enterprise.ts';

export type { AgentKey };

/**
 * The 10 simplified business-centered main navigation destinations.
 * Notifications live in the global header bell; Roles & Permissions live inside Users & Access.
 */
export type PrimaryNavigationKey =
  | 'home'
  | 'customers'
  | 'products'
  | 'opportunities'
  | 'requirements-solutions'
  | 'quotations'
  | 'inventory'
  | 'insights'
  | 'assistant'
  | 'administration';

export type HomeSubKey = 'home-dashboard' | 'home-activities';

export type CustomersSubKey =
  | 'customers-directory'
  | 'customers-intake'
  | 'customers-retention';

export type ProductsSubKey = 'products-catalogue';

export type OpportunitiesSubKey = 'opportunities-workspace';

export type RequirementsSubKey =
  | 'requirements-rfps'
  | 'requirements-solution-design';

export type QuotationsSubKey = 'quotations-workspace';

export type InventorySubKey = 'inventory-workspace';

export type InsightsSubKey = 'insights-reports';

export type AdminNavigationKey =
  | 'admin-users'
  | 'admin-audit'
  | 'admin-integrations'
  | 'admin-settings';

export type SubNavigationKey =
  | HomeSubKey
  | CustomersSubKey
  | ProductsSubKey
  | OpportunitiesSubKey
  | RequirementsSubKey
  | QuotationsSubKey
  | InventorySubKey
  | InsightsSubKey
  | AdminNavigationKey;

/**
 * Includes main menus, consolidated submenus, and legacy/contextual routes so
 * deep links, notification bell actions, and permission checks continue working seamlessly.
 */
export type NavigationKey =
  | PrimaryNavigationKey
  | SubNavigationKey
  // Contextual / retired submenu keys kept valid for deep links & backward compatibility
  | 'home-notifications'
  | 'customers-profile'
  | 'customers-replenishment'
  | 'products-specs'
  | 'products-documents'
  | 'products-compatibility'
  | 'opportunities-discover'
  | 'opportunities-pipeline'
  | 'opportunities-saved'
  | 'opportunities-followups'
  | 'requirements-extracted'
  | 'requirements-matching'
  | 'requirements-solution-builder'
  | 'requirements-compliance'
  | 'quotations-prepare'
  | 'quotations-drafts'
  | 'quotations-official'
  | 'quotations-followups'
  | 'inventory-availability'
  | 'inventory-warehouse'
  | 'inventory-risks'
  | 'inventory-forecast'
  | 'insights-sales'
  | 'insights-customers'
  | 'insights-products'
  | 'insights-inventory'
  | 'insights-executive'
  | 'admin-roles'
  | 'service-warranty'
  | 'sales'
  | 'product'
  | 'customer'
  | 'assets'
  | 'executive'
  | 'knowledge'
  | 'sales-performance'
  | 'sales-opportunities'
  | 'sales-quotations'
  | 'product-catalog'
  | 'solution-builder'
  | 'customer-360'
  | 'customer-intakes'
  | 'customer-retention'
  | 'customer-replenishment'
  | 'demand-forecast'
  | 'inventory-health'
  | 'hardware-assets'
  | 'warranty-lifecycle'
  | 'service-history'
  | 'executive-overview'
  | 'executive-reports';

export interface SubNavigationItem {
  key: NavigationKey;
  title: string;
  icon: LucideIcon;
  agent?: AgentKey;
  anyAgents?: AgentKey[];
  permission?: keyof RolePermissions;
  anyPermissions?: Array<keyof RolePermissions>;
  role?: EnterpriseRole;
}

export interface NavigationItem {
  key: PrimaryNavigationKey;
  title: string;
  icon: LucideIcon;
  agent?: AgentKey;
  anyAgents?: AgentKey[];
  permission?: keyof RolePermissions;
  anyPermissions?: Array<keyof RolePermissions>;
  role?: EnterpriseRole;
  children?: SubNavigationItem[];
}

export const AGENT_KEYS: AgentKey[] = [
  'sales',
  'product',
  'customer',
  'inventory',
  'assets',
  'executive',
];

export const ADMIN_NAVIGATION: SubNavigationItem[] = [
  {
    key: 'admin-users',
    title: 'Users & Access',
    icon: Users,
    permission: 'manageUsersAndIntegrations',
  },
  { key: 'admin-audit', title: 'Audit Logs', icon: Activity, permission: 'viewAuditLogs' },
  {
    key: 'admin-integrations',
    title: 'Integrations',
    icon: Settings,
    permission: 'manageUsersAndIntegrations',
  },
  {
    key: 'admin-settings',
    title: 'Platform Settings',
    icon: Settings,
    permission: 'manageUsersAndIntegrations',
  },
];

export const PRIMARY_NAVIGATION: NavigationItem[] = [
  {
    key: 'home',
    title: 'Home',
    icon: Home,
    children: [
      { key: 'home-dashboard', title: 'Dashboard', icon: LayoutDashboard },
      { key: 'home-activities', title: 'My Activities', icon: CheckSquare },
    ],
  },
  {
    key: 'customers',
    title: 'Customers',
    icon: Users,
    agent: 'customer',
    permission: 'viewCustomerPii',
    children: [
      { key: 'customers-directory', title: 'Customer Directory', icon: Users },
      {
        key: 'customers-intake',
        title: 'New Customer Intake & Leads',
        icon: UserPlus,
      },
      {
        key: 'customers-retention',
        title: 'Retention & Replenishment',
        icon: Activity,
      },
    ],
  },
  {
    key: 'products',
    title: 'Products & References',
    icon: Package,
    agent: 'product',
    children: [
      { key: 'products-catalogue', title: 'Product Catalogue', icon: Package },
    ],
  },
  {
    key: 'opportunities',
    title: 'Opportunities',
    icon: Lightbulb,
    agent: 'sales',
    permission: 'viewCustomerPii',
    children: [
      { key: 'opportunities-workspace', title: 'Opportunity Workspace', icon: Lightbulb },
    ],
  },
  {
    key: 'requirements-solutions',
    title: 'Requirements & Solutions',
    icon: Layers,
    anyAgents: ['product', 'customer', 'sales'],
    children: [
      {
        key: 'requirements-rfps',
        title: 'RFPs & Customer Requirements',
        icon: FileText,
      },
      {
        key: 'requirements-solution-design',
        title: 'Solution Design & Compliance',
        icon: ClipboardCheck,
      },
    ],
  },
  {
    key: 'quotations',
    title: 'Quotations',
    icon: FileSpreadsheet,
    agent: 'sales',
    anyPermissions: ['createQuotations', 'approveQuotations'],
    children: [
      { key: 'quotations-workspace', title: 'Quotation Workspace', icon: FileSpreadsheet },
    ],
  },
  {
    key: 'inventory',
    title: 'Inventory & Availability',
    icon: Boxes,
    agent: 'inventory',
    anyPermissions: [
      'manageInventory',
      'approvePurchaseOrders',
      'createQuotations',
      'approveQuotations',
    ],
    children: [
      { key: 'inventory-workspace', title: 'Inventory Workspace', icon: Boxes },
    ],
  },
  {
    key: 'insights',
    title: 'Business Insights',
    icon: BarChart3,
    agent: 'executive',
    children: [
      { key: 'insights-reports', title: 'Insights & Reports', icon: BarChart3 },
    ],
  },
  {
    key: 'assistant',
    title: 'Ask AMU',
    icon: Sparkles,
  },
  {
    key: 'administration',
    title: 'Administration',
    icon: Settings,
    anyPermissions: ['manageUsersAndIntegrations', 'viewAuditLogs'],
    children: ADMIN_NAVIGATION,
  },
];

const AGENT_ACCESS_RULES: Record<
  AgentKey,
  {
    permission?: keyof RolePermissions;
    anyPermissions?: Array<keyof RolePermissions>;
  }
> = {
  sales: { anyPermissions: ['viewCustomerPii', 'createQuotations', 'approveQuotations'] },
  product: {},
  customer: { permission: 'viewCustomerPii' },
  inventory: {
    anyPermissions: [
      'manageInventory',
      'approvePurchaseOrders',
      'createQuotations',
      'approveQuotations',
    ],
  },
  assets: { permission: 'manageAssetsAndService' },
  executive: {},
};

const CHILD_TO_PARENT = new Map<NavigationKey, PrimaryNavigationKey>();
const ITEM_TITLE_MAP = new Map<NavigationKey, string>();

for (const primary of PRIMARY_NAVIGATION) {
  ITEM_TITLE_MAP.set(primary.key, primary.title);
  if (primary.children) {
    for (const child of primary.children) {
      CHILD_TO_PARENT.set(child.key, primary.key);
      ITEM_TITLE_MAP.set(child.key, child.title);
    }
  }
}

const LEGACY_TO_CANONICAL: Partial<Record<NavigationKey, NavigationKey>> = {
  // Home
  'home-notifications': 'home-notifications',
  // Customers
  customer: 'customers-directory',
  'customers-profile': 'customers-directory',
  'customer-360': 'customers-directory',
  'customer-intakes': 'customers-intake',
  'customer-retention': 'customers-retention',
  'customers-replenishment': 'customers-retention',
  'customer-replenishment': 'customers-retention',
  // Products & References
  product: 'products-catalogue',
  'product-catalog': 'products-catalogue',
  'products-specs': 'products-catalogue',
  'products-documents': 'products-catalogue',
  'products-compatibility': 'products-catalogue',
  knowledge: 'products-catalogue',
  // Opportunities
  'sales-opportunities': 'opportunities-workspace',
  'opportunities-discover': 'opportunities-workspace',
  'opportunities-pipeline': 'opportunities-workspace',
  'opportunities-saved': 'opportunities-workspace',
  'opportunities-followups': 'opportunities-workspace',
  // Requirements & Solutions
  'requirements-extracted': 'requirements-rfps',
  'requirements-matching': 'requirements-solution-design',
  'requirements-solution-builder': 'requirements-solution-design',
  'requirements-compliance': 'requirements-solution-design',
  'solution-builder': 'requirements-solution-design',
  // Quotations
  'sales-quotations': 'quotations-workspace',
  'quotations-prepare': 'quotations-workspace',
  'quotations-drafts': 'quotations-workspace',
  'quotations-official': 'quotations-workspace',
  'quotations-followups': 'quotations-workspace',
  // Inventory
  'inventory-availability': 'inventory-workspace',
  'inventory-warehouse': 'inventory-workspace',
  'inventory-risks': 'inventory-workspace',
  'inventory-forecast': 'inventory-workspace',
  'demand-forecast': 'inventory-workspace',
  'inventory-health': 'inventory-workspace',
  // Business Insights
  sales: 'insights-reports',
  'sales-performance': 'insights-reports',
  'insights-sales': 'insights-reports',
  'insights-customers': 'insights-reports',
  'insights-products': 'insights-reports',
  'insights-inventory': 'insights-reports',
  'insights-executive': 'insights-reports',
  executive: 'insights-reports',
  'executive-overview': 'insights-reports',
  'executive-reports': 'insights-reports',
  // Administration
  'admin-roles': 'admin-users',
  // Contextual Service & Warranty
  assets: 'service-warranty',
  'hardware-assets': 'service-warranty',
  'warranty-lifecycle': 'service-warranty',
  'service-history': 'service-warranty',
};

const CONTEXTUAL_TITLES: Partial<Record<NavigationKey, string>> = {
  'home-notifications': 'Notifications',
  'service-warranty': 'Service & Warranty',
  'hardware-assets': 'Installed Equipment',
  'warranty-lifecycle': 'Warranty & Lifecycle',
  'service-history': 'Service History',
  'executive-reports': 'Reports & Exports',
};

const ADMIN_DETAIL_KEYS = new Set<NavigationKey>(ADMIN_NAVIGATION.map((item) => item.key));

function canAccessAgent(
  agent: AgentKey,
  permissions: RolePermissions,
  allowedAgents?: AgentKey[],
): boolean {
  if (Array.isArray(allowedAgents)) {
    return allowedAgents.includes(agent);
  }
  const rule = AGENT_ACCESS_RULES[agent];
  if (rule.permission && !permissions[rule.permission]) return false;
  return !rule.anyPermissions || rule.anyPermissions.some((permission) => permissions[permission]);
}

function itemIsVisible(
  item: Pick<NavigationItem, 'role' | 'agent' | 'anyAgents' | 'permission' | 'anyPermissions'>,
  permissions: RolePermissions,
  role: EnterpriseRole,
  allowedAgents?: AgentKey[],
): boolean {
  if (item.role && item.role !== role) return false;
  if (item.agent) {
    if (!canAccessAgent(item.agent, permissions, allowedAgents)) return false;
  }
  if (item.anyAgents) {
    if (!item.anyAgents.some((agent) => canAccessAgent(agent, permissions, allowedAgents))) {
      return false;
    }
  }
  if (item.permission && !permissions[item.permission]) return false;
  return !item.anyPermissions || item.anyPermissions.some((permission) => permissions[permission]);
}

export function getVisibleNavigation(
  permissions: RolePermissions,
  role: EnterpriseRole,
  allowedAgents?: AgentKey[],
): NavigationItem[] {
  return PRIMARY_NAVIGATION.filter((item) =>
    itemIsVisible(item, permissions, role, allowedAgents),
  ).map((item) => ({
    ...item,
    ...(item.children
      ? {
          children: item.children.filter((child) =>
            itemIsVisible(child, permissions, role, allowedAgents),
          ),
        }
      : {}),
  }));
}

export function getVisibleAdminNavigation(
  permissions: RolePermissions,
  role: EnterpriseRole,
): SubNavigationItem[] {
  return ADMIN_NAVIGATION.filter((item) => itemIsVisible(item, permissions, role));
}

export function getPrimaryNavigationKey(key: NavigationKey): PrimaryNavigationKey {
  if (PRIMARY_NAVIGATION.some((item) => item.key === key)) return key as PrimaryNavigationKey;
  const directParent = CHILD_TO_PARENT.get(key);
  if (directParent) return directParent;
  const canonical = LEGACY_TO_CANONICAL[key];
  if (canonical) {
    if (PRIMARY_NAVIGATION.some((item) => item.key === canonical)) {
      return canonical as PrimaryNavigationKey;
    }
    const mappedParent = CHILD_TO_PARENT.get(canonical);
    if (mappedParent) return mappedParent;
  }
  if (key === 'home-notifications') return 'home';
  if (ADMIN_DETAIL_KEYS.has(key) || key === 'admin-roles') return 'administration';
  if (key === 'service-warranty') return 'customers';
  return 'home';
}

export function getNavigationTitle(key: NavigationKey): string {
  const direct = ITEM_TITLE_MAP.get(key);
  if (direct) return direct;
  const ctx = CONTEXTUAL_TITLES[key];
  if (ctx) return ctx;
  const canonical = LEGACY_TO_CANONICAL[key];
  if (canonical && ITEM_TITLE_MAP.has(canonical)) {
    return ITEM_TITLE_MAP.get(canonical)!;
  }
  return 'Dashboard';
}

/**
 * Resolves any legacy or retired submenu key into its consolidated business workspace route.
 * Contextual service-warranty and header notifications remain directly addressable.
 */
export function resolveCanonicalNavigationKey(key: NavigationKey): NavigationKey {
  if (key === 'service-warranty' || key === 'home-notifications') return key;
  if (ADMIN_DETAIL_KEYS.has(key)) return key;
  if (ITEM_TITLE_MAP.has(key)) return key;
  return LEGACY_TO_CANONICAL[key] ?? 'home';
}

export function canNavigateTo(
  key: NavigationKey,
  permissions: RolePermissions,
  role: EnterpriseRole,
  allowedAgents?: AgentKey[],
): boolean {
  if (
    key === 'home' ||
    key === 'home-dashboard' ||
    key === 'home-activities' ||
    key === 'home-notifications' ||
    key === 'assistant' ||
    key === 'knowledge'
  ) {
    return true;
  }

  const primaryItem = PRIMARY_NAVIGATION.find((item) => item.key === key);
  if (primaryItem) return itemIsVisible(primaryItem, permissions, role, allowedAgents);

  const adminItem = ADMIN_NAVIGATION.find((item) => item.key === key);
  if (adminItem) return itemIsVisible(adminItem, permissions, role);

  // Retired admin-roles merges into Users & Access (requires manageUsersAndIntegrations)
  if (key === 'admin-roles') {
    return Boolean(permissions.manageUsersAndIntegrations);
  }

  // Check visible submenu items against both parent main menu and submenu's own rules
  const parentKey = CHILD_TO_PARENT.get(key);
  if (parentKey) {
    const parentItem = PRIMARY_NAVIGATION.find((item) => item.key === parentKey);
    const childItem = parentItem?.children?.find((child) => child.key === key);
    if (!parentItem || !childItem) return false;
    return (
      itemIsVisible(parentItem, permissions, role, allowedAgents) &&
      itemIsVisible(childItem, permissions, role, allowedAgents)
    );
  }

  // Contextual Service & Warranty route (accessible from Customers/Home/Insights)
  if (
    key === 'service-warranty' ||
    key === 'hardware-assets' ||
    key === 'warranty-lifecycle' ||
    key === 'service-history'
  ) {
    return (
      canAccessAgent('assets', permissions, allowedAgents) &&
      Boolean(permissions.manageAssetsAndService)
    );
  }

  // Legacy agent keys map straight to internal 6-agent authorization rules
  if ((AGENT_KEYS as string[]).includes(key)) {
    return canAccessAgent(key as AgentKey, permissions, allowedAgents);
  }

  // Legacy/retired detail routes retain exact parent-agent + feature permission checks
  switch (key) {
    case 'sales-performance':
    case 'insights-sales':
      return canAccessAgent('sales', permissions, allowedAgents) || canAccessAgent('executive', permissions, allowedAgents);
    case 'sales-opportunities':
    case 'opportunities-discover':
    case 'opportunities-pipeline':
    case 'opportunities-saved':
    case 'opportunities-followups':
      return canAccessAgent('sales', permissions, allowedAgents) && Boolean(permissions.viewCustomerPii);
    case 'sales-quotations':
    case 'quotations-prepare':
    case 'quotations-drafts':
    case 'quotations-official':
    case 'quotations-followups':
      return (
        canAccessAgent('sales', permissions, allowedAgents) &&
        Boolean(permissions.createQuotations || permissions.approveQuotations)
      );
    case 'product-catalog':
    case 'products-specs':
    case 'products-documents':
    case 'products-compatibility':
      return canAccessAgent('product', permissions, allowedAgents);
    case 'solution-builder':
    case 'requirements-extracted':
    case 'requirements-matching':
    case 'requirements-solution-builder':
    case 'requirements-compliance':
      return ['product', 'customer', 'sales'].some((agent) =>
        canAccessAgent(agent as AgentKey, permissions, allowedAgents),
      );
    case 'customer-360':
    case 'customers-profile':
    case 'customer-intakes':
    case 'customer-retention':
    case 'customer-replenishment':
    case 'customers-replenishment':
      return canAccessAgent('customer', permissions, allowedAgents) && Boolean(permissions.viewCustomerPii);
    case 'demand-forecast':
    case 'inventory-health':
    case 'inventory-availability':
    case 'inventory-warehouse':
    case 'inventory-risks':
    case 'inventory-forecast':
      return canAccessAgent('inventory', permissions, allowedAgents);
    case 'executive-overview':
    case 'insights-customers':
    case 'insights-products':
    case 'insights-inventory':
    case 'insights-executive':
      return canAccessAgent('executive', permissions, allowedAgents);
    case 'executive-reports':
      return canAccessAgent('executive', permissions, allowedAgents) && Boolean(permissions.exportReports);
    default:
      return false;
  }
}
