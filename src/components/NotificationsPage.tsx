import { BellRing } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bell,
  Boxes,
  Building2,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Clock,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Info,
  Lightbulb,
  Mail,
  MailOpen,
  MapPin,
  Phone,
  RefreshCw,
  Search,
  Sparkles,
  User,
  Users,
  Wrench,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import {
  loadReadNotificationIds,
  saveReadNotificationIds,
  subscribeReadNotificationChanges,
} from '../lib/notificationReadState.ts';
import { TERMS } from '../lib/terminology.ts';
import {
  WORKSPACE_SETTINGS_EVENT,
  isNotificationVisible,
  loadWorkspaceSettings,
  type NotificationSettings,
} from '../lib/workspaceSettings.ts';
import { canNavigateTo, type AgentKey, type NavigationKey } from '../navigation.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import type {
  Asset,
  AuthContext,
  EnterpriseRole,
  InventoryItem,
  KnowledgeDoc,
  Quotation,
  RolePermissions,
  SavedOpportunityRecord,
  WorkspaceNotification,
} from '../types/enterprise.ts';
import { EmptyState, PageHeader, StatusBadge } from './ui/WorkspacePrimitives.tsx';

type SeverityFilter = 'all' | WorkspaceNotification['severity'];
type ReadFilter = 'all' | 'unread' | 'read';
type CategoryFilter = 'all' | WorkspaceNotification['category'];

interface NotificationsPageProps {
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions: RolePermissions;
  allowedAgents?: AgentKey[];
  authContext: AuthContext;
  branchFilter: string;
  selectedNotificationId?: string;
  onClearSelectedNotification?: () => void;
  onNavigate: (
    key: NavigationKey,
    opts?: {
      resourceTab?: 'product-docs' | 'customer-requirements';
      customerId?: string;
      productId?: string;
    },
  ) => void;
  onOpenAiWithPrompt: (prompt: string) => void;
}

const CATEGORY_LABELS: Record<WorkspaceNotification['category'], string> = {
  stock: 'Stock',
  customer: 'Customer',
  warranty: 'Warranty',
  quotation: 'Quotation',
  requirement: TERMS.customerRequestRfp,
  opportunity: TERMS.salesOpportunity,
  tender: 'Tender',
};

const CATEGORY_FILTER_ORDER: Array<{ id: CategoryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'stock', label: 'Stock' },
  { id: 'customer', label: 'Customers' },
  { id: 'warranty', label: 'Warranty' },
  { id: 'quotation', label: 'Quotations' },
  { id: 'requirement', label: 'Requests (RFP)' },
  { id: 'opportunity', label: 'Opportunities' },
  { id: 'tender', label: 'Tenders' },
];

function safeExternalUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function formatDate(iso?: string): string {
  if (!iso) return 'Not recorded';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatDateTime(iso?: string): string {
  if (!iso) return 'Not recorded';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function daysFromToday(iso?: string): number | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return Math.round((parsed.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
}

function formatBranchLabel(
  branchId: string | undefined,
  branchNameMap: Map<string, string>,
): string {
  if (!branchId) return 'All authorized branches';
  const raw =
    branchNameMap.get(branchId) ??
    branchId
      .replace(/^branch_/, '')
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  return raw.replace(/^AMU Demo\s*[—–-]\s*/i, '');
}

function categoryIcon(category: WorkspaceNotification['category'], size = 'h-4 w-4') {
  switch (category) {
    case 'stock':
      return <Boxes className={`${size} text-warning`} />;
    case 'customer':
      return <Users className={`${size} text-brand-dark`} />;
    case 'warranty':
      return <Wrench className={`${size} text-brand-dark`} />;
    case 'quotation':
      return <FileSpreadsheet className={`${size} text-brand-dark`} />;
    case 'requirement':
      return <FileText className={`${size} text-brand-dark`} />;
    case 'opportunity':
      return <Lightbulb className={`${size} text-warning`} />;
    case 'tender':
      return <Clock className={`${size} text-warning`} />;
    default:
      return <AlertTriangle className={`${size} text-slate-600`} />;
  }
}

function severityAccent(severity: WorkspaceNotification['severity']): {
  borderLeft: string;
  dot: string;
  tone: 'danger' | 'warning' | 'info';
  label: string;
} {
  if (severity === 'critical') {
    return {
      borderLeft: 'border-l-red-500',
      dot: 'bg-red-500',
      tone: 'danger',
      label: 'Critical',
    };
  }
  if (severity === 'warning') {
    return {
      borderLeft: 'border-l-amber-500',
      dot: 'bg-amber-500',
      tone: 'warning',
      label: 'Warning',
    };
  }
  return {
    borderLeft: 'border-l-brand',
    dot: 'bg-brand',
    tone: 'info',
    label: 'Info',
  };
}

function formatCurrency(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `$${value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function whyTriggeredText(notification: WorkspaceNotification): string {
  switch (notification.category) {
    case 'stock':
      return notification.severity === 'critical'
        ? 'Net available stock (available minus committed) has hit zero, fallen at or below safety stock, or dropped to 5 days of cover or less.'
        : 'Net available stock has fallen to or below the configured reorder point for this branch.';
    case 'customer':
      return 'This customer account is classified as Inactive or At-Risk based on recorded purchase frequency and last order date.';
    case 'warranty':
      return 'Installed equipment warranty has either expired or is scheduled to expire within 90 days.';
    case 'quotation':
      return 'This quotation is currently in Pending Approval status and requires commercial review or follow-up in Odoo 18.';
    case 'requirement':
      return 'One or more extracted Customer Request (RFP) requirements are still waiting for human review before matching products and running a Solution Compliance Check.';
    case 'opportunity':
      return 'A saved external opportunity has an upcoming deadline, overdue/due follow-up date, pending internal evaluation, or was newly discovered.';
    case 'tender':
      return 'An active tender submission deadline is approaching within 21 days.';
    default:
      return 'Triggered by workspace monitoring rules for your authorized branch and role scope.';
  }
}

function recommendedStepsFor(
  notification: WorkspaceNotification,
  permissions: RolePermissions,
): string[] {
  switch (notification.category) {
    case 'stock':
      return [
        'Verify committed orders and incoming purchase orders for this branch.',
        'Check whether stock can be transferred from another authorized branch if urgent.',
        permissions.approvePurchaseOrders
          ? 'Initiate or approve replenishment in Odoo 18 if stock cover remains below target.'
          : 'Escalate replenishment needs to your Inventory Manager for Odoo 18 purchasing.',
      ];
    case 'customer':
      return [
        'Review recent orders, open quotations, and installed equipment before reaching out.',
        'Draft a polite check-in or consumable replenishment follow-up message.',
        'Confirm customer communication consent before sending any external outreach.',
      ];
    case 'warranty':
      return [
        'Confirm current device status, serial number, and service history with the customer.',
        'Check eligibility for extended warranty coverage, maintenance contract, or upgrade options.',
        'Coordinate any service scheduling or commercial renewal in Odoo 18.',
      ];
    case 'quotation':
      return [
        'Review line items, branch stock availability, and commercial terms.',
        permissions.approveQuotations
          ? 'Complete official approval or revision inside Odoo 18.'
          : 'Coordinate with your Sales Manager if approval is needed in Odoo 18.',
        'Send a concise follow-up note once the status is updated.',
      ];
    case 'requirement':
      return [
        'Open the Customer Request (RFP) document and inspect each requirement waiting for review.',
        'Confirm, edit, or dismiss extracted items before running compliance checks.',
        'Open Solution Builder to check whether selected products work together and meet requirements.',
      ];
    case 'opportunity':
    case 'tender':
      return [
        'Review the procuring organization, deadline, and product fit carefully.',
        'Verify mandatory specifications on the official external procurement portal.',
        'Assign an internal owner, set a follow-up date, and track status inside Opportunities.',
      ];
    default:
      return ['Open the linked workspace record to review full context and take action.'];
  }
}

interface DetailFieldProps {
  label: string;
  value: React.ReactNode;
}

const DetailField: React.FC<DetailFieldProps> = ({ label, value }) => (
  <div className="rounded-lg border border-line bg-wash px-3 py-2">
    <div className="text-[11px] font-medium text-slate-500">{label}</div>
    <div className="mt-0.5 text-xs font-semibold text-ink break-words">{value}</div>
  </div>
);

export const NotificationsPage: React.FC<NotificationsPageProps> = ({
  data,
  role,
  permissions,
  allowedAgents,
  authContext,
  branchFilter,
  selectedNotificationId,
  onClearSelectedNotification,
  onNavigate,
  onOpenAiWithPrompt,
}) => {
  const [notifications, setNotifications] = useState<WorkspaceNotification[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [isDemoData, setIsDemoData] = useState(false);
  const [generatedAt, setGeneratedAt] = useState<string>('');
  const [savedOpps, setSavedOpps] = useState<SavedOpportunityRecord[]>([]);

  const [readIds, setReadIds] = useState<Set<string>>(() =>
    loadReadNotificationIds(authContext.uid),
  );
  const [notifSettings, setNotifSettings] = useState<NotificationSettings>(
    () => loadWorkspaceSettings().notifications,
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('all');
  const [readFilter, setReadFilter] = useState<ReadFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [activeId, setActiveId] = useState<string>('');
  const [mobileShowDetail, setMobileShowDetail] = useState(false);

  useEffect(() => {
    setReadIds(loadReadNotificationIds(authContext.uid));
    return subscribeReadNotificationChanges(authContext.uid, (nextIds) => {
      setReadIds(nextIds);
    });
  }, [authContext.uid]);

  useEffect(() => {
    const syncSettings = () => setNotifSettings(loadWorkspaceSettings().notifications);
    window.addEventListener(WORKSPACE_SETTINGS_EVENT, syncSettings);
    return () => window.removeEventListener(WORKSPACE_SETTINGS_EVENT, syncSettings);
  }, []);

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs =
        branchFilter && branchFilter !== 'ALL' && branchFilter !== 'all'
          ? `?branchFilter=${encodeURIComponent(branchFilter)}`
          : '';
      const res = await apiRequestJson<{
        notifications: WorkspaceNotification[];
        isDemoData?: boolean;
        generatedAt?: string;
      }>(`/api/notifications${qs}`, { method: 'GET' });
      const items = Array.isArray(res.notifications) ? res.notifications : [];
      setNotifications(items);
      setIsDemoData(Boolean(res.isDemoData));
      setGeneratedAt(typeof res.generatedAt === 'string' ? res.generatedAt : '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load notifications.');
    } finally {
      setLoading(false);
    }
  }, [branchFilter]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  useEffect(() => {
    let active = true;
    if (!canNavigateTo('opportunities', permissions, role, allowedAgents)) {
      setSavedOpps([]);
      return;
    }
    const qs =
      branchFilter && branchFilter.toLowerCase() !== 'all'
        ? `?branchId=${encodeURIComponent(branchFilter)}`
        : '';
    apiRequestJson<{ opportunities: SavedOpportunityRecord[] }>(
      `/api/opportunities/saved${qs}`,
      { method: 'GET' },
    )
      .then((res) => {
        if (active) setSavedOpps(Array.isArray(res.opportunities) ? res.opportunities : []);
      })
      .catch(() => {
        if (active) setSavedOpps([]);
      });
    return () => {
      active = false;
    };
  }, [branchFilter, permissions, role, allowedAgents]);

  const branchNameMap = useMemo(
    () => new Map(data.branches.map((b) => [b.id, b.name])),
    [data.branches],
  );
  const productById = useMemo(
    () => new Map(data.products.map((p) => [p.id, p])),
    [data.products],
  );
  const inventoryById = useMemo(
    () => new Map<string, InventoryItem>(data.inventory.map((i) => [i.id, i])),
    [data.inventory],
  );
  const customerById = useMemo(
    () => new Map(data.customers.map((c) => [c.id, c])),
    [data.customers],
  );
  const assetById = useMemo(
    () => new Map<string, Asset>(data.assets.map((a) => [a.id, a])),
    [data.assets],
  );
  const quotationById = useMemo(
    () => new Map<string, Quotation>(data.quotations.map((q) => [q.id, q])),
    [data.quotations],
  );
  const docById = useMemo(
    () => new Map<string, KnowledgeDoc>(data.knowledgeDocs.map((d) => [d.id, d])),
    [data.knowledgeDocs],
  );
  const oppById = useMemo(
    () => new Map<string, SavedOpportunityRecord>(savedOpps.map((o) => [o.id, o])),
    [savedOpps],
  );

  const markRead = useCallback(
    (id: string) => {
      setReadIds((prev) => {
        if (prev.has(id)) return prev;
        const next = new Set(prev);
        next.add(id);
        saveReadNotificationIds(authContext.uid, next);
        return next;
      });
    },
    [authContext.uid],
  );

  const toggleRead = useCallback(
    (id: string) => {
      setReadIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        saveReadNotificationIds(authContext.uid, next);
        return next;
      });
    },
    [authContext.uid],
  );

  const handleMarkAllRead = useCallback(() => {
    setReadIds((prev) => {
      const next = new Set(prev);
      for (const item of notifications) next.add(item.id);
      saveReadNotificationIds(authContext.uid, next);
      return next;
    });
  }, [authContext.uid, notifications]);

  const visibleNotifications = useMemo(
    () => notifications.filter((item) => isNotificationVisible(item, notifSettings)),
    [notifications, notifSettings],
  );

  const counts = useMemo(() => {
    let unread = 0;
    let critical = 0;
    let warning = 0;
    for (const item of visibleNotifications) {
      if (!readIds.has(item.id)) unread += 1;
      if (item.severity === 'critical') critical += 1;
      if (item.severity === 'warning') warning += 1;
    }
    return {
      total: visibleNotifications.length,
      unread,
      critical,
      warning,
    };
  }, [visibleNotifications, readIds]);

  const filteredNotifications = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleNotifications.filter((item) => {
      if (severityFilter !== 'all' && item.severity !== severityFilter) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      const isRead = readIds.has(item.id);
      if (readFilter === 'unread' && isRead) return false;
      if (readFilter === 'read' && !isRead) return false;
      if (q) {
        const branchText = formatBranchLabel(item.branchId, branchNameMap).toLowerCase();
        const haystack = `${item.title} ${item.summary} ${item.category} ${item.severity} ${branchText} ${item.entityId ?? ''}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [visibleNotifications, severityFilter, categoryFilter, readFilter, readIds, searchQuery, branchNameMap]);

  // Honor notification selected from the header bell dropdown
  useEffect(() => {
    if (!selectedNotificationId || notifications.length === 0) return;
    const exists = notifications.some((n) => n.id === selectedNotificationId);
    if (exists) {
      setSeverityFilter('all');
      setReadFilter('all');
      setCategoryFilter('all');
      setSearchQuery('');
      setActiveId(selectedNotificationId);
      setMobileShowDetail(true);
      markRead(selectedNotificationId);
      onClearSelectedNotification?.();
    }
  }, [selectedNotificationId, notifications, markRead, onClearSelectedNotification]);

  // Ensure a valid notification stays selected on desktop
  useEffect(() => {
    if (filteredNotifications.length === 0) {
      setActiveId('');
      return;
    }
    if (!activeId || !filteredNotifications.some((n) => n.id === activeId)) {
      setActiveId(filteredNotifications[0].id);
    }
  }, [filteredNotifications, activeId]);

  const activeIndex = filteredNotifications.findIndex((n) => n.id === activeId);
  const activeNotification = activeIndex >= 0 ? filteredNotifications[activeIndex] : null;

  const handleSelectNotification = (item: WorkspaceNotification) => {
    setActiveId(item.id);
    setMobileShowDetail(true);
    markRead(item.id);
  };

  const handleOpenInWorkspace = (item: WorkspaceNotification) => {
    markRead(item.id);
    if (item.category === 'stock') {
      const inv = item.entityId ? inventoryById.get(item.entityId) : undefined;
      onNavigate('inventory-risks', inv ? { productId: inv.productId } : undefined);
      return;
    }
    if (item.category === 'customer') {
      onNavigate('customers-retention', item.entityId ? { customerId: item.entityId } : undefined);
      return;
    }
    if (item.category === 'warranty') {
      onNavigate('warranty-lifecycle');
      return;
    }
    if (item.category === 'quotation') {
      onNavigate('quotations-followups');
      return;
    }
    if (item.category === 'requirement') {
      onNavigate('requirements-rfps');
      return;
    }
    if (item.category === 'opportunity' || item.category === 'tender') {
      onNavigate('opportunities-saved');
      return;
    }
    onNavigate((item.destination as NavigationKey) || 'home-dashboard');
  };

  const handleAskAmu = (item: WorkspaceNotification) => {
    const branchLabel = formatBranchLabel(item.branchId, branchNameMap);
    const prompt = `Analyze this workspace notification and recommend concrete next steps using authorized workspace records: "${item.title}" (${item.severity} ${item.category} alert, department: ${branchLabel}). Summary: ${item.summary}`;
    onOpenAiWithPrompt(prompt);
  };

  const resetFilters = () => {
    setSearchQuery('');
    setSeverityFilter('all');
    setReadFilter('all');
    setCategoryFilter('all');
  };

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    severityFilter !== 'all' ||
    readFilter !== 'all' ||
    categoryFilter !== 'all';

  const renderLinkedRecordDetail = (item: WorkspaceNotification) => {
    if (item.category === 'stock' && item.entityId) {
      const inv = inventoryById.get(item.entityId);
      if (!inv) return null;
      const product = productById.get(inv.productId);
      const net = Math.max(0, (inv.availableQty ?? 0) - (inv.committedQty ?? 0));
      const daysLeft =
        typeof inv.avgDailyDemand === 'number' && inv.avgDailyDemand > 0
          ? Math.max(0, Math.round(net / inv.avgDailyDemand))
          : null;
      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">
              Linked Inventory Record
            </h3>
            <span className="font-mono text-[11px] font-semibold text-brand-dark">{inv.sku}</span>
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <DetailField label="Product" value={product?.name || inv.sku} />
            <DetailField label="Category" value={product?.category || '—'} />
            <DetailField label="Branch" value={formatBranchLabel(inv.branchId, branchNameMap)} />
            <DetailField label="Available Qty" value={inv.availableQty} />
            <DetailField label="Committed Qty" value={inv.committedQty} />
            <DetailField
              label="Net Available"
              value={
                <span className={net <= (inv.safetyStock ?? 0) ? 'text-danger' : 'text-warning'}>
                  {net}
                </span>
              }
            />
            <DetailField label="On Order Qty" value={inv.onOrderQty} />
            <DetailField label="Reorder Point" value={inv.reorderPoint ?? '—'} />
            <DetailField label="Safety Stock" value={inv.safetyStock ?? '—'} />
            <DetailField
              label="Avg Daily Demand"
              value={typeof inv.avgDailyDemand === 'number' ? inv.avgDailyDemand.toFixed(1) : '—'}
            />
            <DetailField
              label="Estimated Cover"
              value={daysLeft !== null ? `~${daysLeft} day${daysLeft === 1 ? '' : 's'}` : '—'}
            />
            <DetailField
              label="Lead Time"
              value={typeof inv.leadTimeDays === 'number' ? `${inv.leadTimeDays} days` : '—'}
            />
          </div>
        </div>
      );
    }

    if (item.category === 'customer' && item.entityId) {
      const customer = customerById.get(item.entityId);
      if (!customer) return null;
      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">
              Linked Customer Account
            </h3>
            <StatusBadge tone={customer.retentionTier === 'Inactive' ? 'danger' : 'warning'}>
              {customer.retentionTier}
            </StatusBadge>
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <DetailField label="Account Name" value={customer.name} />
            <DetailField label="Segment" value={customer.segment} />
            <DetailField label="Branch" value={formatBranchLabel(customer.branchId, branchNameMap)} />
            <DetailField label="City" value={customer.city || '—'} />
            <DetailField label="Last Purchase" value={formatDate(customer.lastPurchaseDate)} />
            <DetailField
              label="Purchase Cycle"
              value={customer.purchaseFrequencyDays ? `Every ~${customer.purchaseFrequencyDays} days` : '—'}
            />
            {permissions.viewCostsAndMargins && (
              <>
                <DetailField label="Lifetime Value" value={formatCurrency(customer.lifetimeValue)} />
                <DetailField label="Avg Order Value" value={formatCurrency(customer.avgOrderValue)} />
              </>
            )}
          </div>
          {permissions.viewCustomerPii && (customer.contactName || customer.contactEmail || customer.contactPhone) && (
            <div className="flex flex-wrap gap-x-5 gap-y-1.5 rounded-lg border border-line bg-wash px-3.5 py-2.5 text-xs text-slate-700">
              {customer.contactName && (
                <span className="inline-flex items-center gap-1.5">
                  <User className="h-3.5 w-3.5 text-slate-400" />
                  {customer.contactName}
                </span>
              )}
              {customer.contactEmail && (
                <span className="inline-flex items-center gap-1.5">
                  <Mail className="h-3.5 w-3.5 text-slate-400" />
                  {customer.contactEmail}
                </span>
              )}
              {customer.contactPhone && (
                <span className="inline-flex items-center gap-1.5">
                  <Phone className="h-3.5 w-3.5 text-slate-400" />
                  {customer.contactPhone}
                </span>
              )}
            </div>
          )}
        </div>
      );
    }

    if (item.category === 'warranty' && item.entityId) {
      const asset = assetById.get(item.entityId);
      if (!asset) return null;
      const days = daysFromToday(asset.warrantyExpiry);
      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">
              Linked Equipment &amp; Warranty Record
            </h3>
            <span className="font-mono text-[11px] font-semibold text-brand-dark">
              {asset.serialNumber}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <DetailField label="Model" value={`${asset.brand} ${asset.model}`} />
            <DetailField label="Asset Tag" value={asset.assetTag} />
            <DetailField label="Status" value={asset.status} />
            <DetailField label="Customer" value={asset.customerName} />
            <DetailField label="Branch" value={formatBranchLabel(asset.branchId, branchNameMap)} />
            <DetailField label="Location" value={asset.installationLocation || '—'} />
            <DetailField label="Installed" value={formatDate(asset.installationDate)} />
            <DetailField
              label="Manufacturer Warranty Expiry"
              value={formatDate(asset.manufacturerWarrantyExpiry || asset.warrantyExpiry)}
            />
            {asset.companyWarrantyExpiry && (
              <DetailField
                label="Company Warranty Expiry"
                value={formatDate(asset.companyWarrantyExpiry)}
              />
            )}
            <DetailField
              label="Time Remaining"
              value={
                days === null ? (
                  '—'
                ) : days < 0 ? (
                  <span className="text-danger">Expired {Math.abs(days)}d ago</span>
                ) : (
                  <span className={days <= 30 ? 'text-warning' : 'text-brand-dark'}>
                    {days} day{days === 1 ? '' : 's'}
                  </span>
                )
              }
            />
            {asset.assignedTechnician && (
              <DetailField label="Assigned Technician" value={asset.assignedTechnician} />
            )}
          </div>
        </div>
      );
    }

    if (item.category === 'quotation' && item.entityId) {
      const q = quotationById.get(item.entityId);
      if (!q) return null;
      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">
              Linked Quotation Record
            </h3>
            <StatusBadge tone={q.status === 'Pending Approval' ? 'warning' : 'info'}>
              {q.status}
            </StatusBadge>
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <DetailField label="Quote Number" value={q.quoteNumber} />
            <DetailField label="Version" value={`v${q.version}`} />
            <DetailField label="Customer" value={q.customerName} />
            <DetailField label="Branch" value={formatBranchLabel(q.branchId, branchNameMap)} />
            {permissions.viewCostsAndMargins && (
              <>
                <DetailField label="Total Amount" value={formatCurrency(q.totalAmount)} />
                <DetailField label="Discount" value={`${q.discountPct ?? 0}%`} />
              </>
            )}
            {q.paymentTerms && <DetailField label="Payment Terms" value={q.paymentTerms} />}
          </div>
          {q.items && q.items.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full text-left text-xs">
                <thead className="bg-wash text-[11px] font-semibold text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Product / Code (SKU)</th>
                    <th className="px-3 py-2 text-right">Qty</th>
                    {permissions.viewCostsAndMargins && (
                      <th className="px-3 py-2 text-right">Line Total</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-mist bg-surface">
                  {q.items.map((line, idx) => (
                    <tr key={`${line.sku}-${idx}`}>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-ink">{line.name}</div>
                        <div className="font-mono text-[10px] text-slate-500">{line.sku}</div>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-700">
                        {line.quantity}
                      </td>
                      {permissions.viewCostsAndMargins && (
                        <td className="px-3 py-2 text-right font-medium tabular-nums text-ink">
                          {formatCurrency(line.lineTotal)}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {q.notes && (
            <div className="rounded-lg border border-line bg-wash px-3.5 py-2.5 text-xs text-slate-700">
              <span className="font-semibold text-ink">Notes: </span>
              {q.notes}
            </div>
          )}
        </div>
      );
    }

    if (item.category === 'requirement' && item.entityId) {
      const doc = docById.get(item.entityId);
      if (!doc) return null;
      const allReqs = doc.extractedRequirements ?? [];
      const pendingReqs = allReqs.filter((r) => r.reviewStatus === 'pending-review');
      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">
              Linked Requirement Document
            </h3>
            <StatusBadge tone="warning">{pendingReqs.length} Pending Review</StatusBadge>
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <DetailField label="Document Title" value={doc.title} />
            <DetailField label="Category" value={doc.category} />
            <DetailField label="Requirements Found" value={allReqs.length} />
            {doc.linkedOpportunityRef && (
              <DetailField label="Opportunity Ref" value={doc.linkedOpportunityRef} />
            )}
            {doc.sourceFilename && <DetailField label="Source File" value={doc.sourceFilename} />}
            <DetailField label="Updated" value={formatDate(doc.updatedAt || doc.ingestedAt)} />
          </div>
          {pendingReqs.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-600">
                Sample pending requirements ({Math.min(5, pendingReqs.length)} of {pendingReqs.length})
              </div>
              <ul className="divide-y divide-mist rounded-lg border border-line bg-surface">
                {pendingReqs.slice(0, 5).map((req) => (
                  <li key={req.id} className="px-3 py-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-ink">
                        {req.requirementCode ? `${req.requirementCode} — ` : ''}
                        {req.title}
                      </span>
                      <span className="shrink-0 rounded bg-mist px-1.5 py-0.5 text-[10px] font-medium capitalize text-brand-dark">
                        {req.mandatory ? 'Mandatory' : req.category}
                      </span>
                    </div>
                    {req.specification && (
                      <p className="mt-0.5 text-[11px] text-slate-600">{req.specification}</p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      );
    }

    if ((item.category === 'opportunity' || item.category === 'tender') && item.entityId) {
      const opp = oppById.get(item.entityId);
      if (!opp) return null;
      const extUrl = safeExternalUrl(opp.originalLink || opp.sourceUrl);
      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">
              Linked Opportunity Record
            </h3>
            <StatusBadge tone={opp.priority === 'High' ? 'danger' : 'info'}>
              {opp.internalStatus}
            </StatusBadge>
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <DetailField label="Procuring Organization" value={opp.procuringOrganization} />
            <DetailField label="Reference" value={opp.referenceNumber || '—'} />
            <DetailField label="Category" value={opp.category} />
            <DetailField label="Deadline" value={formatDate(opp.deadline)} />
            <DetailField label="Follow-up Date" value={formatDate(opp.followUpDate)} />
            <DetailField label="Priority" value={opp.priority} />
            <DetailField label="Owner" value={opp.assignedOwnerName || 'Unassigned'} />
            <DetailField
              label="Location"
              value={[opp.region, opp.country].filter(Boolean).join(', ') || '—'}
            />
            <DetailField label="Source" value={opp.sourceName} />
          </div>
          {opp.description && (
            <div className="rounded-lg border border-line bg-wash px-3.5 py-2.5 text-xs leading-relaxed text-slate-700">
              {opp.description}
            </div>
          )}
          {opp.followUpNotes && (
            <div className="rounded-lg border border-warning/25 bg-warning-soft/70 px-3.5 py-2.5 text-xs text-amber-950">
              <span className="font-semibold">Follow-up notes: </span>
              {opp.followUpNotes}
            </div>
          )}
          {extUrl && (
            <a
              href={extUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-dark hover:underline"
            >
              Open external source page
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      );
    }

    return null;
  };

  return (
    <div className="space-y-5">
      <PageHeader
        icon={<BellRing />}
        title="Notifications"
        subtitle="Full alert inbox with record details, root-cause context, and direct actions for your authorized branch and role scope."
        badge={
          <StatusBadge tone={counts.unread > 0 ? 'warning' : 'success'}>
            {counts.unread} Unread
          </StatusBadge>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {counts.unread > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-semibold text-brand-dark transition-colors hover:bg-mist"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Mark all read
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadNotifications()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-brand-soft px-3 py-2 text-xs font-semibold text-brand-dark transition-colors hover:bg-brand-soft disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        }
      />

      {isDemoData && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/25 bg-warning-soft px-4 py-2.5 text-xs text-warning">
          <span>
            Notifications are computed from <strong>synthetic demo records</strong> in this environment (not live Odoo 18).
          </span>
          {generatedAt && (
            <span className="font-mono text-[11px] text-warning">
              Checked {formatDateTime(generatedAt)}
            </span>
          )}
        </div>
      )}

      {/* Summary KPI filter strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => {
            setSeverityFilter('all');
            setReadFilter('all');
          }}
          className={`rounded-xl border px-4 py-3 text-left transition-colors ${
            severityFilter === 'all' && readFilter === 'all'
              ? 'border-brand-dark bg-mist'
              : 'border-line bg-surface hover:bg-wash'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">All alerts</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-ink">{counts.total}</div>
          <div className="mt-0.5 text-[11px] text-slate-500">In current scope</div>
        </button>
        <button
          type="button"
          onClick={() => {
            setSeverityFilter('all');
            setReadFilter('unread');
          }}
          className={`rounded-xl border px-4 py-3 text-left transition-colors ${
            readFilter === 'unread'
              ? 'border-brand-dark bg-mist'
              : 'border-line bg-surface hover:bg-wash'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">Unread</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-brand-dark">{counts.unread}</div>
          <div className="mt-0.5 text-[11px] text-slate-500">Needs review</div>
        </button>
        <button
          type="button"
          onClick={() => {
            setReadFilter('all');
            setSeverityFilter('critical');
          }}
          className={`rounded-xl border px-4 py-3 text-left transition-colors ${
            severityFilter === 'critical'
              ? 'border-red-500 bg-danger-soft'
              : 'border-line bg-surface hover:bg-wash'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">Critical</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-danger">{counts.critical}</div>
          <div className="mt-0.5 text-[11px] text-slate-500">Urgent attention</div>
        </button>
        <button
          type="button"
          onClick={() => {
            setReadFilter('all');
            setSeverityFilter('warning');
          }}
          className={`rounded-xl border px-4 py-3 text-left transition-colors ${
            severityFilter === 'warning'
              ? 'border-amber-500 bg-warning-soft'
              : 'border-line bg-surface hover:bg-wash'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">Warning</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-warning">{counts.warning}</div>
          <div className="mt-0.5 text-[11px] text-slate-500">Action recommended</div>
        </button>
      </div>

      {/* Filter & search toolbar */}
      <section className="space-y-3 rounded-xl border border-line bg-surface p-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="relative flex-1 md:max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title, summary, branch, or category…"
              className="w-full rounded-lg border border-line bg-wash py-2 pl-9 pr-3 text-xs text-ink placeholder:text-slate-400 focus:border-brand-dark focus:bg-surface focus:outline-none focus:ring-1 focus:ring-brand-dark"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-wash p-0.5">
              {(['all', 'unread', 'read'] as ReadFilter[]).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setReadFilter(status)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold capitalize transition-colors ${
                    readFilter === status
                      ? 'bg-surface text-ink shadow-xs'
                      : 'text-slate-600 hover:text-ink'
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>

            <div className="inline-flex rounded-lg bg-wash p-0.5">
              {(['all', 'critical', 'warning', 'info'] as SeverityFilter[]).map((level) => (
                <button
                  key={level}
                  type="button"
                  onClick={() => setSeverityFilter(level)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold capitalize transition-colors ${
                    severityFilter === level
                      ? 'bg-surface text-ink shadow-xs'
                      : 'text-slate-600 hover:text-ink'
                  }`}
                >
                  {level}
                </button>
              ))}
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-semibold text-brand-dark hover:underline"
              >
                Clear filters
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 border-t border-mist pt-3">
          {CATEGORY_FILTER_ORDER.map((chip) => {
            const count =
              chip.id === 'all'
                ? visibleNotifications.length
                : visibleNotifications.filter((n) => n.category === chip.id).length;
            if (chip.id !== 'all' && count === 0) return null;
            const active = categoryFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setCategoryFilter(chip.id)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  active
                    ? 'bg-brand-dark text-white'
                    : 'bg-mist text-copy hover:bg-brand-soft'
                }`}
              >
                {chip.label} ({count})
              </button>
            );
          })}
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-danger/25 bg-danger-soft px-4 py-3 text-xs text-danger"
        >
          {error}
        </div>
      )}

      {loading && notifications.length === 0 ? (
        <div className="rounded-xl border border-line bg-surface px-5 py-12 text-center text-xs text-slate-500">
          Loading notifications and checking authorized records…
        </div>
      ) : filteredNotifications.length === 0 ? (
        <EmptyState title="No notifications match">
          {visibleNotifications.length === 0
            ? 'You are all caught up. There are no active alerts in your authorized branch scope.'
            : 'Try clearing your search or filters to view other notifications.'}
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left: Notification list */}
          <section
            aria-label="Notification list"
            className={`overflow-hidden rounded-xl border border-line bg-surface lg:col-span-5 ${
              mobileShowDetail ? 'hidden lg:block' : 'block'
            }`}
          >
            <div className="flex items-center justify-between border-b border-line bg-wash px-4 py-2.5 text-xs">
              <span className="font-bold text-ink">
                Showing {filteredNotifications.length} of {visibleNotifications.length}
              </span>
              <span className="text-[11px] text-slate-500">Select an item for full detail</span>
            </div>
            <ul className="max-h-[42rem] divide-y divide-mist overflow-y-auto">
              {filteredNotifications.map((item) => {
                const isRead = readIds.has(item.id);
                const isSelected = activeNotification?.id === item.id;
                const accent = severityAccent(item.severity);
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => handleSelectNotification(item)}
                      aria-current={isSelected ? 'true' : undefined}
                      className={`w-full border-l-4 px-4 py-3.5 text-left transition-colors ${accent.borderLeft} ${
                        isSelected
                          ? 'bg-wash'
                          : isRead
                            ? 'bg-surface hover:bg-wash'
                            : 'bg-wash hover:bg-wash'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <span className="mt-0.5 shrink-0">{categoryIcon(item.category)}</span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              {!isRead && (
                                <span
                                  aria-label="Unread"
                                  className={`h-2 w-2 shrink-0 rounded-full ${accent.dot}`}
                                />
                              )}
                              <span
                                className={`truncate text-xs ${
                                  isRead && !isSelected
                                    ? 'font-medium text-slate-700'
                                    : 'font-bold text-ink'
                                }`}
                              >
                                {item.title}
                              </span>
                            </div>
                            <span className="shrink-0 text-[10px] text-slate-500">
                              {formatDate(item.createdAt)}
                            </span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-slate-600">
                            {item.summary}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
                            <StatusBadge tone={accent.tone}>{accent.label}</StatusBadge>
                            <span className="rounded bg-mist px-1.5 py-0.5 font-medium text-copy">
                              {CATEGORY_LABELS[item.category]}
                            </span>
                            {item.branchId && (
                              <span className="inline-flex items-center gap-1 text-slate-500">
                                <MapPin className="h-3 w-3" />
                                {formatBranchLabel(item.branchId, branchNameMap)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* Right: Notification Detail Panel */}
          <section
            aria-label="Notification detail"
            className={`overflow-hidden rounded-xl border border-line bg-surface lg:col-span-7 ${
              mobileShowDetail ? 'block' : 'hidden lg:block'
            }`}
          >
            {!activeNotification ? (
              <div className="flex flex-col items-center justify-center px-6 py-20 text-center text-xs text-slate-500">
                <Bell className="mb-2 h-8 w-8 text-slate-300" />
                Select a notification on the left to inspect its full details and recommended actions.
              </div>
            ) : (
              (() => {
                const isRead = readIds.has(activeNotification.id);
                const accent = severityAccent(activeNotification.severity);
                const linkedDetail = renderLinkedRecordDetail(activeNotification);
                const nextSteps = recommendedStepsFor(activeNotification, permissions);
                const hasPrev = activeIndex > 0;
                const hasNext = activeIndex < filteredNotifications.length - 1;

                return (
                  <div className="flex h-full flex-col">
                    {/* Detail header */}
                    <div className="border-b border-line bg-wash px-5 py-4">
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setMobileShowDetail(false)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-brand-dark lg:hidden"
                        >
                          <ArrowLeft className="h-3.5 w-3.5" />
                          Back to list
                        </button>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge tone={accent.tone}>{accent.label}</StatusBadge>
                          <span className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-0.5 text-[11px] font-semibold text-copy">
                            {categoryIcon(activeNotification.category, 'h-3 w-3')}
                            {CATEGORY_LABELS[activeNotification.category]}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600">
                            {isRead ? (
                              <>
                                <MailOpen className="h-3 w-3 text-slate-400" /> Read
                              </>
                            ) : (
                              <>
                                <CircleDot className="h-3 w-3 text-brand-dark" /> Unread
                              </>
                            )}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={!hasPrev}
                            onClick={() =>
                              hasPrev && handleSelectNotification(filteredNotifications[activeIndex - 1])
                            }
                            title="Previous notification"
                            className="rounded-md border border-line bg-surface p-1 text-slate-600 hover:bg-mist disabled:opacity-40"
                          >
                            <ChevronLeft className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={!hasNext}
                            onClick={() =>
                              hasNext && handleSelectNotification(filteredNotifications[activeIndex + 1])
                            }
                            title="Next notification"
                            className="rounded-md border border-line bg-surface p-1 text-slate-600 hover:bg-mist disabled:opacity-40"
                          >
                            <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <h2 className="text-base font-bold leading-snug text-ink">
                        {activeNotification.title}
                      </h2>
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <Building2 className="h-3.5 w-3.5 text-slate-400" />
                          {formatBranchLabel(activeNotification.branchId, branchNameMap)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5 text-slate-400" />
                          {formatDateTime(activeNotification.createdAt)}
                        </span>
                        {isDemoData && (
                          <span className="font-semibold text-warning">Sample demo data</span>
                        )}
                      </div>
                    </div>

                    {/* Detail body */}
                    <div className="flex-1 space-y-5 p-5">
                      <div>
                        <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">
                          Summary
                        </h3>
                        <p className="mt-1.5 text-sm leading-relaxed text-brand-dark">
                          {activeNotification.summary}
                        </p>
                      </div>

                      <div className="flex items-start gap-2.5 rounded-lg border border-line bg-wash px-3.5 py-3 text-xs text-copy">
                        <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-dark" />
                        <div>
                          <div className="font-bold text-ink">Why this alert appeared</div>
                          <p className="mt-0.5 leading-relaxed">
                            {whyTriggeredText(activeNotification)}
                          </p>
                        </div>
                      </div>

                      {linkedDetail}

                      <div className="space-y-2">
                        <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">
                          Recommended Next Steps
                        </h3>
                        <ul className="space-y-1.5 rounded-lg border border-line bg-wash px-4 py-3 text-xs text-slate-700">
                          {nextSteps.map((step, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-brand-soft text-[10px] font-bold text-brand-dark">
                                {idx + 1}
                              </span>
                              <span>{step}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    {/* Action bar */}
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-wash px-5 py-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleOpenInWorkspace(activeNotification)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-brand-dark px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1e40af]"
                        >
                          Open in Workspace
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAskAmu(activeNotification)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-success px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-success-dark"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          Ask AI
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleRead(activeNotification.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-semibold text-brand-dark transition-colors hover:bg-mist"
                      >
                        {isRead ? (
                          <>
                            <Mail className="h-3.5 w-3.5" /> Mark unread
                          </>
                        ) : (
                          <>
                            <MailOpen className="h-3.5 w-3.5" /> Mark read
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })()
            )}
          </section>
        </div>
      )}
    </div>
  );
};
