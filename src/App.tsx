import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  BarChart3,
  Bot,
  Boxes,
  Building2,
  Cpu,
  FileSpreadsheet,
  FileText,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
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
import { ReportsIntegrationsAdminView } from './components/ReportsIntegrationsAdminView.tsx';
import { SalesQuotationsView } from './components/SalesQuotationsView.tsx';
import { auth, logOut, signInWithGoogle } from './lib/firebase.ts';
import {
  ensureUserProfile,
  loadWorkspaceDataset,
  seedSampleEnterpriseData,
  type WorkspaceDataset,
} from './services/enterpriseData.ts';
import { EnterpriseRole, type UserProfile } from './types/enterprise.ts';

type NavKey =
  | 'overview'
  | 'assistant'
  | 'forecasting'
  | 'inventory'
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

function MeridianWorkspace() {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [dataset, setDataset] = useState<WorkspaceDataset>(EMPTY_DATASET);
  const [loadingData, setLoadingData] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [authError, setAuthError] = useState('');
  const [dataError, setDataError] = useState('');

  const [activeNav, setActiveNav] = useState<NavKey>('overview');
  const [branchFilter, setBranchFilter] = useState<string>('');
  const [aiInitialPrompt, setAiInitialPrompt] = useState<string>('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const loadDataForProfile = useCallback(async (userProfile: UserProfile) => {
    setLoadingData(true);
    setDataError('');
    try {
      const next = await loadWorkspaceDataset(userProfile.role);
      setDataset(next);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Unable to load workspace dataset.');
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthError('');
      setDataError('');
      if (!user) {
        setProfile(null);
        setDataset(EMPTY_DATASET);
        setAuthReady(true);
        return;
      }

      try {
        const userProfile = await ensureUserProfile(
          user.uid,
          user.email || '',
          user.displayName || '',
        );
        setProfile(userProfile);
        setAuthReady(true);
        await loadDataForProfile(userProfile);
      } catch (err) {
        setAuthError(
          err instanceof Error
            ? err.message
            : 'Unable to verify your enterprise user profile.',
        );
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, [loadDataForProfile]);

  async function handleSignIn() {
    setAuthError('');
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
    }
  }

  async function handleSignOut() {
    setAuthError('');
    await logOut();
  }

  async function handleRefresh() {
    if (!profile) return;
    await loadDataForProfile(profile);
  }

  async function handleSeedSampleData() {
    if (!profile) return;
    setSeeding(true);
    setDataError('');
    try {
      await seedSampleEnterpriseData(profile.role);
      await loadDataForProfile(profile);
    } catch (err) {
      setDataError(
        err instanceof Error ? err.message : 'Unable to initialize sample enterprise dataset.',
      );
    } finally {
      setSeeding(false);
    }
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
          Verifying enterprise session...
        </div>
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-4xl w-full grid grid-cols-1 lg:grid-cols-5 bg-white border border-slate-200 rounded-xl overflow-hidden shadow-lg">
          <div className="lg:col-span-3 bg-slate-900 text-white p-8 flex flex-col justify-between space-y-8">
            <div className="space-y-4">
              <div className="flex items-center gap-2.5 text-sm font-semibold tracking-wide text-blue-400">
                <BarChart3 className="w-5 h-5" />
                <span>MERIDIAN ENTERPRISE OPS</span>
              </div>
              <h1 className="text-2xl font-semibold tracking-tight leading-snug">
                Unified Commercial Intelligence for Office Equipment, IT Hardware &amp; Consumables Distribution
              </h1>
              <p className="text-sm text-slate-300 leading-relaxed">
                Coordinating demand forecasting, EOQ procurement, margin-governed quoting, proactive consumables replenishment, and serial-level warranty intelligence across branches.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-4 pt-4 border-t border-slate-800 text-xs text-slate-300">
              <div>
                <div className="font-semibold text-white">Forecasting &amp; EOQ</div>
                <div className="mt-0.5 text-slate-400">SES, SMA, Holt-Winters &amp; ROP engine</div>
              </div>
              <div>
                <div className="font-semibold text-white">Sales &amp; Quoting Copilot</div>
                <div className="mt-0.5 text-slate-400">Policy-gated discounts &amp; PDF quotes</div>
              </div>
              <div>
                <div className="font-semibold text-white">Auto-Replenishment</div>
                <div className="mt-0.5 text-slate-400">Consent-checked retention outreach</div>
              </div>
              <div>
                <div className="font-semibold text-white">Asset &amp; Warranty Control</div>
                <div className="mt-0.5 text-slate-400">Serial QR labels &amp; refresh scoring</div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-2 p-8 flex flex-col justify-center space-y-6">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Sign in to Workspace</h2>
              <p className="text-xs text-slate-500 mt-1">
                Authenticate with your verified enterprise Google account to access role-governed operational telemetry.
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
                New accounts default to Read-Only Auditor until promoted by the System Administrator. All approvals and exports are logged to the immutable audit trail.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const activeRole = profile?.role ?? EnterpriseRole.AUDITOR;
  const activeNavTitle =
    NAV_GROUPS.flatMap((g) => g.items).find((i) => i.key === activeNav)?.title ?? 'Executive Overview';

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 bg-slate-900 text-slate-200 shrink-0">
        <div className="h-14 px-5 flex items-center gap-2.5 border-b border-slate-800">
          <BarChart3 className="w-5 h-5 text-blue-400 shrink-0" />
          <span className="text-sm font-semibold tracking-tight text-white truncate">
            Meridian Ops
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto py-4 px-3 space-y-5">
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
                      onClick={() => handleSelectNav(item.key)}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors ${
                        active
                          ? 'bg-blue-700 text-white'
                          : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="p-4 border-t border-slate-800 text-xs space-y-1">
          <div className="font-medium text-white truncate">{profile?.displayName || firebaseUser.email}</div>
          <div className="text-slate-400 truncate">{activeRole}</div>
        </div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/60" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-64 max-w-[80vw] bg-slate-900 text-slate-200 flex flex-col h-full z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-800">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-5 h-5 text-blue-400" />
                <span className="text-sm font-semibold text-white">Meridian Ops</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto py-4 px-3 space-y-5">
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
                          onClick={() => handleSelectNav(item.key)}
                          className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md ${
                            active
                              ? 'bg-blue-700 text-white'
                              : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          <span>{item.title}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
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
                onChange={(e) => setBranchFilter(e.target.value)}
                aria-label="Filter by Branch"
                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-800"
              >
                <option value="">All Branches</option>
                {dataset.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.city} ({b.warehouseCode})
                  </option>
                ))}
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

          {!loadingData && dataset.products.length === 0 && (
            <div className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900">
                  Initialize Enterprise Workspace Data
                </h2>
                <p className="text-xs text-slate-600 max-w-2xl">
                  Your Firestore workspace does not contain catalog or operational records yet. Load the sample enterprise dataset (branches, printer &amp; consumables catalog, inventory positions, corporate accounts, quotations, and hardware assets) or import historical orders from Demand Forecasting.
                </p>
              </div>
              {activeRole === EnterpriseRole.SYSTEM_ADMIN ? (
                <button
                  type="button"
                  disabled={seeding}
                  onClick={handleSeedSampleData}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {seeding ? 'Loading Sample Data...' : 'Load Sample Enterprise Dataset'}
                </button>
              ) : (
                <div className="text-xs text-amber-700 font-medium shrink-0">
                  Ask your System Administrator to initialize branch &amp; catalog records.
                </div>
              )}
            </div>
          )}

          {activeNav === 'overview' && (
            <OverviewView
              data={dataset}
              role={activeRole}
              branchFilter={branchFilter}
              onNavigate={(k) => handleSelectNav(k as NavKey)}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {activeNav === 'assistant' && (
            <AiAssistantView
              data={dataset}
              role={activeRole}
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
              branchFilter={branchFilter}
              onRefreshData={handleRefresh}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {activeNav === 'sales' && (
            <SalesQuotationsView
              data={dataset}
              role={activeRole}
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
      <MeridianWorkspace />
    </ErrorBoundary>
  );
}
