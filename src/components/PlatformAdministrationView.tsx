import { type Theme } from './ui/ThemePicker.tsx';
import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Building2,
  Check,
  Pencil,
  ScrollText,
  Settings2,
  Trash2,
  Users,
  ChevronLeft,
  ChevronRight,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { getDepartmentLabel, type DepartmentDefinition } from '../lib/departments.ts';
import { useToast } from './ui/ToastProvider.tsx';
import { apiRequestJson } from '../lib/firebase.ts';
import { ACTIONS } from '../lib/terminology.ts';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import { type WorkspaceDataset } from '../services/enterpriseData.ts';
import {
  ALL_AGENT_KEYS,
  ALL_ROLES,
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type AgentKey,
  type AmuGroup,
  type AuditEventCategory,
  type AuditEventOutcome,
  type AuditLog,
  type AuthContext,
  type RetentionPolicyConfig,
  type RolePermissions,
  type UserWorkspacePreferences,
} from '../types/enterprise.ts';
import {
  EmptyState,
  FilterSelect,
  PageHeader,
  PaginationControls,
  SearchField,
  StatusBadge,
  SystemNotice,
  ViewTabs,
} from './ui/WorkspacePrimitives.tsx';

export type AdministrationMode = 'users' | 'departments' | 'roles' | 'audit' | 'settings';

interface Props {
  mode: AdministrationMode;
  data: WorkspaceDataset;
  authContext: AuthContext;
  branchFilter: string;
  onPreferencesUpdated?: (prefs: UserWorkspacePreferences) => void;
  onThemeChange?: (next: Theme) => void;
  onOpenDepartments?: () => void;
}

interface DirectoryUser {
  uid: string;
  email: string;
  displayName: string;
  role: EnterpriseRole;
  groupIds?: string[];
  invitedPending?: boolean;
  branchId: string;
  allowedBranchIds?: string[];
  active: boolean;
  provisioned?: boolean;
  version?: number;
  updatedAt: string;
  updatedByUid?: string;
  lastChangeReason?: string;
}

interface UserDirectoryResponse {
  users?: DirectoryUser[];
  groups?: AmuGroup[];
}

interface GroupsResponse {
  groups?: AmuGroup[];
}

interface GroupMutationResponse {
  group?: AmuGroup;
}

interface AssignmentResponse {
  assignment?: DirectoryUser;
}

interface HealthResponse {
  status?: string;
  service?: string;
  port?: number;
  dataSourceMode?: string;
  aiConfigured?: boolean;
  aiModel?: string;
  authBackend?: string;
  authDurable?: boolean;
  authReadinessError?: string | null;
  nodeEnv?: string;
  serverTime?: string;
}

const PERMISSION_GROUPS: Array<{
  title: string;
  rows: Array<{ key: keyof RolePermissions; label: string; description: string }>;
}> = [
  {
    title: 'Customer information',
    rows: [
      {
        key: 'viewCustomerPii',
        label: 'Customer personal information',
        description: 'View contact names, email addresses, and phone numbers where recorded.',
      },
    ],
  },
  {
    title: 'Sales intelligence',
    rows: [
      {
        key: 'createQuotations',
        label: 'Prepare advisory quotations',
        description: 'Advisory drafts only. Official quotations, pricing locks, and sales orders remain in Odoo 18.',
      },
      {
        key: 'approveQuotations',
        label: 'Review advisory quotation drafts',
        description: 'Internal advisory review only. Official commercial and discount approvals belong in Odoo 18.',
      },
      {
        key: 'approveOutreach',
        label: 'Review customer outreach drafts',
        description: 'Prepare and review outreach drafts where channel consent exists. Never sends outreach automatically.',
      },
    ],
  },
  {
    title: 'Products, inventory, and finance',
    rows: [
      {
        key: 'manageInventory',
        label: 'Manage inventory',
        description: 'View stock and forecasts. With both Products and Inventory access, add local products and opening stock.',
      },
      {
        key: 'approvePurchaseOrders',
        label: 'Review replenishment proposals',
        description: 'Advisory purchase review only. Official purchase orders and approvals belong in Odoo 18.',
      },
      {
        key: 'viewCostsAndMargins',
        label: 'Costs and margins',
        description: 'View restricted cost, valuation, and margin information.',
      },
    ],
  },
  {
    title: 'Assets and service',
    rows: [
      {
        key: 'manageAssetsAndService',
        label: 'Asset and service information',
        description: 'Access installed-base assessment and recorded service information.',
      },
    ],
  },
  {
    title: 'Reporting and administration',
    rows: [
      {
        key: 'exportReports',
        label: 'Export reports',
        description: 'Export reports from the currently authorized data scope.',
      },
      {
        key: 'manageUsersAndIntegrations',
        label: 'Manage integrations',
        description: 'View integration diagnostics; user-directory administration is System Administrator-only.',
      },
      {
        key: 'viewAuditLogs',
        label: 'View audit records',
        description: 'Read server-generated audit events within the server-authorized scope.',
      },
    ],
  },
];

function isValidDate(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function formatAuditDate(value: unknown): string {
  return isValidDate(value) ? new Date(value).toLocaleString() : 'Date unavailable';
}

export function PlatformAdministrationView({
  mode,
  data,
  authContext,
  branchFilter,
  onPreferencesUpdated,
  onThemeChange,
  onOpenDepartments,
}: Props) {
  if (mode === 'users' || mode === 'departments' || mode === 'roles') {
    return (
      <UsersAccessWorkspace
        initialTab={mode === 'roles' ? 'roles' : mode === 'departments' ? 'departments' : 'users'}
        data={data}
        authContext={authContext}
      />
    );
  }
  if (mode === 'audit') {
    return (
      <AuditLogsView
        authContext={authContext}
        branchFilter={branchFilter}
        branches={data.branches}
      />
    );
  }
  return (
    <PlatformSettingsView
      data={data}
      authContext={authContext}
      onOpenDepartments={onOpenDepartments}
    />
  );
}

type AccessTab = 'users' | 'departments' | 'roles';

function notifyDepartmentsUpdated() {
  window.dispatchEvent(new Event('si:departments-updated'));
}

function UsersAccessWorkspace({
  initialTab,
  data,
  authContext,
}: {
  initialTab: AccessTab;
  data: WorkspaceDataset;
  authContext: AuthContext;
}) {
  const canManageUsers = authContext.role === EnterpriseRole.SYSTEM_ADMIN;
  const canManageRoles = Boolean(authContext.permissions.manageUsersAndIntegrations);
  const canManageDepartments = Boolean(authContext.permissions.manageUsersAndIntegrations);

  const resolveTab = useCallback(
    (requested: AccessTab): AccessTab => {
      if (requested === 'departments' && canManageDepartments) return 'departments';
      if (requested === 'roles' && canManageRoles) return 'roles';
      if (canManageUsers) return 'users';
      if (canManageDepartments) return 'departments';
      return 'roles';
    },
    [canManageDepartments, canManageRoles, canManageUsers],
  );

  const [tab, setTab] = useState<AccessTab>(() => resolveTab(initialTab));

  useEffect(() => {
    setTab(resolveTab(initialTab));
  }, [initialTab, resolveTab]);

  const tabItems = [
    ...(canManageUsers ? [{ id: 'users' as const, label: 'Users' }] : []),
    ...(canManageDepartments ? [{ id: 'departments' as const, label: 'Departments' }] : []),
    ...(canManageRoles ? [{ id: 'roles' as const, label: 'Access Groups' }] : []),
  ];

  return (
    <div className="space-y-4">
      {tabItems.length > 1 && (
        <div className="amu-access-tabs">
          <ViewTabs
            label="Users & Access sections"
            activeId={tab}
            onChange={setTab}
            items={tabItems}
          />
        </div>
      )}
      {tab === 'users' && canManageUsers ? (
        <UserManagementView data={data} authContext={authContext} />
      ) : tab === 'departments' && canManageDepartments ? (
        <DepartmentsManagementView />
      ) : (
        <RolesPermissionsView authContext={authContext} />
      )}
    </div>
  );
}

const AGENT_LABELS: Record<AgentKey, string> = {
  sales: 'Sales Intelligence',
  product: 'Product & Solution',
  customer: 'Customer Intelligence',
  inventory: 'Inventory & Demand',
  assets: 'Asset & Service',
  executive: 'Executive Intelligence',
};

function UserManagementView({
  data,
  authContext,
}: {
  data: WorkspaceDataset;
  authContext: AuthContext;
}) {
  const toast = useToast();
  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [groups, setGroups] = useState<AmuGroup[]>([]);
  const [departments, setDepartments] = useState<DepartmentDefinition[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [editingUid, setEditingUid] = useState('');
  const [draftRole, setDraftRole] = useState<EnterpriseRole>(EnterpriseRole.AUDITOR);
  const [draftGroupIds, setDraftGroupIds] = useState<string[]>([]);
  const [draftBranchId, setDraftBranchId] = useState('');
  const [draftAllowedBranchIds, setDraftAllowedBranchIds] = useState<string[]>([]);
  const [draftActive, setDraftActive] = useState(true);
  const [reason, setReason] = useState('');

  const [showInviteForm, setShowInviteForm] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteGroupIds, setInviteGroupIds] = useState<string[]>(['group_sales_rep']);
  const [inviteBranchId, setInviteBranchId] = useState('');
  const [inviteReason, setInviteReason] = useState('');
  const [inviting, setInviting] = useState(false);

  const canManageUsers = authContext.role === EnterpriseRole.SYSTEM_ADMIN;
  const loadDepartments = useCallback(async () => {
    try {
      const payload = await apiRequestJson<{ departments?: DepartmentDefinition[] }>(
        '/api/admin/departments',
        { method: 'GET' },
      );
      if (Array.isArray(payload?.departments)) {
        setDepartments(payload.departments);
      }
    } catch {
      // Fallback to data.branches if admin department endpoint is momentarily unavailable
    }
  }, []);

  const loadUsers = useCallback(async () => {
    if (!canManageUsers) return;
    setLoading(true);
    setError('');
    try {
      const [payload] = await Promise.all([
        apiRequestJson<UserDirectoryResponse>('/api/admin/users', { method: 'GET' }),
        loadDepartments(),
      ]);
      if (!Array.isArray(payload?.users)) {
        throw new Error('The server user-directory response was incomplete.');
      }
      setUsers(payload.users);
      if (Array.isArray(payload.groups)) {
        setGroups(payload.groups);
      }
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : 'Unable to load the server user directory.',
      );
    } finally {
      setLoading(false);
    }
  }, [canManageUsers, loadDepartments]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    const handleSync = () => {
      void loadDepartments();
    };
    window.addEventListener('si:departments-updated', handleSync);
    return () => window.removeEventListener('si:departments-updated', handleSync);
  }, [loadDepartments]);

  const departmentMap = useMemo(() => {
    const map = new Map<string, DepartmentDefinition>();
    for (const dept of departments) {
      map.set(dept.id, dept);
    }
    return map;
  }, [departments]);

  const getDeptName = useCallback(
    (id: string | undefined | null) => {
      const clean = (id || '').trim();
      const live = departmentMap.get(clean);
      if (live) return live.name;
      const fromBranch = data.branches.find((b) => b.id === clean);
      return getDepartmentLabel(clean, fromBranch?.name);
    },
    [data.branches, departmentMap],
  );

  const activeBranchOptions = useMemo(() => {
    if (departments.length > 0) {
      return departments
        .filter((dept) => dept.active !== false)
        .map((dept) => ({
          id: dept.id,
          label: `${dept.name} (${dept.code})`,
        }));
    }
    return data.branches.map((branch) => ({
      id: branch.id,
      label: `${getDepartmentLabel(branch.id, branch.name)} (${branch.warehouseCode})`,
    }));
  }, [data.branches, departments]);

  const branchOptions = useMemo(() => {
    const options = [...activeBranchOptions];
    const known = new Set(options.map((branch) => branch.id));
    for (const dept of departments) {
      if (!known.has(dept.id)) {
        known.add(dept.id);
        options.push({
          id: dept.id,
          label: `${dept.name} (${dept.code}) · inactive`,
        });
      }
    }
    for (const user of users) {
      if (!known.has(user.branchId)) {
        known.add(user.branchId);
        options.push({
          id: user.branchId,
          label: `${getDeptName(user.branchId)} (existing assignment)`,
        });
      }
    }
    return options;
  }, [activeBranchOptions, departments, getDeptName, users]);

  useEffect(() => {
    if (
      activeBranchOptions.length > 0 &&
      (!inviteBranchId || !activeBranchOptions.some((b) => b.id === inviteBranchId))
    ) {
      setInviteBranchId(activeBranchOptions[0].id);
    }
  }, [activeBranchOptions, inviteBranchId]);

  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);

  const visibleUsers = useMemo(() => {
    const query = search.trim().toLowerCase();
    return users.filter((user) => {
      const groupNames = (user.groupIds ?? [])
        .map((id) => groupMap.get(id)?.name ?? id)
        .join(' ');
      const textMatches =
        !query ||
        `${user.displayName} ${user.email} ${user.role} ${groupNames} ${user.branchId}`.toLowerCase().includes(query);
      const statusMatches =
        statusFilter === 'all' ||
        (statusFilter === 'active' ? user.active : !user.active);
      return textMatches && statusMatches;
    });
  }, [groupMap, search, statusFilter, users]);
  const userPage = usePaginatedItems(visibleUsers, 10);

  function startEditing(user: DirectoryUser) {
    setEditingUid(user.uid);
    setDraftRole(user.role);
    setDraftGroupIds(user.groupIds ? [...user.groupIds] : []);
    setDraftBranchId(user.branchId);
    setDraftAllowedBranchIds(
      Array.from(new Set([user.branchId, ...(user.allowedBranchIds ?? [])])),
    );
    setDraftActive(user.active);
    setReason('');
    setError('');
  }

  function toggleDraftGroup(groupId: string) {
    setDraftGroupIds((current) =>
      current.includes(groupId) ? current.filter((id) => id !== groupId) : [...current, groupId],
    );
  }

  function toggleInviteGroup(groupId: string) {
    setInviteGroupIds((current) =>
      current.includes(groupId) ? current.filter((id) => id !== groupId) : [...current, groupId],
    );
  }

  function toggleAllowedBranch(branchId: string) {
    setDraftAllowedBranchIds((current) =>
      current.includes(branchId)
        ? current.filter((id) => id !== branchId && id !== draftBranchId)
        : [...current, branchId],
    );
  }

  async function provisionUser() {
    if (!inviteEmail.trim()) {
      setError('Enter the employee email address.');
      return;
    }
    if (inviteGroupIds.length === 0) {
      setError('Select at least one access group.');
      return;
    }
    if (inviteReason.trim().length < 3) {
      setError('Enter a reason of at least 3 characters.');
      return;
    }
    setInviting(true);
    setError('');
    try {
      const payload = await apiRequestJson<AssignmentResponse>('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          email: inviteEmail.trim(),
          displayName: inviteName.trim() || undefined,
          groupIds: inviteGroupIds,
          branchId: inviteBranchId || undefined,
          active: true,
          reason: inviteReason.trim(),
        }),
      });
      if (!payload?.assignment) {
        throw new Error('Server did not return the new user record.');
      }
      setUsers((current) => [
        payload.assignment!,
        ...current.filter((u) => u.uid !== payload.assignment!.uid),
      ]);
      toast.success(`Added ${payload.assignment.email} to ${getDeptName(payload.assignment.branchId)}.`);
      setInviteEmail('');
      setInviteName('');
      setInviteReason('');
      setShowInviteForm(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to add user.';
      setError(msg);
      toast.error(msg);
    } finally {
      setInviting(false);
    }
  }

  async function saveAssignment() {
    const target = users.find((user) => user.uid === editingUid);
    if (!target) {
      setError('Select a user before saving.');
      return;
    }
    if (target.uid === authContext.uid) {
      setError('Administrators cannot modify their own assignment.');
      return;
    }
    if (!reason.trim() || reason.trim().length < 3) {
      setError('Enter a reason of at least 3 characters.');
      return;
    }
    if (!draftBranchId.trim()) {
      setError('Select a primary department.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const bodyPayload: Record<string, unknown> = {
        email: target.email,
        displayName: target.displayName,
        branchId: draftBranchId,
        allowedBranchIds: Array.from(
          new Set([draftBranchId, ...draftAllowedBranchIds]),
        ),
        active: draftActive,
        reason: reason.trim(),
      };
      if (draftGroupIds.length > 0) {
        bodyPayload.groupIds = draftGroupIds;
      } else {
        bodyPayload.role = draftRole;
      }
      const payload = await apiRequestJson<AssignmentResponse>(
        `/api/admin/users/${encodeURIComponent(target.uid)}/assignment`,
        {
          method: 'PUT',
          body: JSON.stringify(bodyPayload),
        },
      );
      if (!payload?.assignment) {
        throw new Error('The server did not confirm the user update.');
      }
      setUsers((current) =>
        current.map((user) =>
          user.uid === payload.assignment?.uid ? payload.assignment : user,
        ),
      );
      toast.success(`Updated access for ${payload.assignment.displayName}.`);
      setEditingUid('');
    } catch (saveError) {
      const msg = saveError instanceof Error ? saveError.message : 'Unable to update user assignment.';
      setError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  }

  if (!canManageUsers) {
    return (
      <div className="space-y-4">
        <PageHeader icon={<Users />} title="Users & Access" subtitle="Users, departments, and group memberships are managed by Platform Administrators." />
        <SystemNotice tone="warning" title="Restricted administration">
          The existing user-directory and assignment APIs require Platform Administrator authorization. No client-side
          user database or alternate role-management path is available.
        </SystemNotice>
      </div>
    );
  }

  const selectedUser = users.find((user) => user.uid === editingUid);

  return (
    <div className="amu-admin space-y-4">
      <PageHeader
        icon={<Users />}
        title="Users"
        subtitle="Add users and assign their department and access group."
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setEditingUid('');
                setError('');
                setShowInviteForm((open) => !open);
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
            >
              <UserPlus className="h-4 w-4" />
              {showInviteForm ? 'Close' : ACTIONS.addUser}
            </button>
            <button
              type="button"
              title="Refresh users"
              aria-label="Refresh users"
              onClick={() => void loadUsers()}
              disabled={loading}
              className="inline-flex items-center justify-center rounded-md border border-edge bg-wash p-2 text-slate-700 hover:bg-brand-soft disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        }
      />

      {error && <SystemNotice tone="error">{error}</SystemNotice>}

      {showInviteForm && (
        <section className="space-y-4 rounded-xl border border-brand-line bg-surface p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-ink">Add User</h2>
            <button
              type="button"
              aria-label="Close add user form"
              onClick={() => setShowInviteForm(false)}
              className="rounded-md p-1 text-slate-500 hover:bg-wash hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <label className="space-y-1 text-xs font-medium text-slate-700">
              Email <span className="text-danger">*</span>
              <input
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="name@company.com"
                className="block w-full rounded-md border border-edge bg-wash px-3 py-2 text-sm font-normal"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              Full Name
              <input
                type="text"
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
                placeholder="Optional"
                className="block w-full rounded-md border border-edge bg-wash px-3 py-2 text-sm font-normal"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              Department
              <select
                value={inviteBranchId}
                onChange={(e) => setInviteBranchId(e.target.value)}
                className="block w-full rounded-md border border-edge bg-wash px-3 py-2 text-sm font-normal"
              >
                {activeBranchOptions.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="space-y-2 md:col-span-3">
              <div className="text-xs font-medium text-slate-700">Access Groups</div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {groups.map((g) => (
                  <label
                    key={g.id}
                    className="flex cursor-pointer items-center gap-2 rounded-lg border border-line bg-wash/60 px-3 py-2 text-xs text-slate-700 hover:border-brand/40"
                  >
                    <input
                      type="checkbox"
                      checked={inviteGroupIds.includes(g.id)}
                      onChange={() => toggleInviteGroup(g.id)}
                      className="rounded border-edge text-brand focus:ring-brand/20"
                    />
                    <span className="font-medium text-ink">{g.name}</span>
                  </label>
                ))}
              </div>
            </div>
            <label className="space-y-1 text-xs font-medium text-slate-700 md:col-span-3">
              Reason <span className="font-normal text-slate-500">(required)</span>
              <input
                type="text"
                value={inviteReason}
                onChange={(e) => setInviteReason(e.target.value)}
                placeholder="e.g. New team member onboarding"
                className="block w-full rounded-md border border-edge bg-wash px-3 py-2 text-sm font-normal"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowInviteForm(false)}
              disabled={inviting}
              className="rounded-md border border-edge bg-wash px-3 py-2 text-xs font-medium text-slate-700 hover:bg-brand-soft"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void provisionUser()}
              disabled={inviting || inviteReason.trim().length < 3 || inviteGroupIds.length === 0}
              className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {inviting ? 'Adding…' : 'Add User'}
            </button>
          </div>
        </section>
      )}

      <section className="rounded-xl border border-line bg-surface">
        <div className="flex flex-col gap-3 border-b border-edge p-3.5 sm:flex-row sm:items-center sm:justify-between">
          <SearchField
            label="Search users"
            value={search}
            onChange={setSearch}
            placeholder="Search name, email, group, or department"
            className="min-w-0 flex-1 sm:max-w-md"
          />
          <FilterSelect
            label="Filter by status"
            value={statusFilter}
            onChange={(value) => setStatusFilter(value as typeof statusFilter)}
            options={[
              { value: 'all', label: 'All statuses' },
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Inactive' },
            ]}
            className="sm:w-44"
          />
        </div>

        {loading ? (
          <div className="p-6 text-sm text-slate-600" role="status">Loading users…</div>
        ) : visibleUsers.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title={users.length === 0 ? 'No users yet' : 'No matching users'}
              description={users.length === 0 ? 'Add a user to get started.' : 'Try adjusting your search or status filter.'}
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-sm">
              <thead className="bg-brand-soft text-xs uppercase tracking-wide text-slate-700">
                <tr>
                  <th className="px-4 py-3 font-semibold">User</th>
                  <th className="px-4 py-3 font-semibold">Access Group</th>
                  <th className="px-4 py-3 font-semibold">Department</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 text-right font-semibold">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {userPage.pageItems.map((user) => {
                  const userGroups = (user.groupIds ?? []).map((gid) => groupMap.get(gid)?.name ?? gid);
                  return (
                    <tr key={user.uid} className={editingUid === user.uid ? 'bg-brand-soft/70' : 'hover:bg-brand-soft/40'}>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-ink">{user.displayName}</span>
                          {user.uid === authContext.uid && <StatusBadge tone="info">You</StatusBadge>}
                          {user.invitedPending && <StatusBadge tone="neutral">Pending</StatusBadge>}
                        </div>
                        <div className="text-xs text-slate-500">{user.email}</div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {userGroups.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {userGroups.map((name) => (
                              <span
                                key={name}
                                className="rounded border border-brand/15 bg-brand-soft px-1.5 py-0.5 font-medium text-brand"
                              >
                                {name}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-slate-600">{user.role}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        <div className="font-medium text-ink">{getDeptName(user.branchId)}</div>
                        {user.allowedBranchIds && user.allowedBranchIds.length > 1 && (
                          <div className="text-slate-500">
                            +{user.allowedBranchIds.length - 1} more
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge tone={user.active ? 'success' : 'neutral'}>
                          {user.active ? 'Active' : 'Inactive'}
                        </StatusBadge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          title={`Edit ${user.displayName}`}
                          aria-label={`Edit ${user.displayName}`}
                          onClick={() => {
                            setShowInviteForm(false);
                            startEditing(user);
                          }}
                          className="rounded-md border border-edge bg-wash p-1.5 text-slate-700 hover:bg-brand-soft hover:text-brand"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {!loading && visibleUsers.length > 0 && (
          <PaginationControls
            page={userPage.page}
            pageCount={userPage.pageCount}
            pageSize={userPage.pageSize}
            totalItems={userPage.totalItems}
            onPageChange={userPage.setPage}
            label="users"
          />
        )}
      </section>

      {selectedUser && (
        <section className="space-y-4 rounded-xl border border-brand-line bg-surface p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-ink">Edit: {selectedUser.displayName}</h2>
              <p className="text-xs text-slate-500">{selectedUser.email}</p>
            </div>
            <button
              type="button"
              aria-label="Close edit user form"
              onClick={() => setEditingUid('')}
              className="rounded-md p-1 text-slate-500 hover:bg-wash hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {selectedUser.uid === authContext.uid && (
            <SystemNotice tone="warning">
              You cannot edit your own access. Ask another administrator to make changes to your account.
            </SystemNotice>
          )}
          <fieldset
            disabled={saving || selectedUser.uid === authContext.uid}
            className="grid gap-4 md:grid-cols-2 disabled:opacity-60"
          >
            <div className="space-y-2 md:col-span-2">
              <div className="text-xs font-medium text-slate-700">Access Groups</div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {groups.map((g) => (
                  <label
                    key={g.id}
                    className="flex cursor-pointer items-center gap-2 rounded-lg border border-line bg-wash/60 px-3 py-2 text-xs text-slate-700 hover:border-brand/40"
                  >
                    <input
                      type="checkbox"
                      checked={draftGroupIds.includes(g.id)}
                      onChange={() => toggleDraftGroup(g.id)}
                      className="rounded border-edge text-brand focus:ring-brand/20"
                    />
                    <span className="font-medium text-ink">{g.name}</span>
                  </label>
                ))}
              </div>
            </div>
            {draftGroupIds.length === 0 && (
              <label className="space-y-1 text-xs font-medium text-slate-700">
                Role
                <select
                  value={draftRole}
                  onChange={(event) => setDraftRole(event.target.value as EnterpriseRole)}
                  className="block w-full rounded-md border border-edge bg-wash px-3 py-2 text-sm"
                >
                  {ALL_ROLES.map((role) => <option key={role} value={role}>{role}</option>)}
                </select>
              </label>
            )}
            <label className="space-y-1 text-xs font-medium text-slate-700">
              Primary Department
              <select
                value={draftBranchId}
                onChange={(event) => {
                  const nextBranchId = event.target.value;
                  setDraftBranchId(nextBranchId);
                  setDraftAllowedBranchIds((current) => Array.from(new Set([...current, nextBranchId])));
                }}
                className="block w-full rounded-md border border-edge bg-wash px-3 py-2 text-sm"
              >
                {branchOptions.map((branch) => <option key={branch.id} value={branch.id}>{branch.label}</option>)}
              </select>
            </label>
            <div className="space-y-2 md:col-span-2">
              <div className="text-xs font-medium text-slate-700">Additional Departments</div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {branchOptions.map((branch) => (
                  <label key={branch.id} className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={draftAllowedBranchIds.includes(branch.id) || branch.id === draftBranchId}
                      disabled={branch.id === draftBranchId}
                      onChange={() => toggleAllowedBranch(branch.id)}
                      className="rounded border-edge text-brand focus:ring-brand/20"
                    />
                    {branch.label}{branch.id === draftBranchId ? ' (primary)' : ''}
                  </label>
                ))}
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 md:col-span-2">
              <input
                type="checkbox"
                checked={draftActive}
                onChange={(event) => setDraftActive(event.target.checked)}
                className="rounded border-edge text-brand focus:ring-brand/20"
              />
              Account active
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700 md:col-span-2">
              Reason <span className="font-normal text-slate-500">(required)</span>
              <input
                type="text"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={240}
                className="block w-full rounded-md border border-edge bg-wash px-3 py-2 text-sm font-normal"
                placeholder="Reason for this change"
              />
            </label>
          </fieldset>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingUid('')}
              disabled={saving}
              className="rounded-md border border-edge bg-wash px-3 py-2 text-xs font-medium text-slate-700 hover:bg-brand-soft disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void saveAssignment()}
              disabled={saving || selectedUser.uid === authContext.uid || reason.trim().length < 3}
              className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

interface DepartmentFormState {
  name: string;
  shortName: string;
  code: string;
  leadName: string;
  focusLabel: string;
  description: string;
  active: boolean;
}

const EMPTY_DEPARTMENT_FORM: DepartmentFormState = {
  name: '',
  shortName: '',
  code: '',
  leadName: '',
  focusLabel: '',
  description: '',
  active: true,
};

function DepartmentsManagementView() {
  const toast = useToast();
  const [departments, setDepartments] = useState<DepartmentDefinition[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [formMode, setFormMode] = useState<'closed' | 'create' | 'edit'>('closed');
  const [editingId, setEditingId] = useState('');
  const [form, setForm] = useState<DepartmentFormState>(EMPTY_DEPARTMENT_FORM);
  const [confirmDeleteId, setConfirmDeleteId] = useState('');
  const [deletingId, setDeletingId] = useState('');

  const loadDepartments = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const payload = await apiRequestJson<{ departments?: DepartmentDefinition[] }>(
        '/api/admin/departments',
        { method: 'GET' },
      );
      if (!Array.isArray(payload?.departments)) {
        throw new Error('The departments response was incomplete.');
      }
      setDepartments(payload.departments);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load departments.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDepartments();
  }, [loadDepartments]);

  function closeForm() {
    setFormMode('closed');
    setEditingId('');
    setForm(EMPTY_DEPARTMENT_FORM);
  }

  function openCreate() {
    setConfirmDeleteId('');
    setEditingId('');
    setForm(EMPTY_DEPARTMENT_FORM);
    setFormMode((current) => (current === 'create' ? 'closed' : 'create'));
    setError('');
  }

  function openEdit(dept: DepartmentDefinition) {
    setConfirmDeleteId('');
    setEditingId(dept.id);
    setForm({
      name: dept.name,
      shortName: dept.shortName || '',
      code: dept.code || '',
      leadName: dept.leadName || '',
      focusLabel: dept.focusLabel || '',
      description: dept.description || '',
      active: dept.active !== false,
    });
    setFormMode('edit');
    setError('');
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (form.name.trim().length < 2) {
      setError('Enter a department name of at least 2 characters.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const body = JSON.stringify({
        name: form.name.trim(),
        shortName: form.shortName.trim() || undefined,
        code: form.code.trim().toUpperCase() || undefined,
        leadName: form.leadName.trim(),
        focusLabel: form.focusLabel.trim(),
        description: form.description.trim(),
        active: form.active,
      });
      if (formMode === 'edit' && editingId) {
        const payload = await apiRequestJson<{ department: DepartmentDefinition }>(
          `/api/admin/departments/${encodeURIComponent(editingId)}`,
          { method: 'PUT', body },
        );
        setDepartments((current) =>
          current.map((dept) => (dept.id === payload.department.id ? payload.department : dept)),
        );
        toast.success(`Updated "${payload.department.name}".`);
      } else {
        const payload = await apiRequestJson<{ department: DepartmentDefinition }>(
          '/api/admin/departments',
          { method: 'POST', body },
        );
        setDepartments((current) => [...current, payload.department]);
        toast.success(`Added "${payload.department.name}".`);
      }
      closeForm();
      notifyDepartmentsUpdated();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save department.';
      setError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(dept: DepartmentDefinition) {
    setDeletingId(dept.id);
    setError('');
    try {
      await apiRequestJson(`/api/admin/departments/${encodeURIComponent(dept.id)}`, {
        method: 'DELETE',
      });
      setDepartments((current) => current.filter((item) => item.id !== dept.id));
      setConfirmDeleteId('');
      if (editingId === dept.id) closeForm();
      notifyDepartmentsUpdated();
      toast.success(`Removed "${dept.name}".`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not delete department.';
      setError(msg);
      toast.error(msg);
    } finally {
      setDeletingId('');
    }
  }

  return (
    <div className="amu-admin space-y-4">
      <PageHeader
        icon={<Building2 />}
        title="Departments"
        subtitle="Manage the departments used in sign-up, user assignments, and workspace filters."
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
            >
              <Plus className="h-4 w-4" />
              {formMode === 'create' ? 'Close' : 'Add Department'}
            </button>
            <button
              type="button"
              title="Refresh departments"
              aria-label="Refresh departments"
              onClick={() => void loadDepartments()}
              disabled={loading}
              className="inline-flex items-center justify-center rounded-md border border-edge bg-wash p-2 text-slate-700 hover:bg-brand-soft disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        }
      />

      {error && <SystemNotice tone="error">{error}</SystemNotice>}

      {formMode !== 'closed' && (
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 rounded-xl border border-brand-line bg-surface p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-ink">
              {formMode === 'edit' ? `Edit Department: ${form.name}` : 'Add Department'}
            </h2>
            <button
              type="button"
              aria-label="Close department form"
              onClick={closeForm}
              className="rounded-md p-1 text-slate-500 hover:bg-wash hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <label className="space-y-1 text-xs font-medium text-slate-700">
              Name <span className="text-danger">*</span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={form.name}
                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="e.g. Cybersecurity Solutions"
                className="block w-full rounded-md border border-edge bg-wash px-3 py-2 text-sm font-normal"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              Code <span className="font-normal text-slate-500">(auto if blank)</span>
              <input
                type="text"
                maxLength={20}
                value={form.code}
                onChange={(e) => setForm((prev) => ({ ...prev, code: e.target.value.toUpperCase() }))}
                placeholder="DEPT-CYB"
                className="block w-full rounded-md border border-edge bg-wash px-3 py-2 font-mono text-sm font-normal"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              Lead
              <input
                type="text"
                maxLength={80}
                value={form.leadName}
                onChange={(e) => setForm((prev) => ({ ...prev, leadName: e.target.value }))}
                placeholder="Lead name"
                className="block w-full rounded-md border border-edge bg-wash px-3 py-2 text-sm font-normal"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700 md:col-span-3">
              Description
              <input
                type="text"
                maxLength={300}
                value={form.description}
                onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                placeholder="Short summary shown when users choose their department."
                className="block w-full rounded-md border border-edge bg-wash px-3 py-2 text-sm font-normal"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) => setForm((prev) => ({ ...prev, active: e.target.checked }))}
                className="rounded border-edge text-brand focus:ring-brand/20"
              />
              Active
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={closeForm}
                disabled={saving}
                className="rounded-md border border-edge bg-wash px-3 py-2 text-xs font-medium text-slate-700 hover:bg-brand-soft"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || form.name.trim().length < 2}
                className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? 'Saving…' : formMode === 'edit' ? 'Save' : 'Add Department'}
              </button>
            </div>
          </div>
        </form>
      )}

      <section className="rounded-xl border border-line bg-surface">
        {loading ? (
          <div className="p-6 text-sm text-slate-600" role="status">Loading departments…</div>
        ) : departments.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No departments yet"
              description="Add your first department to organize users and data."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-sm">
              <thead className="bg-brand-soft text-xs uppercase tracking-wide text-slate-700">
                <tr>
                  <th className="px-4 py-3 font-semibold">Department</th>
                  <th className="px-4 py-3 font-semibold">Code</th>
                  <th className="px-4 py-3 font-semibold">Lead</th>
                  <th className="px-4 py-3 font-semibold">Users</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {departments.map((dept) => {
                  const isActive = dept.active !== false;
                  const isEditing = formMode === 'edit' && editingId === dept.id;
                  const isConfirmingDelete = confirmDeleteId === dept.id;
                  return (
                    <tr key={dept.id} className={isEditing ? 'bg-brand-soft/70' : 'hover:bg-brand-soft/40'}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-ink">{dept.name}</div>
                        {(dept.description || dept.focusLabel) && (
                          <div className="max-w-md truncate text-xs text-slate-500">
                            {dept.description || dept.focusLabel}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600">{dept.code}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{dept.leadName || '—'}</td>
                      <td className="px-4 py-3 text-xs font-medium text-ink">{dept.userCount ?? 0}</td>
                      <td className="px-4 py-3">
                        <StatusBadge tone={isActive ? 'success' : 'neutral'}>
                          {isActive ? 'Active' : 'Inactive'}
                        </StatusBadge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {isConfirmingDelete ? (
                          <div className="inline-flex items-center gap-1.5">
                            <span className="text-xs text-danger">Delete?</span>
                            <button
                              type="button"
                              disabled={deletingId === dept.id}
                              onClick={() => void handleDelete(dept)}
                              className="rounded-md bg-danger px-2.5 py-1 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
                            >
                              {deletingId === dept.id ? 'Removing…' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === dept.id}
                              onClick={() => setConfirmDeleteId('')}
                              className="rounded-md border border-edge bg-wash px-2 py-1 text-xs text-slate-700 hover:bg-brand-soft"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              title={`Edit ${dept.name}`}
                              aria-label={`Edit ${dept.name}`}
                              onClick={() => openEdit(dept)}
                              className="rounded-md border border-edge bg-wash p-1.5 text-slate-700 hover:bg-brand-soft hover:text-brand"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title={(dept.userCount ?? 0) > 0 ? 'Reassign users before deleting' : `Delete ${dept.name}`}
                              aria-label={`Delete ${dept.name}`}
                              disabled={(dept.userCount ?? 0) > 0 || departments.length <= 1}
                              onClick={() => {
                                closeForm();
                                setConfirmDeleteId(dept.id);
                              }}
                              className="rounded-md border border-edge bg-wash p-1.5 text-slate-600 hover:border-danger/40 hover:bg-danger-soft hover:text-danger disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

const ALL_PERMISSION_KEYS: Array<{ key: keyof RolePermissions; label: string }> = [
  { key: 'viewCustomerPii', label: 'Customer details' },
  { key: 'createQuotations', label: 'Prepare quotations' },
  { key: 'approveQuotations', label: 'Approve quotations' },
  { key: 'viewCostsAndMargins', label: 'Costs & margins' },
  { key: 'approveOutreach', label: 'Approve outreach' },
  { key: 'manageInventory', label: 'Products & inventory' },
  { key: 'approvePurchaseOrders', label: 'Purchase order insights' },
  { key: 'manageAssetsAndService', label: 'Assets & service' },
  { key: 'exportReports', label: 'Export reports' },
  { key: 'manageUsersAndIntegrations', label: 'Users, groups & settings' },
  { key: 'viewAuditLogs', label: 'Audit logs' },
];

function createDefaultPermissions(): RolePermissions {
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
  };
}

function RolesPermissionsView({ authContext }: { authContext: AuthContext }) {
  const toast = useToast();
  const role = authContext.role;
  const canEditGroups = role === EnterpriseRole.SYSTEM_ADMIN;
  const [showRoleDefaults, setShowRoleDefaults] = useState(false);
  const [groups, setGroups] = useState<AmuGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftDescription, setDraftDescription] = useState('');
  const [draftBaseRole, setDraftBaseRole] = useState<EnterpriseRole>(EnterpriseRole.SALES_REP);
  const [draftAgents, setDraftAgents] = useState<AgentKey[]>(['sales', 'product']);
  const [draftAllowAllBranches, setDraftAllowAllBranches] = useState(false);
  const [draftPerms, setDraftPerms] = useState<RolePermissions>(createDefaultPermissions());
  const [draftReason, setDraftReason] = useState('');
  const [savingGroup, setSavingGroup] = useState(false);

  const loadGroups = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const payload = await apiRequestJson<GroupsResponse>('/api/admin/groups', { method: 'GET' });
      if (Array.isArray(payload?.groups)) {
        setGroups(payload.groups);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load access groups.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadGroups();
  }, [loadGroups]);

  function openCreateGroup() {
    setEditingGroupId(null);
    setCreatingGroup(true);
    setDraftName('');
    setDraftDescription('');
    setDraftBaseRole(EnterpriseRole.SALES_REP);
    setDraftAgents(['sales', 'product']);
    setDraftAllowAllBranches(false);
    setDraftPerms(createDefaultPermissions());
    setDraftReason('');
    setError('');
  }

  function openEditGroup(group: AmuGroup) {
    setCreatingGroup(false);
    setEditingGroupId(group.id);
    setDraftName(group.name);
    setDraftDescription(group.description);
    setDraftBaseRole(group.baseRole);
    setDraftAgents([...group.allowedAgents]);
    setDraftAllowAllBranches(Boolean(group.allowAllBranches));
    setDraftPerms({ ...group.permissions });
    setDraftReason('');
    setError('');
  }

  function closeEditor() {
    setCreatingGroup(false);
    setEditingGroupId(null);
  }

  function toggleAgent(agent: AgentKey) {
    setDraftAgents((current) =>
      current.includes(agent) ? current.filter((a) => a !== agent) : [...current, agent],
    );
  }

  function togglePerm(key: keyof RolePermissions) {
    setDraftPerms((current) => ({ ...current, [key]: !current[key] }));
  }

  async function saveGroup() {
    if (!draftName.trim() || draftName.trim().length < 2) {
      setError('Group name must be at least 2 characters.');
      return;
    }
    if (draftReason.trim().length < 3) {
      setError('Enter a reason of at least 3 characters.');
      return;
    }
    setSavingGroup(true);
    setError('');
    try {
      const payloadBody = {
        name: draftName.trim(),
        description: draftDescription.trim() || `${draftName.trim()} access group`,
        baseRole: draftBaseRole,
        allowedAgents: draftAgents,
        allowAllBranches: draftAllowAllBranches,
        permissions: draftPerms,
        reason: draftReason.trim(),
      };
      const endpoint = creatingGroup
        ? '/api/admin/groups'
        : `/api/admin/groups/${encodeURIComponent(editingGroupId!)}`;
      const method = creatingGroup ? 'POST' : 'PUT';
      const result = await apiRequestJson<GroupMutationResponse>(endpoint, {
        method,
        body: JSON.stringify(payloadBody),
      });
      if (!result?.group) {
        throw new Error('Server did not return the saved access group.');
      }
      setGroups((current) => {
        const exists = current.some((g) => g.id === result.group!.id);
        return exists
          ? current.map((g) => (g.id === result.group!.id ? result.group! : g))
          : [...current, result.group!];
      });
      toast.success(`Saved "${result.group.name}".`);
      closeEditor();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save access group.';
      setError(msg);
      toast.error(msg);
    } finally {
      setSavingGroup(false);
    }
  }

  const editorOpen = (creatingGroup || Boolean(editingGroupId)) && canEditGroups;

  return (
    <div className="amu-admin space-y-4">
      <PageHeader
        icon={<ShieldCheck />}
        title="Access Groups"
        subtitle="Define what assistants and actions each group can use."
        actions={
          <div className="flex items-center gap-2">
            {canEditGroups && (
              <button
                type="button"
                onClick={openCreateGroup}
                className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
              >
                <Plus className="h-4 w-4" />
                Add Group
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowRoleDefaults((open) => !open)}
              className="rounded-md border border-edge bg-wash px-3 py-2 text-xs font-medium text-slate-700 hover:bg-brand-soft"
            >
              {showRoleDefaults ? 'Hide Role Defaults' : 'Role Defaults'}
            </button>
            <button
              type="button"
              title="Refresh groups"
              aria-label="Refresh groups"
              onClick={() => void loadGroups()}
              disabled={loading}
              className="inline-flex items-center justify-center rounded-md border border-edge bg-wash p-2 text-slate-700 hover:bg-brand-soft disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        }
      />

      {error && <SystemNotice tone="error">{error}</SystemNotice>}

      {editorOpen && (
        <section className="space-y-4 rounded-xl border border-brand-line bg-surface p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-ink">
              {creatingGroup ? 'Add Access Group' : `Edit: ${draftName}`}
            </h2>
            <button
              type="button"
              onClick={closeEditor}
              disabled={savingGroup}
              aria-label="Close group editor"
              className="rounded-md p-1 text-slate-500 hover:bg-wash hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <label className="space-y-1 text-xs font-medium text-slate-700">
              Name <span className="text-danger">*</span>
              <input
                type="text"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder="e.g. Sales Lead"
                className="block w-full rounded-md border border-edge bg-wash px-3 py-2 text-sm font-normal text-ink"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              Base Role
              <select
                value={draftBaseRole}
                onChange={(e) => setDraftBaseRole(e.target.value as EnterpriseRole)}
                className="block w-full rounded-md border border-edge bg-wash px-3 py-2 text-sm font-normal text-ink"
              >
                {ALL_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium text-slate-700">
              Description
              <input
                type="text"
                value={draftDescription}
                onChange={(e) => setDraftDescription(e.target.value)}
                placeholder="Short description"
                className="block w-full rounded-md border border-edge bg-wash px-3 py-2 text-sm font-normal text-ink"
              />
            </label>
          </div>

          <div className="space-y-2 border-t border-line pt-4">
            <div className="text-xs font-medium text-slate-700">Assistants ({draftAgents.length}/{ALL_AGENT_KEYS.length})</div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {ALL_AGENT_KEYS.map((agent) => {
                const active = draftAgents.includes(agent);
                return (
                  <label
                    key={agent}
                    className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                      active
                        ? 'border-brand/40 bg-brand-soft/70 text-ink'
                        : 'border-line bg-wash/60 text-slate-600 hover:border-edge'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={() => toggleAgent(agent)}
                      className="rounded border-edge text-brand focus:ring-brand/20"
                    />
                    <span>{AGENT_LABELS[agent]}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 border-t border-line pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700">Permissions</span>
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={draftAllowAllBranches}
                  onChange={(e) => setDraftAllowAllBranches(e.target.checked)}
                  className="rounded border-edge text-brand focus:ring-brand/20"
                />
                Access all departments
              </label>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {ALL_PERMISSION_KEYS.map((perm) => {
                const checked = draftPerms[perm.key];
                return (
                  <label
                    key={perm.key}
                    className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                      checked
                        ? 'border-brand/40 bg-brand-soft/70 text-ink'
                        : 'border-line bg-wash/60 text-slate-600 hover:border-edge'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePerm(perm.key)}
                      className="rounded border-edge text-brand focus:ring-brand/20"
                    />
                    <span>{perm.label}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-end sm:justify-between">
            <label className="flex-1 space-y-1 text-xs font-medium text-slate-700">
              Reason <span className="font-normal text-slate-500">(required)</span>
              <input
                type="text"
                value={draftReason}
                onChange={(e) => setDraftReason(e.target.value)}
                placeholder="Reason for this change"
                className="block w-full rounded-md border border-edge bg-wash px-3 py-2 text-sm font-normal text-ink"
              />
            </label>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={closeEditor}
                disabled={savingGroup}
                className="rounded-md border border-edge bg-wash px-3 py-2 text-xs font-medium text-slate-700 hover:bg-brand-soft"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void saveGroup()}
                disabled={savingGroup || draftReason.trim().length < 3}
                className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {savingGroup ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </section>
      )}

      <section className="rounded-xl border border-line bg-surface">
        {loading ? (
          <div className="p-6 text-sm text-slate-600" role="status">Loading access groups…</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-sm">
              <thead className="bg-brand-soft text-xs uppercase tracking-wide text-slate-700">
                <tr>
                  <th className="px-4 py-3 font-semibold">Group</th>
                  <th className="px-4 py-3 font-semibold">Assistants</th>
                  <th className="px-4 py-3 font-semibold">Permissions</th>
                  <th className="px-4 py-3 font-semibold">Scope</th>
                  {canEditGroups && <th className="px-4 py-3 text-right font-semibold">Edit</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {groups.map((group) => {
                  const grantedCount = ALL_PERMISSION_KEYS.filter((p) => group.permissions[p.key]).length;
                  return (
                    <tr key={group.id} className={editingGroupId === group.id ? 'bg-brand-soft/70' : 'hover:bg-brand-soft/40'}>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-ink">{group.name}</span>
                          <StatusBadge tone={group.isSystemBuiltIn ? 'neutral' : 'info'}>
                            {group.isSystemBuiltIn ? 'Built-in' : 'Custom'}
                          </StatusBadge>
                        </div>
                        {group.description && (
                          <div className="mt-0.5 max-w-md truncate text-xs text-slate-500">
                            {group.description}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {group.allowedAgents.length > 0
                          ? group.allowedAgents.map((a) => AGENT_LABELS[a]).join(', ')
                          : 'Admin only'}
                      </td>
                      <td className="px-4 py-3 text-xs font-medium text-ink">
                        {grantedCount} / {ALL_PERMISSION_KEYS.length}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {group.allowAllBranches ? 'All departments' : 'Assigned'}
                      </td>
                      {canEditGroups && (
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            title={`Edit ${group.name}`}
                            aria-label={`Edit ${group.name}`}
                            onClick={() => openEditGroup(group)}
                            className="rounded-md border border-edge bg-wash p-1.5 text-slate-700 hover:bg-brand-soft hover:text-brand"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showRoleDefaults && (
        <section className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="border-b border-edge bg-brand-soft px-4 py-3">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
              Default Role Permissions (Read-only)
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[840px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line">
                  <th className="sticky left-0 z-10 min-w-60 bg-surface px-4 py-3 font-semibold text-ink">
                    Capability
                  </th>
                  {ALL_ROLES.map((roleName) => (
                    <th
                      key={roleName}
                      className={`min-w-24 px-2 py-3 text-center font-semibold ${
                        roleName === role ? 'bg-brand-soft text-brand' : 'text-slate-700'
                      }`}
                    >
                      {roleName}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {PERMISSION_GROUPS.map((group) => (
                  <Fragment key={group.title}>
                    <tr className="bg-wash">
                      <th
                        colSpan={ALL_ROLES.length + 1}
                        className="px-4 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-600"
                      >
                        {group.title}
                      </th>
                    </tr>
                    {group.rows.map((permission) => (
                      <tr key={permission.key}>
                        <th className="sticky left-0 z-10 bg-surface px-4 py-2.5 text-left font-medium text-ink">
                          {permission.label}
                        </th>
                        {ALL_ROLES.map((roleName) => {
                          const allowed = ROLE_PERMISSIONS[roleName][permission.key];
                          return (
                            <td
                              key={roleName}
                              className={`px-2 py-2.5 text-center ${
                                roleName === role ? 'bg-brand-soft/40' : ''
                              }`}
                            >
                              {allowed ? (
                                <Check className="mx-auto h-4 w-4 text-success" aria-label="Allowed" />
                              ) : (
                                <span className="text-slate-300" aria-label="Not granted">—</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function AuditLogsView({
  authContext,
  branchFilter,
  branches,
}: {
  authContext: AuthContext;
  branchFilter: string;
  branches: WorkspaceDataset['branches'];
}) {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [actorUid, setActorUid] = useState('');
  const [category, setCategory] = useState<AuditEventCategory | ''>('');
  const [outcome, setOutcome] = useState<AuditEventOutcome | ''>('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(0);
  const [refreshedAt, setRefreshedAt] = useState('');
  const permitted = authContext.permissions.viewAuditLogs;

  const loadLogs = useCallback(async () => {
    if (!permitted) return;
    setLoading(true);
    setError('');
    try {
      const payload = await apiRequestJson<{ auditLogs?: AuditLog[] }>('/api/audit-logs', {
        method: 'GET',
      });
      if (!Array.isArray(payload?.auditLogs)) {
        throw new Error('The server audit response was incomplete.');
      }
      setLogs(payload.auditLogs);
      setRefreshedAt(new Date().toLocaleString());
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load server audit records.');
    } finally {
      setLoading(false);
    }
  }, [permitted]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  useEffect(() => {
    setPage(0);
  }, [search, actorUid, category, outcome, dateFrom, dateTo, branchFilter]);

  const actors = useMemo(() => {
    const unique = new Map<string, string>();
    for (const log of logs) {
      if (log.actorUid) unique.set(log.actorUid, log.actorEmail || log.actorUid);
    }
    return Array.from(unique, ([uid, label]) => ({ uid, label })).sort((a, b) =>
      a.label.localeCompare(b.label),
    );
  }, [logs]);

  const filteredLogs = useMemo(() => {
    const query = search.trim().toLowerCase();
    const from = dateFrom ? Date.parse(`${dateFrom}T00:00:00`) : null;
    const to = dateTo ? Date.parse(`${dateTo}T00:00:00`) + 24 * 60 * 60 * 1000 : null;
    const allBranches = !branchFilter || branchFilter.toLowerCase() === 'all';
    return logs.filter((log) => {
      const timestamp = isValidDate(log.createdAt) ? Date.parse(log.createdAt) : null;
      const matchesQuery =
        !query ||
        `${log.actorEmail} ${log.actorRole} ${log.action} ${log.entityType} ${log.entityId} ${log.branchId ?? ''} ${log.summary}`
          .toLowerCase()
          .includes(query);
      const matchesDate =
        (!dateFrom || (timestamp !== null && from !== null && timestamp >= from)) &&
        (!dateTo || (timestamp !== null && to !== null && timestamp < to));
      return (
        matchesQuery &&
        matchesDate &&
        (!actorUid || log.actorUid === actorUid) &&
        (!category || log.category === category) &&
        (!outcome || log.outcome === outcome) &&
        (allBranches || log.branchId === branchFilter)
      );
    });
  }, [actorUid, branchFilter, category, dateFrom, dateTo, logs, outcome, search]);

  const pageSize = 10;
  const pageCount = Math.max(1, Math.ceil(filteredLogs.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const pageLogs = filteredLogs.slice(currentPage * pageSize, (currentPage + 1) * pageSize);

  if (!permitted) {
    return (
      <div className="space-y-4">
        <PageHeader icon={<ScrollText />} title="Audit Logs" subtitle="Read-only server-generated security events." />
        <SystemNotice tone="warning" title="Audit access restricted">
          The server does not authorize this role to view audit records.
        </SystemNotice>
      </div>
    );
  }

  return (
    <div className="amu-admin space-y-4">
      <PageHeader
        icon={<ScrollText />}
        title="Audit Logs"
        subtitle="Read-only server audit records, filtered after server-side authorization and branch scoping."
        badge={<StatusBadge tone="info">Server records · max 150 returned</StatusBadge>}
        actions={
          <button
            type="button"
            onClick={() => void loadLogs()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-md border border-edge bg-wash px-3 py-2 text-sm font-medium text-slate-700 hover:bg-brand-soft disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        }
      />
      {error && <SystemNotice tone="error" title="Audit records unavailable">{error}</SystemNotice>}
      {refreshedAt && <p className="text-xs text-slate-500">Last loaded: {refreshedAt}</p>}

      <section className="amu-audit-filters grid gap-4 rounded-xl border border-line bg-surface p-5 sm:grid-cols-2 lg:grid-cols-3">
        <SearchField
          label="Search audit events"
          value={search}
          onChange={setSearch}
          placeholder="Actor, action, resource, or summary"
        />
        <FilterSelect
          label="Filter by user"
          value={actorUid}
          onChange={setActorUid}
          options={[
            { value: '', label: 'All returned users' },
            ...actors.map((actor) => ({ value: actor.uid, label: actor.label })),
          ]}
        />
        <FilterSelect
          label="Filter by event category"
          value={category}
          onChange={(value) => setCategory(value as AuditEventCategory | '')}
          options={[
            { value: '', label: 'All categories' },
            ...(['AUTH', 'AUTHZ', 'ADMIN', 'BRANCH', 'SYSTEM'] as const).map((value) => ({ value, label: value })),
          ]}
        />
        <FilterSelect
          label="Filter by outcome"
          value={outcome}
          onChange={(value) => setOutcome(value as AuditEventOutcome | '')}
          options={[
            { value: '', label: 'All outcomes' },
            ...(['SUCCESS', 'DENIED', 'ERROR'] as const).map((value) => ({ value, label: value })),
          ]}
        />
        <label className="space-y-1 text-xs font-medium text-slate-700">
          From date
          <input
            type="date"
            value={dateFrom}
            onChange={(event) => setDateFrom(event.target.value)}
            className="block w-full rounded-md border border-edge px-3 py-2 text-sm"
          />
        </label>
        <label className="space-y-1 text-xs font-medium text-slate-700">
          To date
          <input
            type="date"
            value={dateTo}
            onChange={(event) => setDateTo(event.target.value)}
            className="block w-full rounded-md border border-edge px-3 py-2 text-sm"
          />
        </label>
      </section>

      <SystemNotice tone="info">
        The endpoint returns at most 150 recent records. Filters and pagination apply to that authorized result set;
        the server remains responsible for role, branch, and administrative-event restrictions.
        {branchFilter && branchFilter.toLowerCase() !== 'all'
          ? ` Current branch view: ${branchFilter}.`
          : ' Current branch view: all server-authorized branches.'}
      </SystemNotice>

      <section className="overflow-hidden amu-section-band rounded-xl">
        {loading && logs.length === 0 ? (
          <div className="p-6 text-sm text-slate-600" role="status">Loading server audit records…</div>
        ) : pageLogs.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title={logs.length === 0 ? 'No audit records returned' : 'No events match these filters'}
              description={logs.length === 0 ? 'The authorized audit endpoint returned no records.' : 'Adjust the date, user, event, or search filters.'}
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[940px] border-collapse text-left text-xs">
                <thead className="bg-brand-soft text-slate-700">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Date / time</th>
                    <th className="px-3 py-3 font-semibold">User</th>
                    <th className="px-3 py-3 font-semibold">Action</th>
                    <th className="px-3 py-3 font-semibold">Resource</th>
                    <th className="px-3 py-3 font-semibold">Branch</th>
                    <th className="px-3 py-3 font-semibold">Outcome</th>
                    <th className="px-4 py-3 font-semibold">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {pageLogs.map((log) => (
                    <tr key={log.id} className="align-top hover:bg-brand-soft">
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatAuditDate(log.createdAt)}</td>
                      <td className="px-3 py-3">
                        <div className="font-medium text-slate-800">{log.actorEmail || log.actorUid}</div>
                        <div className="text-slate-500">{log.actorRole}</div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-mono text-ink">{log.action}</div>
                        <div className="text-slate-500">{log.category ?? 'Category unavailable'}</div>
                      </td>
                      <td className="px-3 py-3 text-slate-600">
                        <div>{log.entityType}</div>
                        <div className="font-mono text-slate-500">{log.entityId}</div>
                      </td>
                      <td className="px-3 py-3 text-slate-600">{log.branchId || 'Unassigned'}</td>
                      <td className="px-3 py-3">
                        <StatusBadge
                          tone={log.outcome === 'SUCCESS' ? 'success' : log.outcome === 'DENIED' ? 'warning' : 'danger'}
                        >
                          {log.outcome ?? 'Unknown'}
                        </StatusBadge>
                      </td>
                      <td className="max-w-md px-4 py-3 leading-relaxed text-slate-700">{log.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-edge px-4 py-3">
              <span className="text-xs text-slate-500">
                {filteredLogs.length === 0
                  ? '0 records'
                  : `${currentPage * pageSize + 1}–${Math.min((currentPage + 1) * pageSize, filteredLogs.length)} of ${filteredLogs.length}`}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Previous audit page"
                  onClick={() => setPage((current) => Math.max(0, current - 1))}
                  disabled={currentPage === 0}
                  className="rounded-md border border-edge p-1.5 text-slate-700 disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="text-xs text-slate-600">Page {currentPage + 1} of {pageCount}</span>
                <button
                  type="button"
                  aria-label="Next audit page"
                  onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))}
                  disabled={currentPage >= pageCount - 1}
                  className="rounded-md border border-edge p-1.5 text-slate-700 disabled:opacity-40"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function PlatformSettingsView({
  data,
  authContext,
  onOpenDepartments,
}: {
  data: WorkspaceDataset;
  authContext: AuthContext;
  onOpenDepartments?: () => void;
}) {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const canManageRetention = Boolean(authContext.permissions?.manageUsersAndIntegrations);
  const [retentionPolicy, setRetentionPolicy] = useState<RetentionPolicyConfig>({
    draftInactivityDays: 90,
    archivedDraftRetentionDays: 365,
    defaultAction: 'archive',
    preserveApprovedAssessments: true,
    preserveAuditHistory: true,
    preserveOdooLinkedRecords: true,
  });
  const [retentionLoading, setRetentionLoading] = useState(false);
  const [retentionSaving, setRetentionSaving] = useState(false);
  const [retentionError, setRetentionError] = useState('');
  const [retentionFeedback, setRetentionFeedback] = useState('');

  useEffect(() => {
    let active = true;
    setRetentionLoading(true);
    void apiRequestJson<{ policy: RetentionPolicyConfig }>('/api/admin/retention-policy', {
      method: 'GET',
    })
      .then((res) => {
        if (!active || !res?.policy) return;
        setRetentionPolicy(res.policy);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setRetentionError(
          err instanceof Error ? `Unable to load retention policy: ${err.message}` : 'Unable to load retention policy.',
        );
      })
      .finally(() => {
        if (active) setRetentionLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleSaveRetentionPolicy(event: React.FormEvent) {
    event.preventDefault();
    if (!canManageRetention) return;
    setRetentionSaving(true);
    setRetentionError('');
    setRetentionFeedback('');
    try {
      const res = await apiRequestJson<{ policy: RetentionPolicyConfig }>('/api/admin/retention-policy', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          draftInactivityDays: retentionPolicy.draftInactivityDays,
          archivedDraftRetentionDays: retentionPolicy.archivedDraftRetentionDays,
          defaultAction: retentionPolicy.defaultAction,
        }),
      });
      setRetentionPolicy(res.policy);
      setRetentionFeedback('Saved draft retention and archiving policy.');
    } catch (err) {
      setRetentionError(
        err instanceof Error ? `Failed to save retention policy: ${err.message}` : 'Failed to save retention policy.',
      );
    } finally {
      setRetentionSaving(false);
    }
  }

  const loadHealth = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await apiRequestJson<HealthResponse>('/api/health', { method: 'GET' });
      setHealth(result);
    } catch (healthError) {
      setHealth(null);
      setError(healthError instanceof Error ? healthError.message : 'Unable to read API health.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  const source = data.provenance;
  const branchDescription = authContext.allowAllBranches
    ? 'All branches (server-authorized)'
    : authContext.allowedBranchIds.join(', ') || 'No branch assignments returned';

  return (
    <div className="amu-admin space-y-4">
      <PageHeader
        icon={<Settings2 />}
        title="Platform Settings"
        subtitle="System runtime configuration, retention policy, and diagnostics for administrators. Personal theme, branch, and notification preferences are managed in Settings."
        badge={<StatusBadge tone="info">System &amp; admin</StatusBadge>}
        actions={
          <button
            type="button"
            onClick={() => void loadHealth()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-md border border-edge bg-wash px-3 py-2 text-sm font-medium text-slate-700 hover:bg-brand-soft disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            {ACTIONS.checkSystemStatus}
          </button>
        }
      />
      {error && <SystemNotice tone="error" title="API health check failed">{error}</SystemNotice>}

      <section className="amu-section-band rounded-xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-ink">Department Groups</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {data.branches.length} configured department group{data.branches.length === 1 ? '' : 's'} used across sign-up, user creation, products, quotations, and RFPs.
            </p>
          </div>
          {canManageRetention && onOpenDepartments && (
            <button
              type="button"
              onClick={onOpenDepartments}
              className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-wash px-3 py-2 text-xs font-semibold text-ink hover:bg-brand-soft hover:text-brand"
            >
              <Building2 className="h-3.5 w-3.5" />
              Manage Departments
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {data.branches.map((branch) => (
            <span
              key={branch.id}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink"
            >
              {getDepartmentLabel(branch.id, branch.name)}
              <span className="font-mono text-[10px] text-slate-500">{branch.warehouseCode}</span>
            </span>
          ))}
        </div>
      </section>

      <section className="amu-section-band rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-ink">Draft Retention &amp; Archiving Policy</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Centralized inactivity policy for eligible working drafts. Defaults to archiving rather than deleting. Approved technical assessments, audit history, and Odoo-linked records are always preserved.
            </p>
          </div>
          {retentionLoading ? (
            <span className="text-xs text-slate-500">Loading…</span>
          ) : (
            <StatusBadge tone={canManageRetention ? 'info' : 'neutral'}>
              {canManageRetention ? 'Admin editable' : 'Read-only'}
            </StatusBadge>
          )}
        </div>
        {retentionError && <SystemNotice tone="error">{retentionError}</SystemNotice>}
        <form onSubmit={(e) => void handleSaveRetentionPolicy(e)} className="grid gap-4 sm:grid-cols-3">
          <label className="space-y-1 text-xs font-medium text-slate-700">
            Inactivity threshold (days)
            <input
              type="number"
              min={7}
              max={730}
              disabled={!canManageRetention || retentionSaving}
              value={retentionPolicy.draftInactivityDays}
              onChange={(e) =>
                setRetentionPolicy((prev) => ({
                  ...prev,
                  draftInactivityDays: Math.max(7, Math.min(730, Number(e.target.value) || 90)),
                }))
              }
              className="block w-full rounded-md border border-edge bg-wash px-3 py-2 text-sm font-normal disabled:opacity-60"
            />
          </label>
          <label className="space-y-1 text-xs font-medium text-slate-700">
            Archived draft retention (days)
            <input
              type="number"
              min={30}
              max={3650}
              disabled={!canManageRetention || retentionSaving}
              value={retentionPolicy.archivedDraftRetentionDays}
              onChange={(e) =>
                setRetentionPolicy((prev) => ({
                  ...prev,
                  archivedDraftRetentionDays: Math.max(30, Math.min(3650, Number(e.target.value) || 365)),
                }))
              }
              className="block w-full rounded-md border border-edge bg-wash px-3 py-2 text-sm font-normal disabled:opacity-60"
            />
          </label>
          <label className="space-y-1 text-xs font-medium text-slate-700">
            Default inactivity action
            <select
              disabled={!canManageRetention || retentionSaving}
              value={retentionPolicy.defaultAction}
              onChange={(e) =>
                setRetentionPolicy((prev) => ({
                  ...prev,
                  defaultAction: e.target.value === 'manual-review' ? 'manual-review' : 'archive',
                }))
              }
              className="block w-full rounded-md border border-edge bg-wash px-3 py-2 text-sm font-normal disabled:opacity-60"
            >
              <option value="archive">Archive automatically (recommended)</option>
              <option value="manual-review">Flag for manual review</option>
            </select>
          </label>
          <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
            <span>
              Protected records: Approved technical assessments · Audit logs · Odoo-linked records (never auto-deleted).
            </span>
            {canManageRetention && (
              <button
                type="submit"
                disabled={retentionSaving}
                className="inline-flex items-center gap-1.5 rounded-md bg-brand px-4 py-2 text-xs font-medium text-white hover:bg-brand-dark disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {retentionSaving ? 'Saving…' : 'Save Retention Policy'}
              </button>
            )}
          </div>
        </form>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <SettingsSection title="General">
          <SettingRow label="Platform" value="Sales Intelligence Platform" />
          <SettingRow label="Environment" value={health?.nodeEnv ?? 'Not checked'} />
        </SettingsSection>
        <SettingsSection title="Business configuration">
          <SettingRow label="Branch scope" value={branchDescription} />
          <SettingRow label="Forecast policy" value="Server engine policy; ERP stock rules remain in Odoo 18." />
          <SettingRow label="Warranty attention period" value="90-day read-only assessment default." />
        </SettingsSection>
        <SettingsSection title="AI and knowledge">
          <SettingRow
            label="AI Gateway"
            value={
              health
                ? health.aiConfigured
                  ? `Gemini Live (${health.aiModel ?? 'default'})`
                  : 'Deterministic Server Mode (GEMINI_API_KEY unset)'
                : 'Not checked'
            }
          />
          <SettingRow
            label="Configured model"
            value={health?.aiModel || 'Not reported'}
          />
          <SettingRow label="Reference documents in selected branch" value={String(data.knowledgeDocs.length)} />
          <SettingRow label="Document search index" value="Use Products & References → Update Document Search (admin only)." />
        </SettingsSection>
        <SettingsSection title="Security">
          <SettingRow label="Identity" value={authContext.email} />
          <SettingRow label="Verified email" value={authContext.emailVerified ? 'Verified' : 'Not verified'} />
          <SettingRow
            label={ACTIONS.accessGroups}
            value={authContext.groupNames && authContext.groupNames.length > 0 ? authContext.groupNames.join(', ') : authContext.role}
          />
          <SettingRow
            label="Authorized assistants"
            value={
              Array.isArray(authContext.allowedAgents)
                ? authContext.allowedAgents.length > 0
                  ? authContext.allowedAgents.map((a) => AGENT_LABELS[a]).join(', ')
                  : 'None (Technical Administration)'
                : 'Legacy role scope'
            }
          />
          <SettingRow label="Session status" value={authContext.active ? 'Active server-authorized session' : 'Inactive'} />
        </SettingsSection>
        <SettingsSection title="Data and system" className="md:col-span-2">
          <SettingRow label="Data source" value={source?.label ?? 'Not reported'} />
          <SettingRow
            label="Server dataSourceMode"
            value={health?.dataSourceMode ?? 'Not checked'}
          />
          <SettingRow
            label="Auth persistence backend"
            value={
              health?.authBackend
                ? `${health.authBackend} (${health.authDurable ? 'durable' : 'non-durable'})${health.authReadinessError ? ` · Error: ${health.authReadinessError}` : ''}`
                : 'Not checked'
            }
          />
          <SettingRow label="Odoo operational writes" value="Disabled; Odoo remains the system of record." />
          <SettingRow
            label="API health"
            value={
              loading
                ? 'Checking…'
                : health?.status === 'ok'
                  ? `Healthy · ${health.service ?? 'API'}${typeof health.port === 'number' ? ` · port ${health.port}` : ''}`
                  : health
                    ? `Reported status: ${health.status ?? 'unknown'}`
                    : 'Not checked'
            }
          />
        </SettingsSection>
      </div>
    </div>
  );
}

function SettingsSection({
  title,
  children,
  className = '',
}: {
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`amu-section-band rounded-xl p-4 sm:p-5 ${className}`}>
      <h2 className="mb-3 text-sm font-semibold text-ink">{title}</h2>
      <dl className="divide-y divide-line">{children}</dl>
    </section>
  );
}

function SettingRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1 py-2.5 sm:grid-cols-[minmax(9rem,0.8fr)_2fr] sm:gap-4">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="break-words text-sm text-slate-800">{value}</dd>
    </div>
  );
}
