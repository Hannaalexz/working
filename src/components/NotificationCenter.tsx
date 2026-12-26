import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Boxes,
  CheckCheck,
  Clock,
  FileText,
  RefreshCw,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import {
  WORKSPACE_SETTINGS_EVENT,
  loadWorkspaceSettings,
  type NotificationSettings,
} from '../lib/workspaceSettings.ts';
import {
  loadReadNotificationIds,
  saveReadNotificationIds,
  subscribeReadNotificationChanges,
} from '../lib/notificationReadState.ts';
import type { NavigationKey } from '../navigation.ts';
import type { WorkspaceNotification } from '../types/enterprise.ts';

interface Props {
  authUid: string;
  branchFilter: string;
  onNavigate: (key: NavigationKey) => void;
  onViewAll?: () => void;
  onOpenDetail?: (notificationId: string) => void;
}

type CategoryFilter = 'all' | 'stock' | 'customer' | 'warranty' | 'quotation' | 'requirement' | 'opportunity' | 'tender';

function categoryIcon(category: WorkspaceNotification['category']) {
  switch (category) {
    case 'stock':
      return <Boxes className="h-3.5 w-3.5 text-amber-700" />;
    case 'customer':
      return <Users className="h-3.5 w-3.5 text-[#1748a8]" />;
    case 'warranty':
      return <Wrench className="h-3.5 w-3.5 text-[#066862]" />;
    case 'quotation':
    case 'requirement':
      return <FileText className="h-3.5 w-3.5 text-[#1d4ed8]" />;
    case 'opportunity':
    case 'tender':
      return <Clock className="h-3.5 w-3.5 text-amber-700" />;
    default:
      return <AlertTriangle className="h-3.5 w-3.5 text-slate-600" />;
  }
}

function severityStyle(severity: WorkspaceNotification['severity']): {
  badge: string;
  dot: string;
  row: string;
} {
  if (severity === 'critical') {
    return {
      badge: 'bg-red-100 text-red-800 border-red-200',
      dot: 'bg-red-500',
      row: 'border-l-red-500',
    };
  }
  if (severity === 'warning') {
    return {
      badge: 'bg-amber-100 text-amber-900 border-amber-200',
      dot: 'bg-amber-500',
      row: 'border-l-amber-500',
    };
  }
  return {
    badge: 'bg-[#e2ecfa] text-[#173f78] border-[#b7cef0]',
    dot: 'bg-[#2563eb]',
    row: 'border-l-[#2563eb]',
  };
}

export const NotificationCenter: React.FC<Props> = ({
  authUid,
  branchFilter,
  onNavigate,
  onViewAll,
  onOpenDetail,
}) => {
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<WorkspaceNotification[]>([]);
  const [notifSettings, setNotifSettings] = useState<NotificationSettings>(
    () => loadWorkspaceSettings().notifications,
  );
  const [isDemoData, setIsDemoData] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<CategoryFilter>('all');
  const [readIds, setReadIds] = useState<Set<string>>(() => loadReadNotificationIds(authUid));
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setReadIds(loadReadNotificationIds(authUid));
    return subscribeReadNotificationChanges(authUid, (nextIds) => {
      setReadIds(nextIds);
    });
  }, [authUid]);

  const fetchNotifications = useCallback(async () => {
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
      }>(`/api/notifications${qs}`, { method: 'GET' });
      setNotifications(Array.isArray(res.notifications) ? res.notifications : []);
      setIsDemoData(Boolean(res.isDemoData));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load notifications.');
    } finally {
      setLoading(false);
    }
  }, [branchFilter]);

  useEffect(() => {
    void fetchNotifications();
    const timer = window.setInterval(() => {
      void fetchNotifications();
    }, 120_000);
    return () => window.clearInterval(timer);
  }, [fetchNotifications]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  useEffect(() => {
    const syncSettings = () => setNotifSettings(loadWorkspaceSettings().notifications);
    window.addEventListener(WORKSPACE_SETTINGS_EVENT, syncSettings);
    return () => window.removeEventListener(WORKSPACE_SETTINGS_EVENT, syncSettings);
  }, []);

  const enabledNotifications = useMemo(
    () =>
      notifications.filter((n) => {
        if (n.category === 'stock') return notifSettings.stockAlerts;
        if (n.category === 'customer') return notifSettings.customerAlerts;
        if (n.category === 'warranty') return notifSettings.warrantyAlerts;
        if (n.category === 'quotation') return notifSettings.quotationAlerts;
        if (n.category === 'tender' || n.category === 'opportunity' || n.category === 'requirement') {
          return notifSettings.tenderAlerts;
        }
        return true;
      }),
    [notifications, notifSettings],
  );

  const unreadCount = useMemo(
    () => enabledNotifications.filter((n) => !readIds.has(n.id)).length,
    [enabledNotifications, readIds],
  );

  const criticalUnreadCount = useMemo(
    () => enabledNotifications.filter((n) => !readIds.has(n.id) && n.severity === 'critical').length,
    [enabledNotifications, readIds],
  );

  const visibleItems = useMemo(() => {
    if (filter === 'all') return enabledNotifications;
    return enabledNotifications.filter((n) => n.category === filter);
  }, [enabledNotifications, filter]);

  const markRead = (id: string) => {
    setReadIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      saveReadNotificationIds(authUid, next);
      return next;
    });
  };

  const markAllRead = () => {
    setReadIds((prev) => {
      const next = new Set(prev);
      for (const n of notifications) next.add(n.id);
      saveReadNotificationIds(authUid, next);
      return next;
    });
  };

  const handleOpenNotification = (n: WorkspaceNotification) => {
    markRead(n.id);
    setOpen(false);
    if (onOpenDetail) {
      onOpenDetail(n.id);
      return;
    }
    onNavigate((n.destination as NavigationKey) || 'home');
  };

  const filterChips: Array<{ id: CategoryFilter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'stock', label: 'Stock' },
    { id: 'customer', label: 'Customers' },
    { id: 'warranty', label: 'Warranty' },
    { id: 'quotation', label: 'Quotes' },
    { id: 'requirement', label: 'Requests (RFP)' },
    { id: 'opportunity', label: 'Opportunities' },
    { id: 'tender', label: 'Tenders' },
  ];

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        aria-label={`Notifications (${unreadCount} unread)`}
        aria-expanded={open}
        onClick={() => {
          setOpen((v) => !v);
          if (!open) void fetchNotifications();
        }}
        className="relative inline-flex items-center justify-center rounded-lg border border-[#b8cde8] bg-[#e4edf9] p-1.5 text-[#173f78] transition-colors hover:bg-[#d4e3f7]"
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span
            className={`absolute -right-1.5 -top-1.5 inline-flex min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-bold text-white shadow-xs ${
              criticalUnreadCount > 0 ? 'bg-red-600' : 'bg-amber-600'
            }`}
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Workspace notifications"
          className="absolute right-0 mt-2 w-[24rem] max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-[#b4cae6] bg-[#f8fbff] shadow-xl z-40"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#c5d7ee] bg-[#e8f0fa] px-4 py-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-bold text-[#0e2647]">
                <span>Notifications</span>
                {unreadCount > 0 && (
                  <span className="rounded-full bg-[#173f78] px-2 py-0.5 text-[10px] font-bold text-white">
                    {unreadCount} new
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#4a6588]">
                {isDemoData
                  ? 'Sample demo alerts — low stock, quiet customers & follow-ups.'
                  : 'Authorized alerts for your branch and role.'}
              </p>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                title="Refresh alerts"
                onClick={() => void fetchNotifications()}
                disabled={loading}
                className="rounded-md p-1.5 text-[#2b4d78] hover:bg-white/70 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                title="Close notifications"
                onClick={() => setOpen(false)}
                className="rounded-md p-1.5 text-[#2b4d78] hover:bg-white/70"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-b border-[#d4e2f3] bg-white px-3 py-2">
            <div className="flex flex-wrap gap-1">
              {filterChips.map((chip) => {
                const count =
                  chip.id === 'all'
                    ? notifications.length
                    : notifications.filter((n) => n.category === chip.id).length;
                if (chip.id !== 'all' && count === 0) return null;
                const active = filter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setFilter(chip.id)}
                    className={`rounded-md px-2 py-1 text-[10px] font-semibold transition-colors ${
                      active
                        ? 'bg-[#1d4ed8] text-white'
                        : 'bg-[#edf3fb] text-[#2c4a73] hover:bg-[#dce8f8]'
                    }`}
                  >
                    {chip.label} ({count})
                  </button>
                );
              })}
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={markAllRead}
                className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold text-[#066862] hover:underline"
              >
                <CheckCheck className="h-3 w-3" />
                Mark all read
              </button>
            )}
          </div>

          <div className="max-h-96 overflow-y-auto divide-y divide-[#dde8f5]">
            {error && (
              <div className="p-4 text-xs text-red-700 bg-red-50">{error}</div>
            )}
            {!error && loading && notifications.length === 0 && (
              <div className="p-5 text-center text-xs text-slate-500">Checking stock and alerts…</div>
            )}
            {!error && !loading && visibleItems.length === 0 && (
              <div className="p-6 text-center text-xs text-slate-500">
                No alerts in this category right now. You are all caught up.
              </div>
            )}
            {visibleItems.map((n) => {
              const isRead = readIds.has(n.id);
              const style = severityStyle(n.severity);
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => handleOpenNotification(n)}
                  className={`w-full border-l-4 px-3.5 py-3 text-left transition-colors hover:bg-[#edf4fc] ${style.row} ${
                    isRead ? 'bg-white opacity-75' : 'bg-[#f4f8ff]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <span className="mt-0.5 shrink-0">{categoryIcon(n.category)}</span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          {!isRead && (
                            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${style.dot}`} />
                          )}
                          <span className="truncate text-xs font-bold text-[#0e2647]">{n.title}</span>
                        </div>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-[#355175]">{n.summary}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
                          <span className={`rounded border px-1.5 py-0.5 font-semibold capitalize ${style.badge}`}>
                            {n.severity}
                          </span>
                          <span>{n.category}</span>
                          {n.branchId && <span>· {n.branchId.replace(/^branch_/, '').replace(/_/g, ' ')}</span>}
                          {isDemoData && <span className="text-amber-700">· Demo</span>}
                        </div>
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {onViewAll && (
            <div className="border-t border-[#c5d7ee] bg-[#eef4fc] px-3 py-2">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onViewAll();
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#1748a8] border border-[#bfd3ed] transition-colors hover:bg-[#e4edf9]"
              >
                Open Notifications Page
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
