import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bot,
  Boxes,
  Building2,
  Cpu,
  FileSpreadsheet,
  FileText,
  History,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  Users,
  Webhook,
  Wrench,
  X,
} from 'lucide-react';
import { AiAssistantView } from './components/AiAssistantView.tsx';
import { AssetsServiceView } from './components/AssetsServiceView.tsx';
import { CustomersRetentionView } from './components/CustomersRetentionView.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { ForecastingInventoryView } from './components/ForecastingInventoryView.tsx';
import { OverviewView } from './components/OverviewView.tsx';
import { ProductIntelligenceView } from './components/ProductIntelligenceView.tsx';
import { ReportsIntegrationsAdminView } from './components/ReportsIntegrationsAdminView.tsx';
import { SalesQuotationsView } from './components/SalesQuotationsView.tsx';
import { ApiRequestError, auth, logOut, signInWithGoogle } from './lib/firebase.ts';
import {
  createSessionSnapshotGuard,
  filterAuthorizedBranches,
  isRequestedBranchPermitted,
} from './lib/sessionGuard.ts';
import {
  ensureUserProfile,
  fetchServerAuthContext,
  loadWorkspaceDataset,
  type WorkspaceDataset,
} from './services/enterpriseData.ts';
import { type AuthContext, type Branch } from './types/enterprise.ts';

type NavKey =
  | 'overview'
  | 'assistant'
  | 'forecasting'
  | 'inventory'
  | 'products'
  | 'solutions'
  | 'sales'
  | 'customers'
  | 'replenishment'
  | 'retention'
  | 'assets'
  | 'warranty'
  | 'service'
  | 'reports'
  | 'integrations'
  | 'admin';

const NAV_GROUPS: Array<{
  label: string;
  items: Array<{ key: NavKey; title: string; icon: React.ComponentType<{ className?: string }> }>;
}> = [
  {
    label: 'Command & Intelligence',
    items: [
      { key: 'overview', title: 'Executive Overview', icon: LayoutDashboard },
      { key: 'assistant', title: 'AI Business Copilot', icon: Bot },
    ],
  },
  {
    label: 'Supply Chain & Revenue',
    items: [
      { key: 'forecasting', title: 'Demand Forecasting', icon: TrendingUp },
      { key: 'inventory', title: 'Inventory & Reordering', icon: Boxes },
      { key: 'products', title: 'Product Intelligence', icon: Package },
      { key: 'solutions', title: 'Solution Builder', icon: Layers },
      { key: 'sales', title: 'Sales & Quotations', icon: FileText },
    ],
  },
  {
    label: 'Customer Lifecycle',
    items: [
      { key: 'customers', title: 'Customer 360°', icon: Users },
      { key: 'replenishment', title: 'Auto-Replenishment', icon: RefreshCw },
      { key: 'retention', title: 'Retention Analytics', icon: Activity },
    ],
  },
  {
    label: 'Fleet & Field Service',
    items: [
      { key: 'assets', title: 'Hardware Assets', icon: Cpu },
      { key: 'warranty', title: 'Warranty Tracking', icon: ShieldCheck },
      { key: 'service', title: 'Service & Repairs', icon: Wrench },
    ],
  },
  {
    label: 'Enterprise Governance',
    items: [
      { key: 'reports', title: 'Reports Center', icon: FileSpreadsheet },
      { key: 'integrations', title: 'Integrations', icon: Webhook },
      { key: 'admin', title: 'RBAC & Audit Logs', icon: History },
    ],
  },
];

const EMPTY_DATASET: WorkspaceDataset = {
  branches: [],
  products: [],
  inventory: [],
  purchaseOrders: [],
  customers: [],
  quotations: [],
  salesOrders: [],
  replenishmentOpportunities: [],
  assets: [],
  serviceRecords: [],
  knowledgeDocs: [],
  integrations: [],
  auditLogs: [],
  users: [],
};

function AmuWorkspace() {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authContext, setAuthContext] = useState<AuthContext | null>(null);
  const [authorizedBranches, setAuthorizedBranches] = useState<Branch[]>([]);
  const [dataset, setDataset] = useState<WorkspaceDataset>(EMPTY_DATASET);
  const [loadingData, setLoadingData] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authStatusCode, setAuthStatusCode] = useState<number | null>(null);
  const [dataError, setDataError] = useState('');

  const [activeNav, setActiveNav] = useState<NavKey>('overview');
  const [branchFilter, setBranchFilter] = useState<string>('');
  const [aiInitialPrompt, setAiInitialPrompt] = useState<string>('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const sessionGuardRef = useRef(createSessionSnapshotGuard());

  const clearWorkspaceState = useCallback(() => {
    setAuthContext(null);
    setDataset(EMPTY_DATASET);
    setAuthorizedBranches([]);
    setBranchFilter('');
    setAiInitialPrompt('');
    setAuthError('');
    setAuthStatusCode(null);
    setDataError('');
    setLoadingData(false);
  }, []);

  const loadDataForContext = useCallback(
    async (
      ctx: AuthContext,
      requestedBranch: string | undefined,
      sessionSeq: number,
      treatFailureAsSessionError = false,
    ): Promise<boolean> => {
      const workspaceSeq = sessionGuardRef.current.beginWorkspaceRequest();
      setLoadingData(true);
      setDataError('');
      try {
        const cleanBranch = requestedBranch?.trim() || undefined;
        const next = await loadWorkspaceDataset(ctx, cleanBranch);
        if (
          !sessionGuardRef.current.isCurrentWorkspaceRequest(
            sessionSeq,
            workspaceSeq,
            ctx.uid,
            auth.currentUser?.uid ?? null,
          )
        ) {
          return false;
        }
        setDataset(next);
        setAuthorizedBranches((prev) => {
          if (!cleanBranch) {
            return next.branches;
          }
          const byId = new Map(prev.map((b) => [b.id, b]));
          for (const b of next.branches) {
            byId.set(b.id, b);
          }
          return Array.from(byId.values());
        });
        return true;
      } catch (err) {
        if (
          !sessionGuardRef.current.isCurrentWorkspaceRequest(
            sessionSeq,
            workspaceSeq,
            ctx.uid,
            auth.currentUser?.uid ?? null,
          )
        ) {
          return false;
        }
        const message =
          err instanceof Error ? err.message : 'Unable to load workspace dataset.';
        const statusCode = err instanceof ApiRequestError ? err.status : 503;

        if (statusCode === 401 || treatFailureAsSessionError) {
          setAuthContext(null);
          setDataset(EMPTY_DATASET);
          setAuthorizedBranches([]);
          setAuthError(message);
          setAuthStatusCode(statusCode);
        } else {
          setDataError(message);
        }
        return false;
      } finally {
        if (
          sessionGuardRef.current.isCurrentSession(
            sessionSeq,
            ctx.uid,
            auth.currentUser?.uid ?? null,
          )
        ) {
          setLoadingData(false);
        }
      }
    },
    [],
  );

  const verifyAndInitializeSession = useCallback(
    async (user: User, existingSeq?: number) => {
      const seq = existingSeq ?? sessionGuardRef.current.beginAuthTransition(user.uid);
      setAuthError('');
      setAuthStatusCode(null);
      setDataError('');
      try {
        const serverContext = await fetchServerAuthContext();
        if (
          !sessionGuardRef.current.isCurrentSession(seq, user.uid, auth.currentUser?.uid ?? null)
        ) {
          return;
        }

        if (!serverContext.active) {
          setAuthContext(null);
          setDataset(EMPTY_DATASET);
          setAuthorizedBranches([]);
          setAuthStatusCode(403);
          setAuthError('Your account is inactive. Contact your AMU System Administrator.');
          setAuthReady(true);
          return;
        }

        const initialBranch =
          !serverContext.allowAllBranches && serverContext.allowedBranchIds.length === 1
            ? serverContext.allowedBranchIds[0]
            : '';

        const workspaceLoaded = await loadDataForContext(
          serverContext,
          initialBranch || undefined,
          seq,
          true,
        );
        if (
          !workspaceLoaded ||
          !sessionGuardRef.current.isCurrentSession(seq, user.uid, auth.currentUser?.uid ?? null)
        ) {
          setAuthReady(true);
          return;
        }

        // Sync non-authoritative user profile metadata in background (display purposes only)
        void ensureUserProfile(
          user.uid,
          user.email || '',
          user.displayName || '',
          user.emailVerified,
        ).catch(() => {});

        setAuthContext(serverContext);
        setBranchFilter(initialBranch);
        setAuthReady(true);
      } catch (err) {
        if (
          !sessionGuardRef.current.isCurrentSession(seq, user.uid, auth.currentUser?.uid ?? null)
        ) {
          return;
        }
        setAuthContext(null);
        setDataset(EMPTY_DATASET);
        setAuthorizedBranches([]);
        if (err instanceof ApiRequestError) {
          setAuthStatusCode(err.status);
          setAuthError(err.message);
        } else {
          setAuthStatusCode(503);
          setAuthError(
            err instanceof Error
              ? err.message
              : 'Unable to verify your enterprise session with the server.',
          );
        }
        setAuthReady(true);
      }
    },
    [loadDataForContext],
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      const seq = sessionGuardRef.current.beginAuthTransition(user?.uid ?? null);
      // Always clear previous user's sensitive state on sign-out or account switch
      clearWorkspaceState();
      setActiveNav('overview');
      setFirebaseUser(user);

      if (!user) {
        setAuthReady(true);
        return;
      }

      setAuthReady(false);
      await verifyAndInitializeSession(user, seq);
    });
    return () => unsub();
  }, [clearWorkspaceState, verifyAndInitializeSession]);

  async function handleSignIn() {
    setAuthError('');
    setAuthStatusCode(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
    }
  }

  async function handleSignOut() {
    sessionGuardRef.current.beginAuthTransition(null);
    clearWorkspaceState();
    setActiveNav('overview');
    await logOut();
  }

  async function handleRefresh() {
    if (!firebaseUser) return;
    const seq = sessionGuardRef.current.currentSessionSeq();
    if (!authContext) {
      await verifyAndInitializeSession(firebaseUser);
      return;
    }
    await loadDataForContext(authContext, branchFilter || undefined, seq);
  }

  async function handleBranchFilterChange(nextBranchId: string) {
    if (!authContext) return;
    if (!isRequestedBranchPermitted(nextBranchId, authContext)) {
      setDataError(`Branch '${nextBranchId}' is outside your authorized branch scope.`);
      return;
    }
    setBranchFilter(nextBranchId);
    await loadDataForContext(
      authContext,
      nextBranchId || undefined,
      sessionGuardRef.current.currentSessionSeq(),
    );
  }

  function handleOpenAiWithPrompt(prompt: string) {
    setAiInitialPrompt(prompt);
    setActiveNav('assistant');
    setMobileMenuOpen(false);
  }

  function handleSelectNav(key: NavKey) {
    setActiveNav(key);
    setMobileMenuOpen(false);
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-sm font-medium text-slate-600">
          Verifying AMU enterprise session...
        </div>
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-4xl w-full grid grid-cols-1 lg:grid-cols-5 bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
          <div className="lg:col-span-3 bg-slate-50/70 border-b lg:border-b-0 lg:border-r border-slate-200 text-slate-900 p-8 flex flex-col justify-between space-y-8">
            <div className="space-y-4">
              <div className="flex items-center gap-2.5 text-xs font-semibold tracking-wider text-blue-700 uppercase">
                <BarChart3 className="w-5 h-5" />
                <span>AMU Sales Intelligence Platform</span>
              </div>
              <h1 className="text-2xl font-semibold tracking-tight leading-snug text-slate-900">
                Commercial &amp; Product Intelligence for Office Equipment, IT Infrastructure &amp; Consumables
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                Unifying demand forecasting, EOQ inventory analysis, policy-governed quoting, deterministic solution compatibility, and RAG-grounded technical guidance across AMU branches.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-4 border-t border-slate-200 text-xs">
              <div className="p-3 rounded-lg bg-white border border-slate-200">
                <div className="font-semibold text-slate-900">Forecasting &amp; EOQ</div>
                <div className="mt-0.5 text-slate-500">SES, SMA, Holt-Winters &amp; ROP</div>
              </div>
              <div className="p-3 rounded-lg bg-white border border-slate-200">
                <div className="font-semibold text-slate-900">Product &amp; Solution Builder</div>
                <div className="mt-0.5 text-slate-500">Rule-checked configurations</div>
              </div>
              <div className="p-3 rounded-lg bg-white border border-slate-200">
                <div className="font-semibold text-slate-900">Sales &amp; Quoting Copilot</div>
                <div className="mt-0.5 text-slate-500">Margin caps &amp; draft quotes</div>
              </div>
              <div className="p-3 rounded-lg bg-white border border-slate-200">
                <div className="font-semibold text-slate-900">Knowledge RAG</div>
                <div className="mt-0.5 text-slate-500">Source-cited technical answers</div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-2 p-8 flex flex-col justify-center space-y-6 bg-white">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Sign in to Workspace</h2>
              <p className="text-xs text-slate-500 mt-1">
                Authenticate with your verified enterprise Google account to access server-verified role telemetry.
              </p>
            </div>

            {authError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                {authError}
              </div>
            )}

            <button
              type="button"
              onClick={handleSignIn}
              className="w-full px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors"
            >
              Sign in with Google
            </button>

            <div className="pt-4 border-t border-slate-100 text-xs text-slate-500 space-y-1">
              <div className="font-medium text-slate-700">Governance &amp; Access Control</div>
              <p>
                Access rights, branch scopes, and sensitive pricing fields are verified server-side. New accounts default to Read-Only Auditor.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!authContext) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-sm">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-slate-900">
                {authStatusCode === 403
                  ? 'Access Restricted'
                  : authStatusCode === 502 || authStatusCode === 503
                    ? 'Backend API Connection Error'
                    : 'Session Verification Required'}
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                {authError ||
                  'Unable to verify your enterprise role and permissions with the server.'}
              </p>
            </div>
          </div>
          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => void verifyAndInitializeSession(firebaseUser)}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
            >
              Retry Verification
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const activeRole = authContext.role;
  const activePermissions = authContext.permissions;
  const activeNavTitle =
    NAV_GROUPS.flatMap((g) => g.items).find((i) => i.key === activeNav)?.title ?? 'Executive Overview';

  const branchOptions = filterAuthorizedBranches(authorizedBranches, authContext);
  const singleBranchLocked = !authContext.allowAllBranches && authContext.allowedBranchIds.length <= 1;

  const renderNavSections = () => (
    <nav aria-label="Workspace navigation" className="flex-1 overflow-y-auto py-4 px-3 space-y-5">
      {NAV_GROUPS.map((group) => (
        <div key={group.label}>
          <div className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {group.label}
          </div>
          <div className="space-y-0.5">
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = activeNav === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => handleSelectNav(item.key)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs rounded-md transition-colors border ${
                    active
                      ? 'bg-blue-50 text-blue-700 border-blue-200 font-semibold'
                      : 'text-slate-600 border-transparent font-medium hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-400'}`} />
                  <span className="truncate">{item.title}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );

  return (
    <div key={authContext.uid} className="min-h-screen bg-slate-50 flex">
      {/* Desktop Light Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 bg-white border-r border-slate-200 text-slate-700 shrink-0">
        <div className="h-14 px-5 flex items-center gap-2.5 border-b border-slate-200">
          <div className="w-7 h-7 rounded-md bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0">
            <BarChart3 className="w-4 h-4 text-blue-700" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold tracking-tight text-slate-900 truncate">
              AMU Intelligence
            </div>
            <div className="text-[10px] text-slate-500 truncate">Sales &amp; Operations</div>
          </div>
        </div>

        {renderNavSections()}

        <div className="p-4 border-t border-slate-200 bg-slate-50/70 text-xs space-y-1">
          <div className="font-semibold text-slate-900 truncate">
            {authContext.displayName || firebaseUser.email}
          </div>
          <div className="text-slate-600 truncate">{activeRole}</div>
          {!authContext.allowAllBranches && (
            <div className="text-[11px] text-slate-500 truncate">
              Scope: {authContext.allowedBranchIds.join(', ')}
            </div>
          )}
        </div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/35" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-64 max-w-[80vw] bg-white border-r border-slate-200 text-slate-700 flex flex-col h-full z-10 shadow-lg">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-5 h-5 text-blue-700" />
                <span className="text-sm font-semibold text-slate-900">AMU Intelligence</span>
              </div>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-900 rounded"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {renderNavSections()}
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-md hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm font-medium text-slate-900 truncate">
              {activeNavTitle}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden sm:flex items-center gap-1.5 text-xs text-slate-600">
              <Building2 className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={branchFilter}
                disabled={singleBranchLocked}
                onChange={(e) => void handleBranchFilterChange(e.target.value)}
                aria-label="Filter by Branch"
                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-800 disabled:opacity-75"
              >
                {authContext.allowAllBranches && <option value="">All Branches</option>}
                {!authContext.allowAllBranches && authContext.allowedBranchIds.length > 1 && (
                  <option value="">All Authorized Branches</option>
                )}
                {branchOptions.length > 0 ? (
                  branchOptions.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.city} ({b.warehouseCode})
                    </option>
                  ))
                ) : (
                  <option value={authContext.branchId}>{authContext.branchId}</option>
                )}
              </select>
            </div>

            <button
              type="button"
              onClick={handleRefresh}
              disabled={loadingData}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>

            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto space-y-6">
          {dataset.provenance?.isSynthetic && (
            <div
              role="status"
              className="px-4 py-2.5 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
            >
              <div className="flex items-start sm:items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5 sm:mt-0" />
                <span>
                  <strong className="font-semibold">Synthetic Demonstration Data:</strong>{' '}
                  {dataset.provenance.note}
                </span>
              </div>
              <span className="text-[11px] font-mono text-amber-800 whitespace-nowrap shrink-0">
                System of Record: Odoo 18
              </span>
            </div>
          )}

          {dataset.provenance && !dataset.provenance.isSynthetic && (
            <div
              role="status"
              className="px-4 py-2.5 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900 flex flex-col gap-1.5"
            >
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div className="flex items-start sm:items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5 sm:mt-0" />
                  <span>
                    <strong className="font-semibold">{dataset.provenance.label}:</strong>{' '}
                    {dataset.provenance.note}
                  </span>
                </div>
                <span className="text-[11px] font-mono text-emerald-800 whitespace-nowrap shrink-0">
                  {dataset.provenance.retrievedAt
                    ? `Retrieved: ${new Date(dataset.provenance.retrievedAt).toLocaleString()}`
                    : 'Mode: odoo-readonly'}
                </span>
              </div>
              {dataset.provenance.mappingWarnings && dataset.provenance.mappingWarnings.length > 0 && (
                <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded px-2.5 py-1">
                  Mapping warnings ({dataset.provenance.mappingWarnings.length}):{' '}
                  {dataset.provenance.mappingWarnings.join(' · ')}
                </div>
              )}
            </div>
          )}

          {loadingData && !dataset.provenance && (
            <div className="px-4 py-3 bg-white border border-slate-200 rounded-md text-xs text-slate-600">
              Loading server-filtered AMU workspace dataset...
            </div>
          )}

          {(authError || dataError) && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700 flex items-center justify-between gap-4">
              <span>{authError || dataError}</span>
              <button
                type="button"
                onClick={handleRefresh}
                className="px-2.5 py-1 bg-white border border-red-200 rounded text-red-800 font-medium shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {activeNav === 'overview' && (
            <OverviewView
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              branchFilter={branchFilter}
              onNavigate={(k) => handleSelectNav(k as NavKey)}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {activeNav === 'assistant' && (
            <AiAssistantView
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              branchFilter={branchFilter}
              initialPrompt={aiInitialPrompt}
              onClearInitialPrompt={() => setAiInitialPrompt('')}
              onRefreshData={handleRefresh}
            />
          )}

          {(activeNav === 'forecasting' || activeNav === 'inventory') && (
            <ForecastingInventoryView
              mode={activeNav}
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              branchFilter={branchFilter}
              onRefreshData={handleRefresh}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {(activeNav === 'products' || activeNav === 'solutions') && (
            <ProductIntelligenceView
              mode={activeNav === 'solutions' ? 'solutions' : 'catalog'}
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              branchFilter={branchFilter}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {activeNav === 'sales' && (
            <SalesQuotationsView
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              branchFilter={branchFilter}
              onRefreshData={handleRefresh}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {(activeNav === 'customers' ||
            activeNav === 'replenishment' ||
            activeNav === 'retention') && (
            <CustomersRetentionView
              mode={activeNav}
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              onRefreshData={handleRefresh}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {(activeNav === 'assets' ||
            activeNav === 'warranty' ||
            activeNav === 'service') && (
            <AssetsServiceView
              mode={activeNav}
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              branchFilter={branchFilter}
              onRefreshData={handleRefresh}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {(activeNav === 'reports' ||
            activeNav === 'integrations' ||
            activeNav === 'admin') && (
            <ReportsIntegrationsAdminView
              mode={activeNav}
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              branchFilter={branchFilter}
              onRefreshData={handleRefresh}
            />
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AmuWorkspace />
    </ErrorBoundary>
  );
}
