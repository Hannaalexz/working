import {
  Activity,
  BarChart3,
  Boxes,
  Cpu,
  FileText,
  LayoutDashboard,
  Package,
  Settings,
  ShieldCheck,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { EnterpriseRole, type AgentKey, type RolePermissions } from './types/enterprise.ts';

export type { AgentKey };
export type PrimaryNavigationKey = 'home' | AgentKey | 'administration';
export type NavigationKey =
  | PrimaryNavigationKey
  | 'assistant'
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
  | 'executive-reports'
  | 'admin-users'
  | 'admin-roles'
  | 'admin-audit'
  | 'admin-integrations'
  | 'admin-settings';

export interface NavigationItem {
  key: NavigationKey;
  title: string;
  icon: LucideIcon;
  permission?: keyof RolePermissions;
  anyPermissions?: Array<keyof RolePermissions>;
  role?: EnterpriseRole;
}

export const AGENT_KEYS: AgentKey[] = [
  'sales',
  'product',
  'customer',
  'inventory',
  'assets',
  'executive',
];

export const PRIMARY_NAVIGATION: NavigationItem[] = [
  { key: 'home', title: 'Home', icon: LayoutDashboard },
  {
    key: 'sales',
    title: 'Sales Intelligence',
    icon: BarChart3,
    anyPermissions: ['viewCustomerPii', 'createQuotations', 'approveQuotations'],
  },
  { key: 'product', title: 'Product & Solution', icon: Package },
  { key: 'customer', title: 'Customer Intelligence', icon: Users, permission: 'viewCustomerPii' },
  {
    key: 'inventory',
    title: 'Inventory & Demand',
    icon: Boxes,
    anyPermissions: ['manageInventory', 'approvePurchaseOrders', 'createQuotations', 'approveQuotations'],
  },
  { key: 'assets', title: 'Asset & Service', icon: Wrench, permission: 'manageAssetsAndService' },
  { key: 'executive', title: 'Executive Intelligence', icon: Activity },
  {
    key: 'administration',
    title: 'Administration',
    icon: Settings,
    anyPermissions: ['manageUsersAndIntegrations', 'viewAuditLogs'],
  },
];

export const ADMIN_NAVIGATION: NavigationItem[] = [
  { key: 'admin-users', title: 'Users & Access', icon: Users, role: EnterpriseRole.SYSTEM_ADMIN },
  { key: 'admin-roles', title: 'Roles & Permissions', icon: ShieldCheck, permission: 'manageUsersAndIntegrations' },
  { key: 'admin-audit', title: 'Audit Logs', icon: Activity, permission: 'viewAuditLogs' },
  { key: 'admin-integrations', title: 'Integrations', icon: Settings, permission: 'manageUsersAndIntegrations' },
  { key: 'admin-settings', title: 'Platform Settings', icon: Settings, permission: 'manageUsersAndIntegrations' },
];

const DETAIL_NAVIGATION: Array<{
  key: NavigationKey;
  title: string;
  parent: AgentKey;
  permission?: keyof RolePermissions;
  anyPermissions?: Array<keyof RolePermissions>;
}> = [
  { key: 'sales-performance', title: 'Sales performance', parent: 'sales' },
  {
    key: 'sales-opportunities',
    title: 'Customer opportunities',
    parent: 'sales',
    permission: 'viewCustomerPii',
  },
  {
    key: 'sales-quotations',
    title: 'Quotation assistance',
    parent: 'sales',
    anyPermissions: ['createQuotations', 'approveQuotations'],
  },
  { key: 'product-catalog', title: 'Product discovery', parent: 'product' },
  { key: 'solution-builder', title: 'Solution Builder', parent: 'product' },
  { key: 'customer-360', title: 'Customer 360°', parent: 'customer' },
  { key: 'customer-intakes', title: 'Intake & Leads', parent: 'customer' },
  { key: 'customer-retention', title: 'Retention follow-up', parent: 'customer' },
  { key: 'customer-replenishment', title: 'Repeat-purchase planning', parent: 'customer' },
  { key: 'demand-forecast', title: 'Demand forecasts', parent: 'inventory' },
  { key: 'inventory-health', title: 'Stock health', parent: 'inventory' },
  { key: 'hardware-assets', title: 'Installed equipment', parent: 'assets' },
  { key: 'warranty-lifecycle', title: 'Warranty & lifecycle', parent: 'assets' },
  { key: 'service-history', title: 'Service history', parent: 'assets' },
  { key: 'executive-overview', title: 'Business performance', parent: 'executive' },
  { key: 'executive-reports', title: 'Reports & analytics', parent: 'executive', permission: 'exportReports' },
];

const ADMIN_DETAIL_KEYS = new Set<NavigationKey>(ADMIN_NAVIGATION.map((item) => item.key));

const AGENT_KEY_SET = new Set<string>(AGENT_KEYS);

function itemIsVisible(
  item: NavigationItem,
  permissions: RolePermissions,
  role: EnterpriseRole,
  allowedAgents?: AgentKey[],
): boolean {
  if (Array.isArray(allowedAgents) && AGENT_KEY_SET.has(item.key)) {
    return allowedAgents.includes(item.key as AgentKey);
  }
  if (item.role && item.role !== role) return false;
  if (item.permission && !permissions[item.permission]) return false;
  return !item.anyPermissions || item.anyPermissions.some((permission) => permissions[permission]);
}

export function getVisibleNavigation(
  permissions: RolePermissions,
  role: EnterpriseRole,
  allowedAgents?: AgentKey[],
): NavigationItem[] {
  return PRIMARY_NAVIGATION.filter((item) => itemIsVisible(item, permissions, role, allowedAgents));
}

export function getVisibleAdminNavigation(
  permissions: RolePermissions,
  role: EnterpriseRole,
): NavigationItem[] {
  return ADMIN_NAVIGATION.filter((item) => itemIsVisible(item, permissions, role));
}

export function getPrimaryNavigationKey(key: NavigationKey): PrimaryNavigationKey {
  if (PRIMARY_NAVIGATION.some((item) => item.key === key)) return key as PrimaryNavigationKey;
  if (ADMIN_DETAIL_KEYS.has(key)) return 'administration';
  return DETAIL_NAVIGATION.find((item) => item.key === key)?.parent ?? 'home';
}

export function getNavigationTitle(key: NavigationKey): string {
  return (
    PRIMARY_NAVIGATION.find((item) => item.key === key)?.title ??
    ADMIN_NAVIGATION.find((item) => item.key === key)?.title ??
    DETAIL_NAVIGATION.find((item) => item.key === key)?.title ??
    (key === 'assistant' ? 'Ask AMU' : key === 'knowledge' ? 'Knowledge Library' : 'Home')
  );
}

export function canNavigateTo(
  key: NavigationKey,
  permissions: RolePermissions,
  role: EnterpriseRole,
  allowedAgents?: AgentKey[],
): boolean {
  if (key === 'assistant' || key === 'knowledge') return true;
  const primaryItem = PRIMARY_NAVIGATION.find((item) => item.key === key);
  if (primaryItem) return itemIsVisible(primaryItem, permissions, role, allowedAgents);

  const adminItem = ADMIN_NAVIGATION.find((item) => item.key === key);
  if (adminItem) return itemIsVisible(adminItem, permissions, role);

  const detail = DETAIL_NAVIGATION.find((item) => item.key === key);
  if (!detail) return false;
  const parent = PRIMARY_NAVIGATION.find((item) => item.key === detail.parent);
  if (!parent || !itemIsVisible(parent, permissions, role, allowedAgents)) return false;
  if (detail.permission && !permissions[detail.permission]) return false;
  return !detail.anyPermissions || detail.anyPermissions.some((permission) => permissions[permission]);
}
