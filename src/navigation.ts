import {
  Activity,
  BarChart3,
  Boxes,
  CheckSquare,
  ClipboardCheck,
  FileSpreadsheet,
  FileText,
  Globe,
  Home,
  Layers,
  Lightbulb,
  Package,
  Settings,
  Sparkles,
  UserPlus,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { EnterpriseRole, type AgentKey, type RolePermissions } from './types/enterprise.ts';

export type { AgentKey };

/**
 * The 11 simplified business-centered main navigation destinations.
 * Only Customers, Requirements & Solutions, and Administration remain expandable.
 * Notifications live in the global header bell; Roles & Permissions live inside Users & Access.
 */
export type PrimaryNavigationKey =
  | 'home'
  | 'home-activities'
  | 'customers'
  | 'products'
  | 'opportunities'
  | 'requirements-solutions'
  | 'quotations'
  | 'inventory'
  | 'insights'
  | 'assistant'
  | 'settings'
  | 'administration';

export type CustomersSubKey =
  | 'customers-directory'
  | 'customers-intake'
  | 'customers-retention';

export type RequirementsSubKey =
  | 'requirements-rfps'
  | 'requirements-rfp-solutions'
  | 'requirements-tender-solutions'
  | 'requirements-rfq-solutions';

export type AdminNavigationKey =
  | 'admin-users'
  | 'admin-audit'
  | 'admin-integrations'
  | 'admin-settings';

export type SubNavigationKey =
  | CustomersSubKey
  | RequirementsSubKey
  | AdminNavigationKey;

/**
 * Includes main menus, consolidated submenus, and legacy/contextual routes so
 * deep links, notification bell actions, and permission checks continue working seamlessly.
 */
export type NavigationKey =
  | PrimaryNavigationKey
  | SubNavigationKey
  // Contextual / retired submenu keys kept valid for deep links & backward compatibility
  | 'home-dashboard'
  | 'home-notifications'
  | 'products-catalogue'
  | 'opportunities-workspace'
  | 'quotations-workspace'
  | 'inventory-workspace'
  | 'insights-reports'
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
  | 'requirements-solution-design'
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
  },
  {
    key: 'home-activities',
    title: 'My Activities',
    icon: CheckSquare,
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
        title: 'Add Customers',
        icon: UserPlus,
      },
      {
        key: 'customers-retention',
        title: 'Customer Follow-ups',
        icon: Activity,
      },
      {
        key: 'service-warranty',
        title: 'Warranties & Service',
        icon: Wrench,
        agent: 'assets',
        permission: 'manageAssetsAndService',
      },
    ],
  },
  {
    key: 'products',
    title: 'Product Catalogue',
    icon: Package,
    agent: 'product',
  },
  {
    key: 'opportunities',
    title: 'Opportunities',
    icon: Lightbulb,
    agent: 'sales',
    permission: 'viewCustomerPii',
  },
  {
    key: 'requirements-solutions',
    title: 'Requirements & Solutions',
    icon: Layers,
    anyAgents: ['product', 'customer', 'sales'],
    children: [
      {
        key: 'requirements-rfps',
        title: 'RFP & RFQ Documents',
        icon: FileText,
      },
      {
        key: 'requirements-rfp-solutions',
        title: 'RFP Solutions',
        icon: ClipboardCheck,
      },
      {
        key: 'requirements-tender-solutions',
        title: 'Website Tenders',
        icon: Globe,
      },
      {
        key: 'requirements-rfq-solutions',
        title: 'RFQ Solutions',
        icon: FileSpreadsheet,
      },
    ],
  },
  {
    key: 'quotations',
    title: 'Quotations',
    icon: FileSpreadsheet,
    agent: 'sales',
    anyPermissions: ['createQuotations', 'approveQuotations'],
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
  },
  {
    key: 'insights',
    title: 'Insights & Reports',
    icon: BarChart3,
    agent: 'executive',
  },
  {
    key: 'assistant',
    title: 'Sales Assistant',
    icon: Sparkles,
  },
  {
    key: 'settings',
    title: 'Settings',
    icon: Settings,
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
  'home-dashboard': 'home',
  'home-notifications': 'home-notifications',
  // Customers
  customer: 'customers-directory',
  'customers-profile': 'customers-directory',
  'customer-360': 'customers-directory',
  'customer-intakes': 'customers-intake',
  'customer-retention': 'customers-retention',
  'customers-replenishment': 'customers-retention',
  'customer-replenishment': 'customers-retention',
  // Product Catalogue
  product: 'products',
  'product-catalog': 'products',
  'products-catalogue': 'products',
  'products-specs': 'products',
  'products-documents': 'products',
  'products-compatibility': 'products',
  knowledge: 'products',
  // Opportunities
  'sales-opportunities': 'opportunities',
  'opportunities-workspace': 'opportunities',
  'opportunities-discover': 'opportunities',
  'opportunities-pipeline': 'opportunities',
  'opportunities-saved': 'opportunities',
  'opportunities-followups': 'opportunities',
  // Requirements & Solutions
  'requirements-extracted': 'requirements-rfps',
  'requirements-solution-design': 'requirements-rfq-solutions',
  'requirements-matching': 'requirements-rfq-solutions',
  'requirements-solution-builder': 'requirements-rfq-solutions',
  'requirements-compliance': 'requirements-rfq-solutions',
  'solution-builder': 'requirements-rfq-solutions',
  // Quotations
  'sales-quotations': 'quotations',
  'quotations-workspace': 'quotations',
  'quotations-prepare': 'quotations',
  'quotations-drafts': 'quotations',
  'quotations-official': 'quotations',
  'quotations-followups': 'quotations',
  // Inventory & Availability
  'inventory-workspace': 'inventory',
  'inventory-availability': 'inventory',
  'inventory-warehouse': 'inventory',
  'inventory-risks': 'inventory',
  'inventory-forecast': 'inventory',
  'demand-forecast': 'inventory',
  'inventory-health': 'inventory',
  // Insights & Reports
  sales: 'insights',
  'sales-performance': 'insights',
  'insights-reports': 'insights',
  'insights-sales': 'insights',
  'insights-customers': 'insights',
  'insights-products': 'insights',
  'insights-inventory': 'insights',
  'insights-executive': 'insights',
  executive: 'insights',
  'executive-overview': 'insights',
  'executive-reports': 'insights',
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
  'service-warranty': 'Warranties & Service',
  'hardware-assets': 'Sold Warranties',
  'warranty-lifecycle': 'Warranties & Service',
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
    key === 'settings' ||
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
    case 'opportunities-workspace':
    case 'opportunities-discover':
    case 'opportunities-pipeline':
    case 'opportunities-saved':
    case 'opportunities-followups':
      return canAccessAgent('sales', permissions, allowedAgents) && Boolean(permissions.viewCustomerPii);
    case 'sales-quotations':
    case 'quotations-workspace':
    case 'quotations-prepare':
    case 'quotations-drafts':
    case 'quotations-official':
    case 'quotations-followups':
      return (
        canAccessAgent('sales', permissions, allowedAgents) &&
        Boolean(permissions.createQuotations || permissions.approveQuotations)
      );
    case 'product-catalog':
    case 'products-catalogue':
    case 'products-specs':
    case 'products-documents':
    case 'products-compatibility':
      return canAccessAgent('product', permissions, allowedAgents);
    case 'solution-builder':
    case 'requirements-solution-design':
    case 'requirements-rfp-solutions':
    case 'requirements-tender-solutions':
    case 'requirements-rfq-solutions':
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
    case 'inventory-workspace':
    case 'inventory-availability':
    case 'inventory-warehouse':
    case 'inventory-risks':
    case 'inventory-forecast':
      return canAccessAgent('inventory', permissions, allowedAgents);
    case 'executive-overview':
    case 'insights-reports':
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
