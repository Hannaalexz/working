import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  UserPlus,
  UserRoundCog,
  X,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import { ACTIONS } from '../lib/terminology.ts';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import {
  loadUserPreferences,
  saveUserPreferences,
  type WorkspaceDataset,
} from '../services/enterpriseData.ts';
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
  KpiCard,
  PageHeader,
  PaginationControls,
  SearchField,
  StatusBadge,
  SystemNotice,
  ViewTabs,
} from './ui/WorkspacePrimitives.tsx';

export type AdministrationMode = 'users' | 'roles' | 'audit' | 'settings';

interface Props {
  mode: AdministrationMode;
  data: WorkspaceDataset;
  authContext: AuthContext;
  branchFilter: string;
  onPreferencesUpdated?: (prefs: UserWorkspacePreferences) => void;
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
        description: 'AMU advisory drafts only. Official quotations, pricing locks, and sales orders remain in Odoo 18.',
      },
      {
        key: 'approveQuotations',
        label: 'Review advisory quotation drafts',
        description: 'Internal AMU advisory review only. Official commercial and discount approvals belong in Odoo 18.',
      },
      {
        key: 'approveOutreach',
        label: 'Review customer outreach drafts',
        description: 'Prepare and review AMU outreach drafts where channel consent exists. AMU never sends outreach automatically.',
      },
    ],
  },
  {
    title: 'Products, inventory, and finance',
    rows: [
      {
        key: 'manageInventory',
        label: 'Inventory advisory view',
        description: 'Inspect stock health and demand insights in AMU. Official stock ledger and warehouse moves remain in Odoo 18.',
      },
      {
        key: 'approvePurchaseOrders',
        label: 'Review replenishment proposals',
        description: 'Advisory purchase review in AMU only. Official purchase orders and approvals belong in Odoo 18.',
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
}: Props) {
  if (mode === 'users' || mode === 'roles') {
    return (
      <UsersAccessWorkspace
        initialTab={mode === 'roles' ? 'roles' : 'users'}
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
      onPreferencesUpdated={onPreferencesUpdated}
    />
  );
}

function UsersAccessWorkspace({
  initialTab,
  data,
  authContext,
}: {
  initialTab: 'users' | 'roles';
  data: WorkspaceDataset;
  authContext: AuthContext;
}) {
  const canManageUsers = authContext.role === EnterpriseRole.SYSTEM_ADMIN;
  const canManageRoles = Boolean(authContext.permissions.manageUsersAndIntegrations);
  const [tab, setTab] = useState<'users' | 'roles'>(
    initialTab === 'roles' && canManageRoles
      ? 'roles'
      : canManageUsers
        ? 'users'
        : 'roles',
  );

  useEffect(() => {
    if (initialTab === 'roles' && canManageRoles) {
      setTab('roles');
    } else if (canManageUsers) {
      setTab('users');
    } else if (canManageRoles) {
      setTab('roles');
    }
  }, [initialTab, canManageUsers, canManageRoles]);

  const tabItems = [
    ...(canManageUsers ? [{ id: 'users' as const, label: 'Users' }] : []),
    ...(canManageRoles ? [{ id: 'roles' as const, label: 'Roles & Permissions' }] : []),
  ];

  return (
    <div className="space-y-4">
      {tabItems.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#c8d8ee] bg-white px-4 py-2.5">
          <div>
            <div className="text-sm font-bold text-[#0f2544]">Users &amp; Access</div>
            <p className="text-xs text-slate-500">
              Manage employee accounts, branch access, groups, roles, and permission policies.
            </p>
          </div>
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
  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [groups, setGroups] = useState<AmuGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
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
  const loadUsers = useCallback(async () => {
    if (!canManageUsers) return;
    setLoading(true);
    setError('');
    try {
      const payload = await apiRequestJson<UserDirectoryResponse>('/api/admin/users', {
        method: 'GET',
      });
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
  }, [canManageUsers]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const branchOptions = useMemo(() => {
    const options = data.branches.map((branch) => ({
      id: branch.id,
      label: `${branch.city} (${branch.warehouseCode})`,
    }));
    const known = new Set(options.map((branch) => branch.id));
    for (const user of users) {
      if (!known.has(user.branchId)) {
        known.add(user.branchId);
        options.push({ id: user.branchId, label: `${user.branchId} (existing assignment)` });
      }
    }
    return options;
  }, [data.branches, users]);

  useEffect(() => {
    if (!inviteBranchId && branchOptions.length > 0) {
      setInviteBranchId(branchOptions[0].id);
    }
  }, [branchOptions, inviteBranchId]);

  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);

  function summarizeAgentsForUser(groupIds?: string[]): AgentKey[] {
    if (!groupIds || groupIds.length === 0) return [];
    const agents = new Set<AgentKey>();
    for (const gid of groupIds) {
      const g = groupMap.get(gid);
      if (g) {
        g.allowedAgents.forEach((a) => agents.add(a));
      }
    }
    return Array.from(agents);
  }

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
    setFeedback('');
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
      setError('Enter the employee AMU email address to provision.');
      return;
    }
    if (inviteGroupIds.length === 0) {
      setError('Select at least one AMU group for the provisioned user.');
      return;
    }
    if (inviteReason.trim().length < 3) {
      setError('Enter an audit reason of at least three characters.');
      return;
    }
    setInviting(true);
    setError('');
    setFeedback('');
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
        throw new Error('Server did not return the provisioned AMU user record.');
      }
      setUsers((current) => [
        payload.assignment!,
        ...current.filter((u) => u.uid !== payload.assignment!.uid),
      ]);
      setFeedback(
        `Provisioned AMU user ${payload.assignment.email}. When they sign in with this verified email, their AMU groups take effect immediately.`,
      );
      setInviteEmail('');
      setInviteName('');
      setInviteReason('');
      setShowInviteForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to provision AMU user.');
    } finally {
      setInviting(false);
    }
  }

  async function saveAssignment() {
    const target = users.find((user) => user.uid === editingUid);
    if (!target) {
      setError('Select a user before saving an assignment.');
      return;
    }
    if (target.uid === authContext.uid) {
      setError('The server does not allow administrators to modify their own assignment.');
      return;
    }
    if (!reason.trim() || reason.trim().length < 3) {
      setError('Enter an audit reason of at least three characters.');
      return;
    }
    if (!draftBranchId.trim()) {
      setError('Select a primary branch.');
      return;
    }

    setSaving(true);
    setError('');
    setFeedback('');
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
        throw new Error('The server did not confirm the user assignment update.');
      }
      setUsers((current) =>
        current.map((user) =>
          user.uid === payload.assignment?.uid ? payload.assignment : user,
        ),
      );
      setFeedback(`Assignment updated for ${payload.assignment.displayName}. The server audit trail records this change.`);
      setEditingUid('');
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : 'Unable to update the server user assignment.',
      );
    } finally {
      setSaving(false);
    }
  }

  if (!canManageUsers) {
    return (
      <div className="space-y-4">
        <PageHeader title="Users & Access" subtitle="AMU users and group memberships are managed by AMU Administrators." />
        <SystemNotice tone="warning" title="Restricted administration">
          The existing user-directory and assignment APIs require AMU Administrator authorization. No client-side
          user database or alternate role-management path is available.
        </SystemNotice>
      </div>
    );
  }

  const selectedUser = users.find((user) => user.uid === editingUid);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Users & Access"
        subtitle="Provision AMU employee accounts, assign independent AMU groups, and manage branch scopes. Users do not require Odoo accounts."
        badge={<StatusBadge tone="info">AMU Administrator</StatusBadge>}
        actions={
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowInviteForm((open) => !open)}
              className="inline-flex items-center gap-2 rounded-md bg-[#2563eb] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1d4ed8]"
            >
              <UserPlus className="h-4 w-4" />
              {showInviteForm ? 'Close Form' : ACTIONS.addUser}
            </button>
            <button
              type="button"
              onClick={() => void loadUsers()}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-xs font-medium text-slate-700 hover:bg-blue-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        }
      />

      <SystemNotice tone="info" title="AMU-owned user & group governance">
        Platform administration (<strong>AMU Administrator</strong>) is separate from business-agent access. Assign business groups (such as Sales Representative, Sales Manager, or General Manager) to grant access to the six business agents. Self-edits are blocked server-side and require another administrator or a separate business account.
      </SystemNotice>
      {error && <SystemNotice tone="error" title="User directory action failed">{error}</SystemNotice>}
      {feedback && <SystemNotice tone="success">{feedback}</SystemNotice>}

      {showInviteForm && (
        <section className="space-y-4 rounded-lg border border-[#bfd1ea] bg-blue-50/50 p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <UserPlus className="mt-0.5 h-5 w-5 shrink-0 text-[#2563eb]" />
            <div>
              <h2 className="text-sm font-semibold text-[#0f2544]">Provision / Invite AMU User</h2>
              <p className="text-xs text-slate-600">
                Pre-assign AMU groups and branch access for an employee email before or after their first AMU sign-in.
              </p>
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <label className="space-y-1.5 text-xs font-medium text-slate-700">
              Employee Email
              <input
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="sales.rep@amu.company"
                className="block w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm font-normal"
              />
            </label>
            <label className="space-y-1.5 text-xs font-medium text-slate-700">
              Full Name <span className="font-normal text-slate-500">(optional)</span>
              <input
                type="text"
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
                placeholder="Hanna Tesfaye"
                className="block w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm font-normal"
              />
            </label>
            <label className="space-y-1.5 text-xs font-medium text-slate-700">
              Primary Branch
              <select
                value={inviteBranchId}
                onChange={(e) => setInviteBranchId(e.target.value)}
                className="block w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm font-normal"
              >
                {branchOptions.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="space-y-2 md:col-span-3">
              <div className="text-xs font-medium text-slate-700">Assign {ACTIONS.accessGroups}</div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {groups.map((g) => (
                  <label
                    key={g.id}
                    className="flex items-start gap-2 rounded-lg border border-[#bfd1ea] bg-[#e6eef8] p-2.5 text-xs text-slate-700"
                  >
                    <input
                      type="checkbox"
                      checked={inviteGroupIds.includes(g.id)}
                      onChange={() => toggleInviteGroup(g.id)}
                      className="mt-0.5 rounded border-[#b0c6e3] text-[#2563eb] focus:ring-[#2563eb]/20"
                    />
                    <span>
                      <span className="block font-semibold text-[#0f2544]">{g.name}</span>
                      <span className="block text-[11px] text-slate-500">
                        {g.allowedAgents.length > 0
                          ? `Agents: ${g.allowedAgents.join(', ')}`
                          : 'Admin only (no confidential agents)'}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
            <label className="space-y-1.5 text-xs font-medium text-slate-700 md:col-span-3">
              Audit Reason <span className="font-normal text-slate-500">(required; min 3 chars)</span>
              <input
                type="text"
                value={inviteReason}
                onChange={(e) => setInviteReason(e.target.value)}
                placeholder="New sales representative onboarding"
                className="block w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm font-normal"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowInviteForm(false)}
              disabled={inviting}
              className="rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-xs font-medium text-slate-700 hover:bg-blue-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void provisionUser()}
              disabled={inviting || inviteReason.trim().length < 3 || inviteGroupIds.length === 0}
              className="inline-flex items-center gap-2 rounded-md bg-[#2563eb] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1d4ed8] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {inviting ? 'Provisioning…' : 'Provision User'}
            </button>
          </div>
        </section>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <KpiCard label="Directory records loaded" value={users.length} subtext="Server endpoint returns at most 200 users." />
        <KpiCard label="Active accounts" value={users.filter((user) => user.active).length} tone="success" />
        <KpiCard label="Inactive accounts" value={users.filter((user) => !user.active).length} tone="warning" />
      </div>

      <section className="rounded-lg border border-[#bfd1ea] bg-[#e6eef8]">
        <div className="flex flex-col gap-3 border-b border-[#bfd1ea] p-4 sm:flex-row sm:items-center sm:justify-between">
          <SearchField
            label="Search users"
            value={search}
            onChange={setSearch}
            placeholder="Search name, email, role, or branch"
            className="min-w-0 flex-1 sm:max-w-md"
          />
          <FilterSelect
            label="Filter by account status"
            value={statusFilter}
            onChange={(value) => setStatusFilter(value as typeof statusFilter)}
            options={[
              { value: 'all', label: 'All account statuses' },
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Inactive' },
            ]}
            className="sm:w-52"
          />
        </div>

        {loading ? (
          <div className="p-6 text-sm text-slate-600" role="status">Loading server user directory…</div>
        ) : visibleUsers.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title={users.length === 0 ? 'No directory records returned' : 'No users match these filters'}
              description={users.length === 0 ? 'The authorized server directory is empty or unavailable.' : 'Adjust the search or account status filter.'}
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left text-sm">
              <thead className="bg-[#dce8f8] text-xs uppercase tracking-wide text-slate-700">
                <tr>
                  <th className="px-4 py-3 font-semibold">User</th>
                  <th className="px-4 py-3 font-semibold">{ACTIONS.accessGroups} &amp; Role</th>
                  <th className="px-4 py-3 font-semibold">Effective Agents</th>
                  <th className="px-4 py-3 font-semibold">Branch access</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#cad9ee]">
                {userPage.pageItems.map((user) => {
                  const userGroups = (user.groupIds ?? []).map((gid) => groupMap.get(gid)?.name ?? gid);
                  const effectiveAgents = summarizeAgentsForUser(user.groupIds);
                  return (
                    <tr key={user.uid} className={editingUid === user.uid ? 'bg-blue-50/70' : 'hover:bg-blue-50'}>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-[#0f2544]">{user.displayName}</span>
                          {user.uid === authContext.uid && (
                            <StatusBadge tone="info">You</StatusBadge>
                          )}
                          {user.invitedPending && (
                            <StatusBadge tone="neutral">Invited</StatusBadge>
                          )}
                        </div>
                        <div className="text-xs text-slate-500">{user.email}</div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {userGroups.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {userGroups.map((name) => (
                              <span
                                key={name}
                                className="rounded border border-[#2563eb]/15 bg-blue-50 px-1.5 py-0.5 font-medium text-[#2563eb]"
                              >
                                {name}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-slate-700">{user.role} (Legacy role)</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {user.groupIds && user.groupIds.length > 0 ? (
                          effectiveAgents.length > 0 ? (
                            effectiveAgents.map((a) => AGENT_LABELS[a]).join(', ')
                          ) : (
                            <span className="text-slate-400">Admin only (no confidential agents)</span>
                          )
                        ) : (
                          <span className="text-slate-500">Derived from {user.role}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        <div>Primary: {user.branchId}</div>
                        <div className="text-slate-400">
                          Permitted: {(user.allowedBranchIds?.length ? user.allowedBranchIds : [user.branchId]).join(', ')}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge tone={user.active ? 'success' : 'neutral'}>
                          {user.active ? 'Active' : 'Inactive'}
                        </StatusBadge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => startEditing(user)}
                          className="rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-[#dce8f8]"
                        >
                          {editingUid === user.uid ? 'Editing' : 'Edit assignment'}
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
        <section className="space-y-4 amu-section-band rounded-xl p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <UserRoundCog className="mt-0.5 h-5 w-5 shrink-0 text-[#2563eb]" />
            <div>
              <h2 className="text-sm font-semibold text-[#0f2544]">Edit assignment: {selectedUser.displayName}</h2>
              <p className="text-xs text-slate-500">{selectedUser.email} · UID {selectedUser.uid}</p>
            </div>
          </div>
          {selectedUser.uid === authContext.uid && (
            <SystemNotice tone="warning" title="Self-edit protection active">
              You cannot modify your own role, groups, branch scope, or status. To access business agents, have another administrator assign a business group or sign in with a separate business account.
            </SystemNotice>
          )}
          <fieldset
            disabled={saving || selectedUser.uid === authContext.uid}
            className="grid gap-4 md:grid-cols-2 disabled:opacity-60"
          >
            <div className="space-y-2 md:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-700">Assigned {ACTIONS.accessGroups}</span>
                <span className="text-[11px] text-slate-500">
                  Effective agents:{' '}
                  {draftGroupIds.length > 0
                    ? summarizeAgentsForUser(draftGroupIds).map((a) => AGENT_LABELS[a]).join(', ') || 'None (Technical Administration)'
                    : `Legacy fallback (${draftRole})`}
                </span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {groups.map((g) => (
                  <label
                    key={g.id}
                    className="flex items-start gap-2 rounded-lg border border-[#bfd1ea] bg-[#e6eef8] p-2.5 text-xs text-slate-700"
                  >
                    <input
                      type="checkbox"
                      checked={draftGroupIds.includes(g.id)}
                      onChange={() => toggleDraftGroup(g.id)}
                      className="mt-0.5 rounded border-[#b0c6e3] text-[#2563eb] focus:ring-[#2563eb]/20"
                    />
                    <span>
                      <span className="block font-semibold text-[#0f2544]">{g.name}</span>
                      <span className="block text-[11px] text-slate-500">{g.baseRole}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
            {draftGroupIds.length === 0 && (
              <label className="space-y-1.5 text-xs font-medium text-slate-700">
                Legacy fallback role
                <select
                  value={draftRole}
                  onChange={(event) => setDraftRole(event.target.value as EnterpriseRole)}
                  className="block w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm"
                >
                  {ALL_ROLES.map((role) => <option key={role} value={role}>{role}</option>)}
                </select>
              </label>
            )}
            <label className="space-y-1.5 text-xs font-medium text-slate-700">
              Primary branch
              <select
                value={draftBranchId}
                onChange={(event) => {
                  const nextBranchId = event.target.value;
                  setDraftBranchId(nextBranchId);
                  setDraftAllowedBranchIds((current) => Array.from(new Set([...current, nextBranchId])));
                }}
                className="block w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm"
              >
                {branchOptions.map((branch) => <option key={branch.id} value={branch.id}>{branch.label}</option>)}
              </select>
            </label>
            <div className="space-y-2 md:col-span-2">
              <div className="text-xs font-medium text-slate-700">Permitted branches</div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {branchOptions.map((branch) => (
                  <label key={branch.id} className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={draftAllowedBranchIds.includes(branch.id) || branch.id === draftBranchId}
                      disabled={branch.id === draftBranchId}
                      onChange={() => toggleAllowedBranch(branch.id)}
                      className="rounded border-[#b0c6e3] text-[#2563eb] focus:ring-[#2563eb]/20"
                    />
                    {branch.label}{branch.id === draftBranchId ? ' · primary' : ''}
                  </label>
                ))}
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={draftActive}
                onChange={(event) => setDraftActive(event.target.checked)}
                className="rounded border-[#b0c6e3] text-[#2563eb] focus:ring-[#2563eb]/20"
              />
              Account active
            </label>
            <label className="space-y-1.5 text-xs font-medium text-slate-700 md:col-span-2">
              Audit reason <span className="font-normal text-slate-500">(required; at least 3 characters)</span>
              <textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                rows={2}
                maxLength={240}
                className="block w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm font-normal"
                placeholder="Explain why this assignment is changing"
              />
            </label>
          </fieldset>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingUid('')}
              disabled={saving}
              className="rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-xs font-medium text-slate-700 hover:bg-blue-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void saveAssignment()}
              disabled={saving || selectedUser.uid === authContext.uid || reason.trim().length < 3}
              className="inline-flex items-center gap-2 rounded-md bg-[#2563eb] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1d4ed8] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving…' : 'Save assignment'}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

const ALL_PERMISSION_KEYS: Array<{ key: keyof RolePermissions; label: string }> = [
  { key: 'viewCustomerPii', label: 'Customer PII' },
  { key: 'createQuotations', label: 'Prepare Quotations' },
  { key: 'approveQuotations', label: 'Approve Quotations' },
  { key: 'viewCostsAndMargins', label: 'View Costs & Margins' },
  { key: 'approveOutreach', label: 'Approve Outreach' },
  { key: 'manageInventory', label: 'Manage Inventory Insights' },
  { key: 'approvePurchaseOrders', label: 'Approve PO Insights' },
  { key: 'manageAssetsAndService', label: 'Assets & Service Insights' },
  { key: 'exportReports', label: 'Export Reports' },
  { key: 'manageUsersAndIntegrations', label: 'Manage Users, Groups & Integrations' },
  { key: 'viewAuditLogs', label: 'View Audit Logs' },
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

function getGroupCardStyle(group: AmuGroup): { card: string; header: string; title: string; badge: 'coral' | 'info' | 'success' | 'warning' | 'neutral' } {
  if (group.allowedAgents.length === 0) {
    return {
      card: 'amu-card-coral',
      header: 'border-[#9be0c1] bg-[#d2f2e3]',
      title: 'text-[#7c2310]',
      badge: 'coral',
    };
  }
  const lower = group.name.toLowerCase();
  if (lower.includes('general') || lower.includes('executive') || lower.includes('director')) {
    return {
      card: 'amu-card-sky',
      header: 'border-[#abc8f4] bg-[#dce9fd]',
      title: 'text-[#123d8a]',
      badge: 'info',
    };
  }
  if (lower.includes('sales') || lower.includes('customer')) {
    return {
      card: 'amu-card-teal',
      header: 'border-[#96dcd2] bg-[#c9eee8]',
      title: 'text-[#06524d]',
      badge: 'success',
    };
  }
  if (lower.includes('inventory') || lower.includes('warehouse') || lower.includes('service') || lower.includes('operations')) {
    return {
      card: 'amu-card-amber',
      header: 'border-[#f0cb73] bg-[#fbe9b2]',
      title: 'text-[#6c3f05]',
      badge: 'warning',
    };
  }
  return {
    card: 'amu-card-slate',
    header: 'border-[#bcc9dc] bg-[#dde5f1]',
    title: 'text-[#193252]',
    badge: 'neutral',
  };
}

function RolesPermissionsView({ authContext }: { authContext: AuthContext }) {
  const role = authContext.role;
  const canEditGroups = role === EnterpriseRole.SYSTEM_ADMIN;
  const [activeTab, setActiveTab] = useState<'groups' | 'matrix'>('groups');
  const [matrixCategory, setMatrixCategory] = useState<string>('ALL');
  const [groups, setGroups] = useState<AmuGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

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
      setError(err instanceof Error ? err.message : 'Unable to load AMU groups.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadGroups();
  }, [loadGroups]);

  function openCreateGroup() {
    setActiveTab('groups');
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
    setFeedback('');
  }

  function openEditGroup(group: AmuGroup) {
    setActiveTab('groups');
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
    setFeedback('');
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
      setError('Enter an audit reason of at least 3 characters.');
      return;
    }
    setSavingGroup(true);
    setError('');
    setFeedback('');
    try {
      const payloadBody = {
        name: draftName.trim(),
        description: draftDescription.trim() || `${draftName.trim()} AMU access group`,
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
        throw new Error('Server did not return the saved AMU group.');
      }
      setGroups((current) => {
        const exists = current.some((g) => g.id === result.group!.id);
        return exists
          ? current.map((g) => (g.id === result.group!.id ? result.group! : g))
          : [...current, result.group!];
      });
      setFeedback(`Saved AMU group "${result.group.name}".`);
      closeEditor();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save AMU group.');
    } finally {
      setSavingGroup(false);
    }
  }

  const builtInCount = groups.filter((g) => g.isSystemBuiltIn).length;
  const customCount = groups.length - builtInCount;
  const filteredMatrixGroups =
    matrixCategory === 'ALL'
      ? PERMISSION_GROUPS
      : PERMISSION_GROUPS.filter((g) => g.title === matrixCategory);
  const editorOpen = (creatingGroup || Boolean(editingGroupId)) && canEditGroups;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Roles & Permissions"
        subtitle="Manage AMU access groups, authorized business agents, and server-enforced capabilities."
        badge={<StatusBadge tone="info">AMU Governance</StatusBadge>}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadGroups()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#b4cceb] bg-[#e2ecfa] px-3 py-2 text-xs font-semibold text-[#173f78] hover:bg-[#d3e2f7] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {canEditGroups && (
              <button
                type="button"
                onClick={openCreateGroup}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0ca678] px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#098c65]"
              >
                <Plus className="h-4 w-4" />
                New AMU Group
              </button>
            )}
          </div>
        }
      />

      {/* Section 1: Summary KPIs */}
      <section aria-label="Group summary" className="grid gap-4 sm:grid-cols-3">
        <KpiCard
          label={`Total ${ACTIONS.accessGroups}`}
          value={groups.length}
          subtext="Server-enforced access policies"
          variant="blue-teal"
        />
        <KpiCard
          label="Built-in Groups"
          value={builtInCount}
          subtext="System baseline policies"
          tone="success"
        />
        <KpiCard
          label="Custom Groups"
          value={customCount}
          subtext="Organization-defined policies"
          variant="coral"
        />
      </section>

      {error && <SystemNotice tone="error" title="Group operation failed">{error}</SystemNotice>}
      {feedback && <SystemNotice tone="success">{feedback}</SystemNotice>}

      {/* Section 2: Clear Tab Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ViewTabs
          label="Roles and permissions sections"
          activeId={activeTab}
          onChange={setActiveTab}
          items={[
            { id: 'groups', label: `${ACTIONS.accessGroups} (${groups.length})` },
            { id: 'matrix', label: ACTIONS.defaultRolePermissions },
          ]}
        />
        {activeTab === 'matrix' && (
          <FilterSelect
            label="Filter permission category"
            value={matrixCategory}
            onChange={setMatrixCategory}
            className="sm:w-64"
            options={[
              { value: 'ALL', label: 'All permission categories' },
              ...PERMISSION_GROUPS.map((g) => ({ value: g.title, label: g.title })),
            ]}
          />
        )}
      </div>

      {/* Section 3A: AMU Groups Workspace */}
      {activeTab === 'groups' && (
        <div className="space-y-6">
          {/* Active Group Editor Panel (3 clearly separated bands) */}
          {editorOpen && (
            <section className="amu-section-band overflow-hidden rounded-xl border-2 border-[#2563eb]/40">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#b7cef0] bg-[#dce9fd] px-5 py-3.5">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#2563eb] text-white">
                    <ShieldCheck className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-[#0e2647]">
                      {creatingGroup ? 'Create New AMU Group' : `Edit Group: ${draftName}`}
                    </h2>
                    <p className="text-[11px] text-[#355680]">
                      Changes take effect immediately on each member&apos;s next request.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeEditor}
                  disabled={savingGroup}
                  aria-label="Close group editor"
                  className="rounded-lg p-1.5 text-[#355680] hover:bg-[#c8dbf7] hover:text-[#0e2647]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="divide-y divide-[#c6d6ec]">
                {/* Editor Band 1: Identity */}
                <div className="space-y-3 bg-[#f1f5fc] p-5">
                  <div className="text-xs font-bold uppercase tracking-wide text-[#1748a8]">
                    01 · Group Identity
                  </div>
                  <div className="grid gap-4 md:grid-cols-3">
                    <label className="space-y-1 text-xs font-semibold text-[#233d61]">
                      Group Name
                      <input
                        type="text"
                        value={draftName}
                        onChange={(e) => setDraftName(e.target.value)}
                        placeholder="e.g. Regional Sales Lead"
                        className="block w-full rounded-lg border border-[#b4cae6] bg-[#fafcff] px-3 py-2 text-sm font-normal text-[#0e2647]"
                      />
                    </label>
                    <label className="space-y-1 text-xs font-semibold text-[#233d61]">
                      Base Audit Role
                      <select
                        value={draftBaseRole}
                        onChange={(e) => setDraftBaseRole(e.target.value as EnterpriseRole)}
                        className="block w-full rounded-lg border border-[#b4cae6] bg-[#fafcff] px-3 py-2 text-sm font-normal text-[#0e2647]"
                      >
                        {ALL_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-xs font-semibold text-[#233d61]">
                      Description
                      <input
                        type="text"
                        value={draftDescription}
                        onChange={(e) => setDraftDescription(e.target.value)}
                        placeholder="Short purpose of this group"
                        className="block w-full rounded-lg border border-[#b4cae6] bg-[#fafcff] px-3 py-2 text-sm font-normal text-[#0e2647]"
                      />
                    </label>
                  </div>
                </div>

                {/* Editor Band 2: Business Agents */}
                <div className="space-y-3 bg-[#e6f5f3] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-[#075953]">
                      02 · Authorized Business Agents
                    </span>
                    <span className="text-xs font-semibold text-[#0c6660]">
                      {draftAgents.length} of {ALL_AGENT_KEYS.length} selected
                    </span>
                  </div>
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {ALL_AGENT_KEYS.map((agent) => {
                      const active = draftAgents.includes(agent);
                      return (
                        <label
                          key={agent}
                          className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs font-semibold transition-colors ${
                            active
                              ? 'border-[#0aa89e] bg-[#ccf3eb] text-[#064a46]'
                              : 'border-[#b4d6d1] bg-[#f0faf8] text-[#3a5c58] hover:bg-[#dff3ef]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={active}
                            onChange={() => toggleAgent(agent)}
                            className="rounded border-[#7ec8be] text-[#0aa89e]"
                          />
                          <span>{AGENT_LABELS[agent]}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* Editor Band 3: Capabilities & Audit Reason */}
                <div className="space-y-4 bg-[#fef3ee] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-[#9a2e16]">
                      03 · Capabilities, Branch Scope &amp; Audit Reason
                    </span>
                    <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#9be0c1] bg-[#ffe4da] px-3 py-1.5 text-xs font-bold text-[#0b5340]">
                      <input
                        type="checkbox"
                        checked={draftAllowAllBranches}
                        onChange={(e) => setDraftAllowAllBranches(e.target.checked)}
                        className="rounded border-[#72c9a2] text-[#0ca678]"
                      />
                      Allow all branches (Company-wide)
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
                              ? 'border-[#f29d8b] bg-[#ffe1d8] text-[#7c2310]'
                              : 'border-[#eccbc0] bg-[#fff8f5] text-[#5e3b31] hover:bg-[#fdece6]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => togglePerm(perm.key)}
                            className="rounded border-[#72c9a2] text-[#0ca678]"
                          />
                          <span>{perm.label}</span>
                        </label>
                      );
                    })}
                  </div>
                  <div className="flex flex-col gap-3 border-t border-[#f3cbbd] pt-4 sm:flex-row sm:items-end sm:justify-between">
                    <label className="flex-1 space-y-1 text-xs font-semibold text-[#6e2414]">
                      Audit Reason <span className="font-normal text-[#935345]">(required; min 3 characters)</span>
                      <input
                        type="text"
                        value={draftReason}
                        onChange={(e) => setDraftReason(e.target.value)}
                        placeholder="e.g. Grant regional sales manager reporting access"
                        className="block w-full rounded-lg border border-[#e7b6a5] bg-[#fffaf8] px-3 py-2 text-sm font-normal text-[#0e2647]"
                      />
                    </label>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={closeEditor}
                        disabled={savingGroup}
                        className="rounded-lg border border-[#e7b6a5] bg-[#fff3ee] px-3.5 py-2 text-xs font-semibold text-[#7c2310] hover:bg-[#fde1d6]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveGroup()}
                        disabled={savingGroup || draftReason.trim().length < 3}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#0ca678] px-4 py-2 text-xs font-bold text-white hover:bg-[#098c65] disabled:opacity-50"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingGroup ? 'Saving…' : 'Save AMU Group'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Clean 2-Column Color-Coded Group Directory */}
          <section className="amu-section-band overflow-hidden rounded-xl">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#b7cef0] bg-[#e3edfc] px-5 py-3">
              <div>
                <h2 className="text-sm font-bold text-[#0e2647]">Active Access Groups</h2>
                <p className="text-[11px] text-[#3f5b80]">
                  AMU Administrator stays isolated from business agents unless paired with a business group.
                </p>
              </div>
              {loading && <span className="text-xs font-semibold text-[#2563eb]">Loading…</span>}
            </div>
            <div className="grid gap-4 p-5 md:grid-cols-2">
              {groups.map((group) => {
                const style = getGroupCardStyle(group);
                const grantedCount = ALL_PERMISSION_KEYS.filter((p) => group.permissions[p.key]).length;
                return (
                  <article key={group.id} className={`${style.card} flex flex-col overflow-hidden rounded-xl`}>
                    <div className={`flex items-start justify-between gap-3 border-b px-4 py-3 ${style.header}`}>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className={`text-sm font-bold ${style.title}`}>{group.name}</h3>
                          <StatusBadge tone={style.badge}>
                            {group.allowedAgents.length === 0 ? 'Tech admin' : group.isSystemBuiltIn ? 'Built-in' : 'Custom'}
                          </StatusBadge>
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-xs text-[#314a6b]">{group.description}</p>
                      </div>
                      {canEditGroups && (
                        <button
                          type="button"
                          onClick={() => openEditGroup(group)}
                          className="shrink-0 rounded-lg border border-black/10 bg-white/65 px-2.5 py-1 text-xs font-bold text-[#0e2647] hover:bg-white/90"
                        >
                          Edit
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-3 divide-x divide-black/10 px-2 py-3 text-center text-xs">
                      <div className="px-2">
                        <div className="text-[11px] font-semibold text-[#425c7d]">Agents</div>
                        <div className={`mt-0.5 text-sm font-bold tabular-nums ${style.title}`}>
                          {group.allowedAgents.length} / {ALL_AGENT_KEYS.length}
                        </div>
                      </div>
                      <div className="px-2">
                        <div className="text-[11px] font-semibold text-[#425c7d]">Capabilities</div>
                        <div className={`mt-0.5 text-sm font-bold tabular-nums ${style.title}`}>
                          {grantedCount} granted
                        </div>
                      </div>
                      <div className="px-2">
                        <div className="text-[11px] font-semibold text-[#425c7d]">Branch Scope</div>
                        <div className={`mt-0.5 truncate text-xs font-bold ${style.title}`}>
                          {group.allowAllBranches ? 'All branches' : 'Assigned'}
                        </div>
                      </div>
                    </div>
                    {group.allowedAgents.length > 0 && (
                      <div className="mt-auto border-t border-black/10 bg-black/[0.025] px-4 py-2 text-[11px] font-medium text-[#2c4668]">
                        {group.allowedAgents.map((a) => AGENT_LABELS[a]).join(' · ')}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* Section 3B: Base Role Reference Matrix (Dedicated Clean Tab) */}
      {activeTab === 'matrix' && (
        <div className="space-y-4">
          <SystemNotice tone="info" title="Read-only reference defaults">
            Built-in base roles shown below are system defaults. To customize access for users, create or edit an access policy in the <strong>{ACTIONS.accessGroups}</strong> tab.
          </SystemNotice>
          <section className="amu-section-band overflow-hidden rounded-xl">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] border-collapse text-left text-xs">
                <thead>
                  <tr>
                    <th className="sticky left-0 z-10 min-w-72 bg-[#d5e4f7] px-4 py-3 font-bold text-[#102a4e]">
                      Capability
                    </th>
                    {ALL_ROLES.map((roleName) => (
                      <th
                        key={roleName}
                        className={`min-w-28 px-3 py-3 text-center font-bold ${
                          roleName === role ? 'bg-[#0ca678]/15 text-[#095944]' : ''
                        }`}
                      >
                        <span className="block">{roleName}</span>
                        {roleName === role && (
                          <span className="mt-0.5 block text-[10px] font-semibold text-[#c2410c]">
                            Your role
                          </span>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#d4e0ef]">
                  {filteredMatrixGroups.map((group) => (
                    <Fragment key={group.title}>
                      <tr className="!bg-[#dce9f9]">
                        <th
                          colSpan={ALL_ROLES.length + 1}
                          className="px-4 py-2 text-left text-[11px] font-bold uppercase tracking-wide text-[#1748a8]"
                        >
                          {group.title}
                        </th>
                      </tr>
                      {group.rows.map((permission) => (
                        <tr key={permission.key}>
                          <th className="sticky left-0 z-10 bg-inherit px-4 py-3 text-left font-bold text-[#0e2647]">
                            {permission.label}
                            <span className="mt-0.5 block max-w-72 font-normal leading-relaxed text-[#496387]">
                              {permission.description}
                            </span>
                          </th>
                          {ALL_ROLES.map((roleName) => {
                            const allowed = ROLE_PERMISSIONS[roleName][permission.key];
                            return (
                              <td
                                key={roleName}
                                className={`px-3 py-3 text-center ${
                                  roleName === role ? 'bg-[#0ca678]/[0.05]' : ''
                                }`}
                              >
                                {allowed ? (
                                  <span
                                    aria-label="Allowed"
                                    className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#0aa89e] text-white"
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                  </span>
                                ) : (
                                  <span className="text-[#94a8c4]" aria-label="Not granted">
                                    —
                                  </span>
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
        </div>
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
        <PageHeader title="Audit Logs" subtitle="Read-only server-generated security events." />
        <SystemNotice tone="warning" title="Audit access restricted">
          The server does not authorize this role to view audit records.
        </SystemNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Audit Logs"
        subtitle="Read-only server audit records, filtered after server-side authorization and branch scoping."
        badge={<StatusBadge tone="info">Server records · max 150 returned</StatusBadge>}
        actions={
          <button
            type="button"
            onClick={() => void loadLogs()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm font-medium text-slate-700 hover:bg-blue-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        }
      />
      {error && <SystemNotice tone="error" title="Audit records unavailable">{error}</SystemNotice>}
      {refreshedAt && <p className="text-xs text-slate-500">Last loaded: {refreshedAt}</p>}

      <section className="grid gap-3 rounded-lg border border-[#bfd1ea] bg-[#e6eef8] p-4 sm:grid-cols-2 lg:grid-cols-3">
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
            className="block w-full rounded-md border border-[#b0c6e3] px-3 py-2 text-sm"
          />
        </label>
        <label className="space-y-1 text-xs font-medium text-slate-700">
          To date
          <input
            type="date"
            value={dateTo}
            onChange={(event) => setDateTo(event.target.value)}
            className="block w-full rounded-md border border-[#b0c6e3] px-3 py-2 text-sm"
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
                <thead className="bg-[#dce8f8] text-slate-700">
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
                <tbody className="divide-y divide-[#cad9ee]">
                  {pageLogs.map((log) => (
                    <tr key={log.id} className="align-top hover:bg-blue-50">
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatAuditDate(log.createdAt)}</td>
                      <td className="px-3 py-3">
                        <div className="font-medium text-slate-800">{log.actorEmail || log.actorUid}</div>
                        <div className="text-slate-500">{log.actorRole}</div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-mono text-[#0f2544]">{log.action}</div>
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
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#bfd1ea] px-4 py-3">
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
                  className="rounded-md border border-[#b0c6e3] p-1.5 text-slate-700 disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="text-xs text-slate-600">Page {currentPage + 1} of {pageCount}</span>
                <button
                  type="button"
                  aria-label="Next audit page"
                  onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))}
                  disabled={currentPage >= pageCount - 1}
                  className="rounded-md border border-[#b0c6e3] p-1.5 text-slate-700 disabled:opacity-40"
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
  onPreferencesUpdated,
}: {
  data: WorkspaceDataset;
  authContext: AuthContext;
  onPreferencesUpdated?: (prefs: UserWorkspacePreferences) => void;
}) {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Personal preferences backed by /users/{uid}/private/preferences via UserPreferencesRepository
  const [preferredBranchId, setPreferredBranchId] = useState('');
  const [theme, setTheme] = useState<'light' | 'system'>('light');
  const [defaultHorizonDays, setDefaultHorizonDays] = useState<7 | 30 | 60 | 90 | 180>(30);
  const [prefsLoading, setPrefsLoading] = useState(false);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [prefsError, setPrefsError] = useState('');
  const [prefsFeedback, setPrefsFeedback] = useState('');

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

  const authorizedBranches = useMemo(() => {
    if (authContext.allowAllBranches) return data.branches;
    const allowed = new Set(authContext.allowedBranchIds);
    return data.branches.filter((b) => allowed.has(b.id));
  }, [authContext.allowAllBranches, authContext.allowedBranchIds, data.branches]);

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

  useEffect(() => {
    let active = true;
    setPrefsLoading(true);
    setPrefsError('');
    void loadUserPreferences(authContext.uid)
      .then((prefs) => {
        if (!active || !prefs) return;
        if (prefs.preferredBranchId) setPreferredBranchId(prefs.preferredBranchId);
        if (prefs.theme === 'light' || prefs.theme === 'system') setTheme(prefs.theme);
        if (prefs.defaultHorizonDays && [7, 30, 60, 90, 180].includes(prefs.defaultHorizonDays)) {
          setDefaultHorizonDays(prefs.defaultHorizonDays);
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        setPrefsError(
          err instanceof Error
            ? `Unable to load saved preferences: ${err.message}`
            : 'Unable to load saved personal preferences.',
        );
      })
      .finally(() => {
        if (active) setPrefsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [authContext.uid]);

  async function handleSavePreferences(event: React.FormEvent) {
    event.preventDefault();
    setPrefsSaving(true);
    setPrefsError('');
    setPrefsFeedback('');
    try {
      const saved = await saveUserPreferences(authContext.uid, {
        ...(preferredBranchId ? { preferredBranchId } : {}),
        theme,
        defaultHorizonDays,
      });
      setPrefsFeedback('Saved personal workspace preferences.');
      onPreferencesUpdated?.(saved);
    } catch (err) {
      setPrefsError(
        err instanceof Error
          ? `Failed to save preferences: ${err.message}`
          : 'Failed to save personal workspace preferences.',
      );
    } finally {
      setPrefsSaving(false);
    }
  }

  const source = data.provenance;
  const branchDescription = authContext.allowAllBranches
    ? 'All branches (server-authorized)'
    : authContext.allowedBranchIds.join(', ') || 'No branch assignments returned';

  return (
    <div className="space-y-5">
      <PageHeader
        title="Platform Settings"
        subtitle="Manage your private workspace preferences and inspect live server runtime status. Enterprise ERP policies remain in Odoo 18."
        badge={<StatusBadge tone="info">Preferences editable · System read-only</StatusBadge>}
        actions={
          <button
            type="button"
            onClick={() => void loadHealth()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm font-medium text-slate-700 hover:bg-blue-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            {ACTIONS.checkSystemStatus}
          </button>
        }
      />
      {error && <SystemNotice tone="error" title="API health check failed">{error}</SystemNotice>}

      <section className="amu-section-band rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#0f2544]">Personal Workspace Preferences</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Stored privately in your user document (<code>/users/{'{uid}'}/private/preferences</code>). Never grants additional branch or role access.
            </p>
          </div>
          {prefsLoading && <span className="text-xs text-slate-500">Loading…</span>}
        </div>
        {prefsError && <SystemNotice tone="error">{prefsError}</SystemNotice>}
        {prefsFeedback && <SystemNotice tone="success">{prefsFeedback}</SystemNotice>}
        <form onSubmit={(e) => void handleSavePreferences(e)} className="grid gap-4 sm:grid-cols-3">
          <label className="space-y-1 text-xs font-medium text-slate-700">
            Default branch filter
            <select
              value={preferredBranchId}
              onChange={(e) => setPreferredBranchId(e.target.value)}
              className="block w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm font-normal"
            >
              <option value="">All authorized branches</option>
              {authorizedBranches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.city} ({branch.warehouseCode})
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-xs font-medium text-slate-700">
            Default forecast horizon
            <select
              value={String(defaultHorizonDays)}
              onChange={(e) =>
                setDefaultHorizonDays(Number(e.target.value) as 7 | 30 | 60 | 90 | 180)
              }
              className="block w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm font-normal"
            >
              {[7, 30, 60, 90, 180].map((days) => (
                <option key={days} value={String(days)}>
                  {days} days
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-xs font-medium text-slate-700">
            Theme preference
            <select
              value={theme}
              onChange={(e) => setTheme(e.target.value as 'light' | 'system')}
              className="block w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm font-normal"
            >
              <option value="light">Light</option>
              <option value="system">System default</option>
            </select>
          </label>
          <div className="sm:col-span-3 flex justify-end">
            <button
              type="submit"
              disabled={prefsSaving}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#2563eb] px-4 py-2 text-xs font-medium text-white hover:bg-[#1d4ed8] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {prefsSaving ? 'Saving…' : ACTIONS.saveMyPreferences}
            </button>
          </div>
        </form>
      </section>

      <section className="amu-section-band rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#0f2544]">Draft Retention &amp; Archiving Policy</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Centralized inactivity policy for eligible AMU working drafts. Defaults to archiving rather than deleting. Approved technical assessments, audit history, and Odoo-linked records are always preserved.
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
        {retentionFeedback && <SystemNotice tone="success">{retentionFeedback}</SystemNotice>}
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
              className="block w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm font-normal disabled:opacity-60"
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
              className="block w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm font-normal disabled:opacity-60"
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
              className="block w-full rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-sm font-normal disabled:opacity-60"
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
                className="inline-flex items-center gap-1.5 rounded-md bg-[#2563eb] px-4 py-2 text-xs font-medium text-white hover:bg-[#1d4ed8] disabled:opacity-50"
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
          <SettingRow label="Platform" value="AMU Sales Intelligence Platform" />
          <SettingRow label="Environment" value={health?.nodeEnv ?? 'Not checked'} />
          <SettingRow label="Selected theme" value={theme === 'system' ? 'System default' : 'Light theme'} />
        </SettingsSection>
        <SettingsSection title="Business configuration">
          <SettingRow label="Branch scope" value={branchDescription} />
          <SettingRow label="Default horizon" value={`${defaultHorizonDays} days`} />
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
            label="Authorized AMU agents"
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
      <h2 className="mb-3 text-sm font-semibold text-[#0f2544]">{title}</h2>
      <dl className="divide-y divide-[#cad9ee]">{children}</dl>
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
