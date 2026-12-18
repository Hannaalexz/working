import {
  Activity,
  BarChart3,
  Bot,
  Boxes,
  Cpu,
  FileSpreadsheet,
  FileText,
  Globe,
  History,
  Layers,
  LayoutDashboard,
  Lightbulb,
  Package,
  RefreshCw,
  Settings,
  ShieldCheck,
  Users,
  Webhook,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { EnterpriseRole, type RolePermissions } from './types/enterprise.ts';

export type NavigationKey =
  | 'overview'
  | 'assistant'
  | 'forecasting'
  | 'inventory'
  | 'products'
  | 'solutions'
  | 'sales'
  | 'opportunities'
  | 'customers'
  | 'replenishment'
  | 'retention'
  | 'assets'
  | 'warranty'
  | 'service'
  | 'market'
  | 'reports'
  | 'users'
  | 'roles'
  | 'integrations'
  | 'audit'
  | 'settings';

export interface NavigationItem {
  key: NavigationKey;
  title: string;
  icon: LucideIcon;
  permission?: keyof RolePermissions;
  anyPermissions?: Array<keyof RolePermissions>;
  role?: EnterpriseRole;
  available?: boolean;
  unavailableReason?: string;
}

export interface NavigationGroup {
  label: string;
  shortLabel: string;
  items: NavigationItem[];
}

export const NAVIGATION_GROUPS: NavigationGroup[] = [
  {
    label: 'Command Center',
    shortLabel: 'CC',
    items: [
      { key: 'overview', title: 'Executive Overview', icon: LayoutDashboard },
      { key: 'assistant', title: 'AI Business Copilot', icon: Bot },
    ],
  },
  {
    label: 'Sales & Supply Chain',
    shortLabel: 'SC',
    items: [
      {
        key: 'forecasting',
        title: 'Demand Forecasting',
        icon: BarChart3,
        anyPermissions: ['manageInventory', 'approvePurchaseOrders', 'createQuotations', 'approveQuotations'],
      },
      {
        key: 'inventory',
        title: 'Inventory & Reordering',
        icon: Boxes,
        anyPermissions: ['manageInventory', 'approvePurchaseOrders', 'createQuotations', 'approveQuotations'],
      },
      { key: 'products', title: 'Product Intelligence', icon: Package },
      { key: 'solutions', title: 'Solution Builder', icon: Layers },
      {
        key: 'sales',
        title: 'Sales & Quotations',
        icon: FileText,
        anyPermissions: ['createQuotations', 'approveQuotations'],
      },
      { key: 'opportunities', title: 'Opportunity Intelligence', icon: Lightbulb },
    ],
  },
  {
    label: 'Customer Lifecycle',
    shortLabel: 'CL',
    items: [
      { key: 'customers', title: 'Customer 360°', icon: Users },
      { key: 'replenishment', title: 'Auto-Replenishment', icon: RefreshCw },
      { key: 'retention', title: 'Retention Analytics', icon: Activity },
    ],
  },
  {
    label: 'Fleet & Field Service',
    shortLabel: 'FS',
    items: [
      { key: 'assets', title: 'Hardware Assets', icon: Cpu },
      { key: 'warranty', title: 'Warranty & Lifecycle', icon: ShieldCheck },
      { key: 'service', title: 'Service & Repairs', icon: Wrench },
    ],
  },
  {
    label: 'Business Intelligence',
    shortLabel: 'BI',
    items: [
      {
        key: 'market',
        title: 'Market Intelligence',
        icon: Globe,
        available: false,
        unavailableReason: 'No market-data capability is implemented.',
      },
      { key: 'reports', title: 'Reports Center', icon: FileSpreadsheet, permission: 'exportReports' },
    ],
  },
  {
    label: 'Administration',
    shortLabel: 'AD',
    items: [
      { key: 'users', title: 'User Management', icon: Users, role: EnterpriseRole.SYSTEM_ADMIN },
      { key: 'roles', title: 'Roles & Permissions', icon: ShieldCheck },
      { key: 'integrations', title: 'Integrations', icon: Webhook, permission: 'manageUsersAndIntegrations' },
      { key: 'audit', title: 'Audit Logs', icon: History, permission: 'viewAuditLogs' },
      { key: 'settings', title: 'Platform Settings', icon: Settings },
    ],
  },
];

export function getVisibleNavigation(
  permissions: RolePermissions,
  role: EnterpriseRole,
): NavigationGroup[] {
  return NAVIGATION_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      if (item.role && item.role !== role) return false;
      if (item.permission && !permissions[item.permission]) return false;
      return !item.anyPermissions || item.anyPermissions.some((permission) => permissions[permission]);
    }),
  })).filter((group) => group.items.length > 0);
}

export function canNavigateTo(
  key: NavigationKey,
  permissions: RolePermissions,
  role: EnterpriseRole,
): boolean {
  return getVisibleNavigation(permissions, role)
    .flatMap((group) => group.items)
    .some((item) => item.key === key && item.available !== false);
}
