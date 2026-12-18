import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  UserPlus,
  UserRoundCog,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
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
  if (mode === 'users') {
    return <UserManagementView data={data} authContext={authContext} />;
  }
  if (mode === 'roles') return <RolesPermissionsView authContext={authContext} />;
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
              className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-3 py-2 text-sm font-medium text-white hover:bg-blue-800"
            >
              <UserPlus className="h-4 w-4" />
              {showInviteForm ? 'Close Provisioning' : 'Provision AMU User'}
            </button>
            <button
              type="button"
              onClick={() => void loadUsers()}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        }
      />

      <SystemNotice tone="info" title="AMU-owned user & group governance">
        AMU manages employee logins, AMU groups, agent access, and account status independently of Odoo. Passwords,
        tokens, and Odoo credentials are never exposed here.
      </SystemNotice>
      {error && <SystemNotice tone="error" title="User directory action failed">{error}</SystemNotice>}
      {feedback && <SystemNotice tone="success">{feedback}</SystemNotice>}

      {showInviteForm && (
        <section className="space-y-4 rounded-lg border border-blue-200 bg-blue-50/30 p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <UserPlus className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Provision / Invite AMU User</h2>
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
                className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal"
              />
            </label>
            <label className="space-y-1.5 text-xs font-medium text-slate-700">
              Full Name <span className="font-normal text-slate-500">(optional)</span>
              <input
                type="text"
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
                placeholder="Hanna Tesfaye"
                className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal"
              />
            </label>
            <label className="space-y-1.5 text-xs font-medium text-slate-700">
              Primary Branch
              <select
                value={inviteBranchId}
                onChange={(e) => setInviteBranchId(e.target.value)}
                className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal"
              >
                {branchOptions.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="space-y-2 md:col-span-3">
              <div className="text-xs font-medium text-slate-700">Assign AMU Groups</div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {groups.map((g) => (
                  <label
                    key={g.id}
                    className="flex items-start gap-2 rounded-md border border-slate-200 bg-white p-2.5 text-xs text-slate-700"
                  >
                    <input
                      type="checkbox"
                      checked={inviteGroupIds.includes(g.id)}
                      onChange={() => toggleInviteGroup(g.id)}
                      className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                    />
                    <span>
                      <span className="block font-semibold text-slate-900">{g.name}</span>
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
                className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowInviteForm(false)}
              disabled={inviting}
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void provisionUser()}
              disabled={inviting || inviteReason.trim().length < 3 || inviteGroupIds.length === 0}
              className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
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

      <section className="rounded-md border border-slate-200 bg-white">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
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
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-semibold">User</th>
                  <th className="px-4 py-3 font-semibold">AMU Groups &amp; Role</th>
                  <th className="px-4 py-3 font-semibold">Effective Agents</th>
                  <th className="px-4 py-3 font-semibold">Branch access</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {userPage.pageItems.map((user) => {
                  const userGroups = (user.groupIds ?? []).map((gid) => groupMap.get(gid)?.name ?? gid);
                  const effectiveAgents = summarizeAgentsForUser(user.groupIds);
                  return (
                    <tr key={user.uid} className={editingUid === user.uid ? 'bg-blue-50/60' : 'hover:bg-slate-50'}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-slate-900">{user.displayName}</span>
                          {user.invitedPending && (
                            <StatusBadge tone="info">Invited</StatusBadge>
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
                                className="rounded bg-blue-50 px-1.5 py-0.5 font-medium text-blue-800"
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
                          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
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
        <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <UserRoundCog className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Edit assignment: {selectedUser.displayName}</h2>
              <p className="text-xs text-slate-500">{selectedUser.email} · UID {selectedUser.uid}</p>
            </div>
          </div>
          {selectedUser.uid === authContext.uid && (
            <SystemNotice tone="warning">
              Self-edits are blocked by the server. Select another user to change an assignment.
            </SystemNotice>
          )}
          <fieldset
            disabled={saving || selectedUser.uid === authContext.uid}
            className="grid gap-4 md:grid-cols-2 disabled:opacity-60"
          >
            <div className="space-y-2 md:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-700">Assigned AMU Groups</span>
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
                    className="flex items-start gap-2 rounded-md border border-slate-200 bg-slate-50/50 p-2.5 text-xs text-slate-700"
                  >
                    <input
                      type="checkbox"
                      checked={draftGroupIds.includes(g.id)}
                      onChange={() => toggleDraftGroup(g.id)}
                      className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                    />
                    <span>
                      <span className="block font-semibold text-slate-900">{g.name}</span>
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
                  className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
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
                className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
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
                      className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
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
                className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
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
                className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal"
                placeholder="Explain why this assignment is changing"
              />
            </label>
          </fieldset>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingUid('')}
              disabled={saving}
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void saveAssignment()}
              disabled={saving || selectedUser.uid === authContext.uid || reason.trim().length < 3}
              className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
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

function RolesPermissionsView({ authContext }: { authContext: AuthContext }) {
  const role = authContext.role;
  const canEditGroups = role === EnterpriseRole.SYSTEM_ADMIN;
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
      setCreatingGroup(false);
      setEditingGroupId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save AMU group.');
    } finally {
      setSavingGroup(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Roles & Permissions"
        subtitle="Manage independent AMU groups, agent access entitlements, and server-enforced permission policies."
        badge={<StatusBadge tone="info">AMU Group Governance</StatusBadge>}
        actions={
          canEditGroups ? (
            <button
              type="button"
              onClick={openCreateGroup}
              className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-3 py-2 text-sm font-medium text-white hover:bg-blue-800"
            >
              <Plus className="h-4 w-4" />
              Create AMU Group
            </button>
          ) : undefined
        }
      />
      <SystemNotice tone="info" title="AMU-controlled group model">
        Permissions and agent entitlements are resolved by the Express backend from persisted AMU groups.
        AMU Administrator accounts remain strictly isolated from confidential business agents unless explicitly assigned to a business group.
      </SystemNotice>
      {error && <SystemNotice tone="error" title="Group operation failed">{error}</SystemNotice>}
      {feedback && <SystemNotice tone="success">{feedback}</SystemNotice>}

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">AMU Application Groups ({groups.length})</h2>
          {loading && <span className="text-xs text-slate-500">Loading groups…</span>}
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {groups.map((group) => (
            <div key={group.id} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">{group.name}</h3>
                    <StatusBadge tone={group.isSystemBuiltIn ? 'neutral' : 'info'}>
                      {group.isSystemBuiltIn ? 'Built-in' : 'Custom'}
                    </StatusBadge>
                    {group.allowedAgents.length === 0 && (
                      <StatusBadge tone="warning">Tech admin only</StatusBadge>
                    )}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">{group.description}</p>
                </div>
                {canEditGroups && (
                  <button
                    type="button"
                    onClick={() => openEditGroup(group)}
                    className="shrink-0 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Edit
                  </button>
                )}
              </div>
              <div className="space-y-1.5 border-t border-slate-100 pt-2.5 text-xs">
                <div>
                  <span className="font-medium text-slate-700">Agents: </span>
                  {group.allowedAgents.length > 0 ? (
                    group.allowedAgents.map((a) => AGENT_LABELS[a]).join(', ')
                  ) : (
                    <span className="text-slate-400">No business agents</span>
                  )}
                </div>
                <div>
                  <span className="font-medium text-slate-700">Permissions: </span>
                  {ALL_PERMISSION_KEYS.filter((p) => group.permissions[p.key])
                    .map((p) => p.label)
                    .join(', ') || 'Read-only baseline'}
                </div>
                <div>
                  <span className="font-medium text-slate-700">Branch scope: </span>
                  {group.allowAllBranches ? 'Company-wide (all branches)' : 'User-assigned branch(es)'}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {(creatingGroup || editingGroupId) && canEditGroups && (
        <section className="space-y-4 rounded-lg border border-blue-200 bg-white p-4 sm:p-5 shadow-sm">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                {creatingGroup ? 'Create New AMU Group' : `Edit AMU Group: ${draftName}`}
              </h2>
              <p className="text-xs text-slate-500">
                Configure agent access and granular server permissions. Changes apply on each user&apos;s next request.
              </p>
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <label className="space-y-1.5 text-xs font-medium text-slate-700">
              Group Name
              <input
                type="text"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                className="block w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-normal"
              />
            </label>
            <label className="space-y-1.5 text-xs font-medium text-slate-700">
              Base Audit Role
              <select
                value={draftBaseRole}
                onChange={(e) => setDraftBaseRole(e.target.value as EnterpriseRole)}
                className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal"
              >
                {ALL_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1.5 text-xs font-medium text-slate-700 md:col-span-2">
              Description
              <input
                type="text"
                value={draftDescription}
                onChange={(e) => setDraftDescription(e.target.value)}
                className="block w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-normal"
              />
            </label>
            <div className="space-y-2 md:col-span-2">
              <div className="text-xs font-medium text-slate-700">Authorized AMU Agents</div>
              <div className="grid gap-2 sm:grid-cols-3">
                {ALL_AGENT_KEYS.map((agent) => (
                  <label key={agent} className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={draftAgents.includes(agent)}
                      onChange={() => toggleAgent(agent)}
                      className="rounded border-slate-300 text-blue-700"
                    />
                    {AGENT_LABELS[agent]}
                  </label>
                ))}
              </div>
            </div>
            <div className="space-y-2 md:col-span-2">
              <div className="text-xs font-medium text-slate-700">Granular Capabilities</div>
              <div className="grid gap-2 sm:grid-cols-3">
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={draftAllowAllBranches}
                    onChange={(e) => setDraftAllowAllBranches(e.target.checked)}
                    className="rounded border-slate-300 text-blue-700"
                  />
                  Allow all branches (Company-wide)
                </label>
                {ALL_PERMISSION_KEYS.map((perm) => (
                  <label key={perm.key} className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={draftPerms[perm.key]}
                      onChange={() => togglePerm(perm.key)}
                      className="rounded border-slate-300 text-blue-700"
                    />
                    {perm.label}
                  </label>
                ))}
              </div>
            </div>
            <label className="space-y-1.5 text-xs font-medium text-slate-700 md:col-span-2">
              Audit Reason <span className="font-normal text-slate-500">(required; min 3 chars)</span>
              <input
                type="text"
                value={draftReason}
                onChange={(e) => setDraftReason(e.target.value)}
                placeholder="Configure regional sales group policy"
                className="block w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-normal"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setCreatingGroup(false);
                setEditingGroupId(null);
              }}
              disabled={savingGroup}
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void saveGroup()}
              disabled={savingGroup || draftReason.trim().length < 3}
              className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {savingGroup ? 'Saving…' : 'Save AMU Group'}
            </button>
          </div>
        </section>
      )}

      <section className="overflow-hidden rounded-md border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-4 py-3 text-xs font-semibold uppercase tracking-wide text-slate-600">
          Base Role Reference Matrix
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1050px] border-collapse text-left text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="sticky left-0 z-10 min-w-72 bg-slate-50 px-4 py-3 font-semibold">Permission</th>
                {ALL_ROLES.map((roleName) => (
                  <th key={roleName} className="min-w-32 px-3 py-3 text-center font-semibold">
                    <span className="block">{roleName}</span>
                    {roleName === role && <span className="mt-1 inline-block text-blue-700">Current role</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {PERMISSION_GROUPS.map((group) => (
                <Fragment key={group.title}>
                  <tr className="bg-slate-50/80">
                    <th colSpan={ALL_ROLES.length + 1} className="px-4 py-2 text-left font-semibold text-slate-700">
                      {group.title}
                    </th>
                  </tr>
                  {group.rows.map((permission) => (
                    <tr key={permission.key}>
                      <th className="sticky left-0 z-10 bg-white px-4 py-3 text-left font-medium text-slate-900">
                        {permission.label}
                        <span className="mt-0.5 block max-w-72 font-normal leading-relaxed text-slate-500">
                          {permission.description}
                        </span>
                      </th>
                      {ALL_ROLES.map((roleName) => (
                        <td key={roleName} className="px-3 py-3 text-center">
                          {ROLE_PERMISSIONS[roleName][permission.key] ? (
                            <StatusBadge tone="success">Allow</StatusBadge>
                          ) : (
                            <span className="text-slate-400" aria-label="Not granted">—</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <SystemNotice tone="warning" title="Policy editing unavailable">
        Changing role definitions requires a backend policy deployment. This page does not edit permissions or
        create a frontend-only authorization mechanism.
      </SystemNotice>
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
            className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        }
      />
      {error && <SystemNotice tone="error" title="Audit records unavailable">{error}</SystemNotice>}
      {refreshedAt && <p className="text-xs text-slate-500">Last loaded: {refreshedAt}</p>}

      <section className="grid gap-3 rounded-md border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-3">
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
            className="block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
        </label>
        <label className="space-y-1 text-xs font-medium text-slate-700">
          To date
          <input
            type="date"
            value={dateTo}
            onChange={(event) => setDateTo(event.target.value)}
            className="block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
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

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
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
                <thead className="bg-slate-50 text-slate-500">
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
                <tbody className="divide-y divide-slate-100">
                  {pageLogs.map((log) => (
                    <tr key={log.id} className="align-top hover:bg-slate-50">
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatAuditDate(log.createdAt)}</td>
                      <td className="px-3 py-3">
                        <div className="font-medium text-slate-800">{log.actorEmail || log.actorUid}</div>
                        <div className="text-slate-500">{log.actorRole}</div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-mono text-slate-900">{log.action}</div>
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
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3">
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
                  className="rounded-md border border-slate-300 p-1.5 text-slate-700 disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="text-xs text-slate-600">Page {currentPage + 1} of {pageCount}</span>
                <button
                  type="button"
                  aria-label="Next audit page"
                  onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))}
                  disabled={currentPage >= pageCount - 1}
                  className="rounded-md border border-slate-300 p-1.5 text-slate-700 disabled:opacity-40"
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
            className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Check API health
          </button>
        }
      />
      {error && <SystemNotice tone="error" title="API health check failed">{error}</SystemNotice>}

      <section className="rounded-lg border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Personal Workspace Preferences</h2>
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
              className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal"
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
              className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal"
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
              className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal"
            >
              <option value="light">Light</option>
              <option value="system">System default</option>
            </select>
          </label>
          <div className="sm:col-span-3 flex justify-end">
            <button
              type="submit"
              disabled={prefsSaving}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {prefsSaving ? 'Saving…' : 'Save Preferences'}
            </button>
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
          <SettingRow label="Knowledge records in current scope" value={String(data.knowledgeDocs.length)} />
          <SettingRow label="Index management" value="Use Knowledge Library → Rebuild Vector Index (admin only)." />
        </SettingsSection>
        <SettingsSection title="Security">
          <SettingRow label="Identity" value={authContext.email} />
          <SettingRow label="Verified email" value={authContext.emailVerified ? 'Verified' : 'Not verified'} />
          <SettingRow
            label="AMU Groups"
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
    <section className={`rounded-lg border border-slate-200 bg-white p-4 sm:p-5 ${className}`}>
      <h2 className="mb-3 text-sm font-semibold text-slate-900">{title}</h2>
      <dl className="divide-y divide-slate-100">{children}</dl>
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
