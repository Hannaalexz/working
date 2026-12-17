import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Save,
  Search,
  UserRoundCog,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import {
  ALL_ROLES,
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type AuditEventCategory,
  type AuditEventOutcome,
  type AuditLog,
  type AuthContext,
  type RolePermissions,
} from '../types/enterprise.ts';
import {
  EmptyState,
  KpiCard,
  PageHeader,
  StatusBadge,
  SystemNotice,
} from './ui/WorkspacePrimitives.tsx';

export type AdministrationMode = 'users' | 'roles' | 'audit' | 'settings';

interface Props {
  mode: AdministrationMode;
  data: WorkspaceDataset;
  authContext: AuthContext;
  branchFilter: string;
}

interface DirectoryUser {
  uid: string;
  email: string;
  displayName: string;
  role: EnterpriseRole;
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
}

interface AssignmentResponse {
  assignment?: DirectoryUser;
}

interface HealthResponse {
  status?: string;
  service?: string;
  port?: number;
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
        description: 'Create local advisory drafts; this does not create an official Odoo quotation.',
      },
      {
        key: 'approveQuotations',
        label: 'Approve quotation drafts',
        description: 'Approve advisory quotation workflows within the platform.',
      },
      {
        key: 'approveOutreach',
        label: 'Approve customer outreach',
        description: 'Approve customer outreach drafts where supported.',
      },
    ],
  },
  {
    title: 'Products, inventory, and finance',
    rows: [
      {
        key: 'manageInventory',
        label: 'Inventory management capability',
        description: 'Access inventory decision functions; operational stock changes remain in Odoo.',
      },
      {
        key: 'approvePurchaseOrders',
        label: 'Approve purchase-order proposals',
        description: 'Access approval capability for advisory purchase-order proposals.',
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
}: Props) {
  if (mode === 'users') {
    return <UserManagementView data={data} authContext={authContext} />;
  }
  if (mode === 'roles') return <RolesPermissionsView role={authContext.role} />;
  if (mode === 'audit') {
    return (
      <AuditLogsView
        authContext={authContext}
        branchFilter={branchFilter}
        branches={data.branches}
      />
    );
  }
  return <PlatformSettingsView data={data} authContext={authContext} />;
}

function UserManagementView({
  data,
  authContext,
}: {
  data: WorkspaceDataset;
  authContext: AuthContext;
}) {
  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [editingUid, setEditingUid] = useState('');
  const [draftRole, setDraftRole] = useState<EnterpriseRole>(EnterpriseRole.AUDITOR);
  const [draftBranchId, setDraftBranchId] = useState('');
  const [draftAllowedBranchIds, setDraftAllowedBranchIds] = useState<string[]>([]);
  const [draftActive, setDraftActive] = useState(true);
  const [reason, setReason] = useState('');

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

  const visibleUsers = useMemo(() => {
    const query = search.trim().toLowerCase();
    return users.filter((user) => {
      const textMatches =
        !query ||
        `${user.displayName} ${user.email} ${user.role} ${user.branchId}`.toLowerCase().includes(query);
      const statusMatches =
        statusFilter === 'all' ||
        (statusFilter === 'active' ? user.active : !user.active);
      return textMatches && statusMatches;
    });
  }, [search, statusFilter, users]);

  function startEditing(user: DirectoryUser) {
    setEditingUid(user.uid);
    setDraftRole(user.role);
    setDraftBranchId(user.branchId);
    setDraftAllowedBranchIds(
      Array.from(new Set([user.branchId, ...(user.allowedBranchIds ?? [])])),
    );
    setDraftActive(user.active);
    setReason('');
    setFeedback('');
    setError('');
  }

  function toggleAllowedBranch(branchId: string) {
    setDraftAllowedBranchIds((current) =>
      current.includes(branchId)
        ? current.filter((id) => id !== branchId && id !== draftBranchId)
        : [...current, branchId],
    );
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
      const payload = await apiRequestJson<AssignmentResponse>(
        `/api/admin/users/${encodeURIComponent(target.uid)}/assignment`,
        {
          method: 'PUT',
          body: JSON.stringify({
            email: target.email,
            displayName: target.displayName,
            role: draftRole,
            branchId: draftBranchId,
            allowedBranchIds: Array.from(
              new Set([draftBranchId, ...draftAllowedBranchIds]),
            ),
            active: draftActive,
            reason: reason.trim(),
          }),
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
        <PageHeader title="User Management" subtitle="User assignments are managed by System Administrators." />
        <SystemNotice tone="warning" title="Restricted administration">
          The existing user-directory and assignment APIs require the System Administrator role. No client-side
          user database or alternate role-management path is available.
        </SystemNotice>
      </div>
    );
  }

  const selectedUser = users.find((user) => user.uid === editingUid);

  return (
    <div className="space-y-5">
      <PageHeader
        title="User Management"
        subtitle="Search the server-managed directory and edit supported assignments. Changes require an audit reason."
        badge={<StatusBadge tone="info">System Administrator</StatusBadge>}
        actions={
          <button
            type="button"
            onClick={() => void loadUsers()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        }
      />

      <SystemNotice tone="info" title="Server-owned user assignments">
        Role, primary/permitted branches, and active status are stored by the server. Email verification and last
        activity are not provided by the existing user-directory API. Passwords, hashes, tokens, and credentials
        are never displayed here.
      </SystemNotice>
      {error && <SystemNotice tone="error" title="User directory action failed">{error}</SystemNotice>}
      {feedback && <SystemNotice tone="success">{feedback}</SystemNotice>}

      <div className="grid gap-3 sm:grid-cols-3">
        <KpiCard label="Directory records loaded" value={users.length} subtext="Server endpoint returns at most 200 users." />
        <KpiCard label="Active accounts" value={users.filter((user) => user.active).length} tone="success" />
        <KpiCard label="Inactive accounts" value={users.filter((user) => !user.active).length} tone="warning" />
      </div>

      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative min-w-0 flex-1 sm:max-w-md">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search name, email, role, or branch"
              aria-label="Search users"
              className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900"
            />
          </div>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
            Account status
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-800"
            >
              <option value="all">All</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </label>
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
                  <th className="px-4 py-3 font-semibold">Role</th>
                  <th className="px-4 py-3 font-semibold">Branch access</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleUsers.map((user) => (
                  <tr key={user.uid} className={editingUid === user.uid ? 'bg-blue-50/60' : 'hover:bg-slate-50'}>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{user.displayName}</div>
                      <div className="text-xs text-slate-500">{user.email}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-700">{user.role}</td>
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
                ))}
              </tbody>
            </table>
          </div>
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
            <label className="space-y-1.5 text-xs font-medium text-slate-700">
              Server role
              <select
                value={draftRole}
                onChange={(event) => setDraftRole(event.target.value as EnterpriseRole)}
                className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {ALL_ROLES.map((role) => <option key={role} value={role}>{role}</option>)}
              </select>
            </label>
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

function RolesPermissionsView({ role }: { role: EnterpriseRole }) {
  return (
    <div className="space-y-5">
      <PageHeader
        title="Roles & Permissions"
        subtitle="Read-only view of the existing server policy. Role editing is not implemented in the administration UI."
        badge={<StatusBadge tone="info">Server-enforced</StatusBadge>}
      />
      <SystemNotice tone="info" title="Authorization remains server-side">
        This matrix describes the configured role policy; it cannot grant access. Branch scope is assigned per user
        and enforced by the server. API endpoints remain authoritative even when a navigation item is hidden.
      </SystemNotice>
      <SystemNotice tone="info" title="No separate dashboard permission exists">
        The current policy has no dedicated permission flags for the executive overview, catalog browsing, or
        read-only AI tools. Those pages use authenticated, branch-scoped data and server-side field redaction.
      </SystemNotice>
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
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
        (!branchFilter || log.branchId === branchFilter)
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

      <section className="grid gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-3">
        <label className="space-y-1 text-xs font-medium text-slate-700">
          Search events
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Actor, action, resource, or summary"
            className="block w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-normal"
          />
        </label>
        <label className="space-y-1 text-xs font-medium text-slate-700">
          User
          <select
            value={actorUid}
            onChange={(event) => setActorUid(event.target.value)}
            className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">All returned users</option>
            {actors.map((actor) => <option key={actor.uid} value={actor.uid}>{actor.label}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs font-medium text-slate-700">
          Event category
          <select
            value={category}
            onChange={(event) => setCategory(event.target.value as AuditEventCategory | '')}
            className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">All categories</option>
            {(['AUTH', 'AUTHZ', 'ADMIN', 'BRANCH', 'SYSTEM'] as const).map((value) => (
              <option key={value} value={value}>{value}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs font-medium text-slate-700">
          Outcome
          <select
            value={outcome}
            onChange={(event) => setOutcome(event.target.value as AuditEventOutcome | '')}
            className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">All outcomes</option>
            {(['SUCCESS', 'DENIED', 'ERROR'] as const).map((value) => (
              <option key={value} value={value}>{value}</option>
            ))}
          </select>
        </label>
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
        {branchFilter ? ` Current branch view: ${branchFilter}.` : ' Current branch view: all server-authorized branches.'}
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
}: {
  data: WorkspaceDataset;
  authContext: AuthContext;
}) {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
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
    <div className="space-y-5">
      <PageHeader
        title="Platform Settings"
        subtitle="Configuration and system information currently available from the platform; values are informational and not editable here."
        badge={<StatusBadge tone="neutral">Read-only</StatusBadge>}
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

      <div className="grid gap-4 md:grid-cols-2">
        <SettingsSection title="General">
          <SettingRow label="Platform" value="AMU Sales Intelligence Platform" />
          <SettingRow label="Theme" value="Light theme" />
          <SettingRow label="Preferences" value="No editable preference store is exposed." />
        </SettingsSection>
        <SettingsSection title="Business configuration">
          <SettingRow label="Branch scope" value={branchDescription} />
          <SettingRow label="Forecast policy" value="Read-only engine policy; no settings API is exposed." />
          <SettingRow label="Replenishment policy" value="Evidence-based recommendations; no settings API is exposed." />
          <SettingRow label="Warranty attention period" value="Assessment default is not editable from this page." />
        </SettingsSection>
        <SettingsSection title="AI and knowledge">
          <SettingRow label="AI Gateway" value="Existing gateway and deterministic fallback are used by supported pages." />
          <SettingRow label="Live model credentials" value="Status is not exposed by the current settings API." />
          <SettingRow label="Knowledge records in current scope" value={String(data.knowledgeDocs.length)} />
          <SettingRow label="Retrieval health" value="Not reported by the current health endpoint." />
        </SettingsSection>
        <SettingsSection title="Security">
          <SettingRow label="Identity" value={authContext.email} />
          <SettingRow label="Verified email" value={authContext.emailVerified ? 'Verified' : 'Not verified'} />
          <SettingRow label="Server role" value={authContext.role} />
          <SettingRow label="Session status" value={authContext.active ? 'Active server-authorized session' : 'Inactive'} />
        </SettingsSection>
        <SettingsSection title="Data and system" className="md:col-span-2">
          <SettingRow label="Data source" value={source?.label ?? 'Not reported'} />
          <SettingRow
            label="Provenance"
            value={source?.isSynthetic ? 'Synthetic demonstration data' : source?.note ?? 'Not reported'}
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
      <SystemNotice tone="info" title="Settings are informational">
        The existing application does not expose persistent, server-validated settings for preferences, forecast
        parameters, replenishment rules, or warranty thresholds. No editable controls are shown for those values.
      </SystemNotice>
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
