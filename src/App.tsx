import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Building2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LogOut,
  Menu,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react';
import {
  AdministrationLandingView,
  AgentLandingView,
  CommandCenterView,
} from './components/AgentExperienceView.tsx';
import { AiAssistantView } from './components/AiAssistantView.tsx';
import { AssetsServiceView } from './components/AssetsServiceView.tsx';
import { CustomersRetentionView } from './components/CustomersRetentionView.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { ForecastingInventoryView } from './components/ForecastingInventoryView.tsx';
import { OverviewView } from './components/OverviewView.tsx';
import { PlatformAdministrationView } from './components/PlatformAdministrationView.tsx';
import { ProductIntelligenceView } from './components/ProductIntelligenceView.tsx';
import { ReportsIntegrationsAdminView } from './components/ReportsIntegrationsAdminView.tsx';
import { SalesQuotationsView } from './components/SalesQuotationsView.tsx';
import { SalesPerformanceView } from './components/SalesPerformanceView.tsx';
import {
  ApiRequestError,
  auth,
  logOut,
  registerWithEmail,
  signInWithEmail,
  signInWithGoogle,
} from './lib/firebase.ts';
import {
  canNavigateTo,
  getNavigationTitle,
  getPrimaryNavigationKey,
  getVisibleAdminNavigation,
  getVisibleNavigation,
  type NavigationKey,
} from './navigation.ts';
import {
  createSessionSnapshotGuard,
  filterAuthorizedBranches,
  isRequestedBranchPermitted,
} from './lib/sessionGuard.ts';
import type { ForecastHorizon } from './engines/forecasting.ts';
import {
  ensureUserProfile,
  fetchServerAuthContext,
  loadUserPreferences,
  loadWorkspaceDataset,
  type WorkspaceDataset,
} from './services/enterpriseData.ts';
import {
  type AuthContext,
  type Branch,
  type SolutionQuotationHandoff,
  type UserWorkspacePreferences,
} from './types/enterprise.ts';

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

  const [activeNav, setActiveNav] = useState<NavigationKey>('home');
  const [assistantReturnNav, setAssistantReturnNav] = useState<NavigationKey>('home');
  const [branchFilter, setBranchFilter] = useState<string>('');
  const [preferredHorizon, setPreferredHorizon] = useState<ForecastHorizon>(30);
  const [pendingQuotationHandoff, setPendingQuotationHandoff] = useState<SolutionQuotationHandoff | null>(null);
  const [focusedCustomerId, setFocusedCustomerId] = useState<string>('');
  const [focusedAssetSearch, setFocusedAssetSearch] = useState<string>('');
  const [aiInitialPrompt, setAiInitialPrompt] = useState<string>('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'register'>('signin');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [submittingEmailAuth, setSubmittingEmailAuth] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);

  const sessionGuardRef = useRef(createSessionSnapshotGuard());

  const clearWorkspaceState = useCallback(() => {
    setAuthContext(null);
    setDataset(EMPTY_DATASET);
    setAuthorizedBranches([]);
    setBranchFilter('');
    setPreferredHorizon(30);
    setPendingQuotationHandoff(null);
    setFocusedCustomerId('');
    setFocusedAssetSearch('');
    setActiveNav('home');
    setAssistantReturnNav('home');
    setAiInitialPrompt('');
    setAuthError('');
    setAuthStatusCode(null);
    setDataError('');
    setPasswordInput('');
    setLoadingData(false);
    setProfileMenuOpen(false);
    setMobileMenuOpen(false);
  }, []);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!profileMenuRef.current?.contains(event.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick);
  }, [profileMenuOpen]);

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

        // Load optional private preferences safely (never expands permissions or branch scope)
        let effectiveInitialBranch =
          !serverContext.allowAllBranches && serverContext.allowedBranchIds.length === 1
            ? serverContext.allowedBranchIds[0]
            : '';
        try {
          const prefs = await loadUserPreferences(serverContext.uid);
          if (prefs && sessionGuardRef.current.isCurrentSession(seq, user.uid, auth.currentUser?.uid ?? null)) {
            if (prefs.defaultHorizonDays && [7, 30, 60, 90, 180].includes(prefs.defaultHorizonDays)) {
              setPreferredHorizon(prefs.defaultHorizonDays);
            }
            if (
              !effectiveInitialBranch &&
              prefs.preferredBranchId &&
              isRequestedBranchPermitted(prefs.preferredBranchId, serverContext)
            ) {
              effectiveInitialBranch = prefs.preferredBranchId;
            }
          }
        } catch {
          // Preferences are optional; continue with authorized defaults.
        }

        const workspaceLoaded = await loadDataForContext(
          serverContext,
          effectiveInitialBranch || undefined,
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
        setBranchFilter(effectiveInitialBranch);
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
      setActiveNav('home');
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
      const code = (err as { code?: string } | null)?.code;
      if (code === 'auth/popup-blocked') {
        setAuthError('Sign-in popup was blocked by the browser. Allow popups for this site and retry.');
      } else if (code === 'auth/unauthorized-domain') {
        setAuthError(
          'This hostname is not listed in Firebase Auth Authorized Domains (use localhost or authorize this host in Firebase Console).',
        );
      } else if (code === 'auth/popup-closed-by-user') {
        setAuthError('Google sign-in window was closed before completing authentication.');
      } else {
        setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
      }
    }
  }

  async function handleEmailAuthSubmit(event: React.FormEvent) {
    event.preventDefault();
    setAuthError('');
    setAuthStatusCode(null);
    const trimmedEmail = emailInput.trim();
    if (!trimmedEmail || !passwordInput) {
      setAuthError('Enter both your AMU email address and password.');
      return;
    }
    setSubmittingEmailAuth(true);
    try {
      if (authMode === 'register') {
        await registerWithEmail(trimmedEmail, passwordInput, nameInput.trim() || undefined);
      } else {
        await signInWithEmail(trimmedEmail, passwordInput);
      }
      setPasswordInput('');
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
        setAuthError('Invalid AMU email or password.');
      } else if (code === 'auth/email-already-in-use') {
        setAuthError('An account with this email already exists. Switch to Sign In.');
      } else if (code === 'auth/weak-password') {
        setAuthError('Password must be at least 6 characters.');
      } else if (code === 'auth/operation-not-allowed') {
        setAuthError('Email/password sign-in is not enabled in the Firebase project configuration. Use Google sign-in or contact your AMU administrator.');
      } else {
        setAuthError(err instanceof Error ? err.message : 'AMU sign-in failed.');
      }
    } finally {
      setSubmittingEmailAuth(false);
    }
  }

  async function handleSignOut() {
    sessionGuardRef.current.beginAuthTransition(null);
    clearWorkspaceState();
    setActiveNav('home');
    setProfileMenuOpen(false);
    try {
      await logOut();
    } catch {
      // Local workspace state is already cleared cleanly even if Firebase sign-out fails offline
    }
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
    if (activeNav !== 'assistant') {
      setAssistantReturnNav(getPrimaryNavigationKey(activeNav));
    }
    setAiInitialPrompt(prompt);
    setActiveNav('assistant');
    setMobileMenuOpen(false);
    setProfileMenuOpen(false);
  }

  function handleSelectNav(key: NavigationKey) {
    if (
      !authContext ||
      !canNavigateTo(key, authContext.permissions, authContext.role, authContext.allowedAgents)
    ) {
      return;
    }
    setActiveNav(key);
    setMobileMenuOpen(false);
    setProfileMenuOpen(false);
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
                Evidence-led decisions for sales, customers, products, and inventory
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                Review observed demand and stock evidence, prepare advisory sales proposals, validate product compatibility, and follow up on documented customer and installed-base signals.
              </p>
              <p className="text-xs font-medium text-amber-800">
                Demonstration environment · Workspace data displays its source and synthetic-data status.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-4 border-t border-slate-200 text-xs">
              <div className="p-3 rounded-lg bg-white border border-slate-200">
                <div className="font-semibold text-slate-900">Demand &amp; Inventory</div>
                <div className="mt-0.5 text-slate-500">Observed trends, stock evidence, data gaps</div>
              </div>
              <div className="p-3 rounded-lg bg-white border border-slate-200">
                <div className="font-semibold text-slate-900">Products &amp; Solutions</div>
                <div className="mt-0.5 text-slate-500">Catalog evidence, deterministic compatibility</div>
              </div>
              <div className="p-3 rounded-lg bg-white border border-slate-200">
                <div className="font-semibold text-slate-900">Sales &amp; Customer Copilot</div>
                <div className="mt-0.5 text-slate-500">Evidence-grounded guidance, advisory drafts</div>
              </div>
              <div className="p-3 rounded-lg bg-white border border-slate-200">
                <div className="font-semibold text-slate-900">Installed-Base Intelligence</div>
                <div className="mt-0.5 text-slate-500">Recorded warranty, lifecycle, service evidence</div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-2 p-8 flex flex-col justify-center space-y-5 bg-white">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Sign in to AMU Platform</h2>
              <p className="text-xs text-slate-500 mt-1">
                Sign in with your AMU account. Users, groups, and agent permissions are managed independently inside AMU.
              </p>
            </div>

            <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signin');
                  setAuthError('');
                }}
                className={`flex-1 rounded px-3 py-1.5 font-medium transition-colors ${
                  authMode === 'signin'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('register');
                  setAuthError('');
                }}
                className={`flex-1 rounded px-3 py-1.5 font-medium transition-colors ${
                  authMode === 'register'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Create Account
              </button>
            </div>

            {authError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                {authError}
              </div>
            )}

            <form onSubmit={handleEmailAuthSubmit} className="space-y-3">
              {authMode === 'register' && (
                <div>
                  <label htmlFor="amu-auth-name" className="block text-[11px] font-medium text-slate-700 mb-1">
                    Full Name
                  </label>
                  <input
                    id="amu-auth-name"
                    type="text"
                    autoComplete="name"
                    value={nameInput}
                    onChange={(event) => setNameInput(event.target.value)}
                    placeholder="Abebe Bikila"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                </div>
              )}
              <div>
                <label htmlFor="amu-auth-email" className="block text-[11px] font-medium text-slate-700 mb-1">
                  AMU Email
                </label>
                <input
                  id="amu-auth-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={emailInput}
                  onChange={(event) => setEmailInput(event.target.value)}
                  placeholder="name@company.com"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
              </div>
              <div>
                <label htmlFor="amu-auth-password" className="block text-[11px] font-medium text-slate-700 mb-1">
                  Password
                </label>
                <input
                  id="amu-auth-password"
                  type="password"
                  autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                  required
                  value={passwordInput}
                  onChange={(event) => setPasswordInput(event.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
              </div>
              <button
                type="submit"
                disabled={submittingEmailAuth}
                className="w-full px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md transition-colors"
              >
                {submittingEmailAuth
                  ? 'Authenticating...'
                  : authMode === 'register'
                    ? 'Create AMU Account'
                    : 'Sign In with Email'}
              </button>
            </form>

            <div className="relative flex items-center py-0.5">
              <div className="flex-grow border-t border-slate-200" />
              <span className="mx-3 text-[11px] uppercase tracking-wide text-slate-400">or</span>
              <div className="flex-grow border-t border-slate-200" />
            </div>

            <button
              type="button"
              onClick={handleSignIn}
              className="w-full px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors"
            >
              Sign in with Google
            </button>

            <div className="pt-3 border-t border-slate-100 text-xs text-slate-500 space-y-1">
              <div className="font-medium text-slate-700">Independent AMU Access Governance</div>
              <p>
                AMU employee credentials are not tied to Odoo ERP accounts. Group entitlements, branch scopes, and financial visibility are verified server-side.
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
  const allowedAgents = authContext.allowedAgents;
  const activeGroupLabel =
    authContext.groupNames && authContext.groupNames.length > 0
      ? authContext.groupNames.join(', ')
      : activeRole;
  const safeNav: NavigationKey = canNavigateTo(activeNav, activePermissions, activeRole, allowedAgents)
    ? activeNav
    : 'home';
  const visibleNavigation = getVisibleNavigation(activePermissions, activeRole, allowedAgents);
  const visibleAdminNavigation = getVisibleAdminNavigation(activePermissions, activeRole);
  const activePrimaryNav = getPrimaryNavigationKey(safeNav);
  const activeNavTitle = getNavigationTitle(safeNav);
  const assistantReturnTitle = getNavigationTitle(assistantReturnNav);
  const activeAgent = (['sales', 'product', 'customer', 'inventory', 'assets', 'executive'] as const)
    .find((key) => key === safeNav);
  const compactSidebar = sidebarCollapsed && !mobileMenuOpen;

  const branchOptions = filterAuthorizedBranches(authorizedBranches, authContext);
  const singleBranchLocked = !authContext.allowAllBranches && authContext.allowedBranchIds.length <= 1;

  const renderNavSections = () => (
    <nav aria-label="Workspace navigation" className="flex-1 overflow-y-auto px-3 py-4">
      {!compactSidebar && (
        <p className="mb-2 px-2 text-[10px] font-semibold uppercase tracking-widest text-slate-400">Business agents</p>
      )}
      <div className="space-y-1">
        {visibleNavigation.map((item) => {
          const Icon = item.icon;
          const active = activePrimaryNav === item.key;
          const isAdministration = item.key === 'administration';
          const showAdminItems = isAdministration && active;
          return (
            <div key={item.key}>
              <button
                type="button"
                aria-current={active ? 'page' : undefined}
                aria-expanded={isAdministration ? showAdminItems : undefined}
                title={item.title}
                onClick={() => handleSelectNav(item.key)}
                className={`flex w-full items-center gap-2.5 rounded-md px-3 py-2.5 text-left text-xs transition-colors ${
                  compactSidebar ? 'justify-center px-2' : ''
                } ${
                  active
                    ? 'bg-blue-50 font-semibold text-blue-800 ring-1 ring-inset ring-blue-100'
                    : 'font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-400'}`} />
                {!compactSidebar && <span className="min-w-0 flex-1 truncate">{item.title}</span>}
                {!compactSidebar && isAdministration && (
                  showAdminItems
                    ? <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                    : <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                )}
              </button>
              {showAdminItems && (
                <div role="group" aria-label="Administration pages" className="ml-4 mt-1 space-y-0.5 border-l border-slate-200 pl-2">
                  {visibleAdminNavigation.map((adminItem) => {
                    const AdminIcon = adminItem.icon;
                    const adminActive = safeNav === adminItem.key;
                    return (
                      <button
                        key={adminItem.key}
                        type="button"
                        aria-current={adminActive ? 'page' : undefined}
                        title={adminItem.title}
                        onClick={() => handleSelectNav(adminItem.key)}
                        className={`flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs ${
                          compactSidebar ? 'justify-center px-1' : ''
                        } ${
                          adminActive
                            ? 'bg-blue-50 font-semibold text-blue-800'
                            : 'font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <AdminIcon className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        {!compactSidebar && <span className="truncate">{adminItem.title}</span>}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-5 border-t border-slate-100 pt-4">
        {!compactSidebar && (
          <p className="mb-2 px-2 text-[10px] font-semibold uppercase tracking-widest text-slate-400">
            Resources
          </p>
        )}
        <button
          type="button"
          aria-current={safeNav === 'knowledge' ? 'page' : undefined}
          title="Knowledge Library"
          onClick={() => handleSelectNav('knowledge')}
          className={`flex w-full items-center gap-2.5 rounded-md px-3 py-2.5 text-left text-xs transition-colors ${
            compactSidebar ? 'justify-center px-2' : ''
          } ${
            safeNav === 'knowledge'
              ? 'bg-blue-50 font-semibold text-blue-800 ring-1 ring-inset ring-blue-100'
              : 'font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <BookOpen className={`h-4 w-4 shrink-0 ${safeNav === 'knowledge' ? 'text-blue-700' : 'text-slate-400'}`} />
          {!compactSidebar && <span className="min-w-0 flex-1 truncate">Knowledge Library</span>}
        </button>
      </div>
    </nav>
  );

  return (
    <div key={authContext.uid} className="flex h-dvh overflow-hidden bg-[#eef3fb]">
      {/* Desktop Light Sidebar */}
      <aside
        className={`hidden shrink-0 flex-col border-r border-slate-200 bg-white text-slate-700 transition-[width] duration-150 lg:flex ${
          sidebarCollapsed ? 'w-16' : 'w-60'
        }`}
      >
        <div className={`flex h-14 items-center border-b border-slate-200 ${sidebarCollapsed ? 'justify-between px-1.5' : 'gap-2.5 px-4'}`}>
          <div className="w-7 h-7 rounded-md bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0">
            <BarChart3 className="w-4 h-4 text-blue-700" />
          </div>
          {!sidebarCollapsed && (
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold tracking-tight text-slate-900">
                AMU Intelligence
              </div>
              <div className="truncate text-[10px] text-slate-500">Sales &amp; Operations</div>
            </div>
          )}
          <button
            type="button"
            aria-label={sidebarCollapsed ? 'Expand desktop navigation' : 'Collapse desktop navigation'}
            title={sidebarCollapsed ? 'Expand navigation' : 'Collapse navigation'}
            onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
            className="hidden rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 lg:inline-flex"
          >
            {sidebarCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        </div>

        {renderNavSections()}

        <div className={`border-t border-slate-200 bg-slate-50/70 text-xs ${sidebarCollapsed ? 'p-2 text-center' : 'space-y-1 p-4'}`}>
          {sidebarCollapsed ? (
            <UserRound
              className="mx-auto h-4 w-4 text-slate-500"
              aria-label={`${authContext.displayName || firebaseUser.email}, ${activeRole}`}
            />
          ) : (
            <>
              <div className="truncate font-semibold text-slate-900">
                {authContext.displayName || firebaseUser.email}
              </div>
              <div className="truncate text-slate-600">{activeGroupLabel}</div>
              {!authContext.allowAllBranches && (
                <div className="truncate text-[11px] text-slate-500">
                  Scope: {authContext.allowedBranchIds.join(', ')}
                </div>
              )}
            </>
          )}
        </div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/35" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-r border-slate-200 bg-white text-slate-700 shadow-lg">
            <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4">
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
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <header className="relative z-20 flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-3 py-2 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-md hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div aria-label="Breadcrumb" className="min-w-0">
              <div className="truncate text-[10px] font-medium uppercase tracking-wide text-slate-500">
                AMU Workspace
                {activePrimaryNav !== 'home' && <span> / {getNavigationTitle(activePrimaryNav)}</span>}
              </div>
              <div className="truncate text-sm font-semibold text-slate-900">
                {safeNav === 'assistant' ? 'Ask AMU' : activeNavTitle}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {safeNav === 'assistant' ? (
              <button
                type="button"
                onClick={() => handleSelectNav(assistantReturnNav)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Back to {assistantReturnTitle}</span>
                <span className="sm:hidden">Back</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleOpenAiWithPrompt('I need help with a business decision. Ask one clarifying question if needed, then use relevant authorized AMU evidence and explain any gaps.')}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-2.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-800 sm:px-3"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Ask AMU</span>
              </button>
            )}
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

            <div className="relative" ref={profileMenuRef}>
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={profileMenuOpen}
                aria-label="Open account menu"
                onClick={() => setProfileMenuOpen((open) => !open)}
                className="inline-flex max-w-44 items-center gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <UserRound className="h-4 w-4 shrink-0 text-slate-500" />
                <span className="hidden truncate sm:inline">{authContext.displayName || firebaseUser.email}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              </button>
              {profileMenuOpen && (
                <div
                  role="menu"
                  aria-label="Account and session"
                  className="absolute right-0 mt-2 w-72 max-w-[calc(100vw-1.5rem)] rounded-lg border border-slate-200 bg-white p-3 shadow-lg"
                >
                  <div className="border-b border-slate-100 pb-3">
                    <div className="truncate text-sm font-semibold text-slate-900">
                      {authContext.displayName || firebaseUser.email}
                    </div>
                    <div className="mt-0.5 break-all text-xs text-slate-500">{authContext.email}</div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-800">
                        {activeGroupLabel}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {authContext.emailVerified ? 'Verified identity' : 'Identity unverified'}
                      </span>
                    </div>
                    <div className="mt-2 text-[11px] text-slate-500">
                      Scope: {authContext.allowAllBranches ? 'All authorized branches' : authContext.allowedBranchIds.join(', ')}
                    </div>
                  </div>
                  <div className="py-2 sm:hidden">
                    <label className="block text-[11px] font-medium text-slate-600" htmlFor="mobile-branch-filter">
                      Branch scope
                    </label>
                    <select
                      id="mobile-branch-filter"
                      value={branchFilter}
                      disabled={singleBranchLocked}
                      onChange={(event) => void handleBranchFilterChange(event.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-xs text-slate-800 disabled:opacity-70"
                    >
                      {authContext.allowAllBranches && <option value="">All Branches</option>}
                      {!authContext.allowAllBranches && authContext.allowedBranchIds.length > 1 && (
                        <option value="">All Authorized Branches</option>
                      )}
                      {branchOptions.map((branch) => (
                        <option key={branch.id} value={branch.id}>
                          {branch.city} ({branch.warehouseCode})
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleSignOut()}
                    className="mt-2 flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <LogOut className="h-4 w-4" />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto bg-[#eef3fb] p-3 sm:p-5 lg:p-6">
          <div className="mx-auto min-h-full w-full max-w-[1480px] space-y-6 rounded-xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-6 lg:p-7">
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

          {safeNav === 'home' && (
            <CommandCenterView
              role={activeRole}
              permissions={activePermissions}
              allowedAgents={allowedAgents}
              groupNames={authContext.groupNames}
              dataReadiness={dataset.provenance?.dataReadiness}
              onOpen={handleSelectNav}
              onAsk={handleOpenAiWithPrompt}
            />
          )}

          {activeAgent && (
            <AgentLandingView
              agent={activeAgent}
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              allowedAgents={allowedAgents}
              branchFilter={branchFilter}
              onOpenDetail={handleSelectNav}
              onAsk={handleOpenAiWithPrompt}
            />
          )}

          {safeNav === 'administration' && (
            <AdministrationLandingView
              role={activeRole}
              permissions={activePermissions}
              onOpen={handleSelectNav}
            />
          )}

          {(safeNav === 'assistant' || safeNav === 'knowledge') && (
            <AiAssistantView
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              branchFilter={branchFilter}
              initialTab={safeNav === 'knowledge' ? 'knowledge' : 'assistant'}
              initialPrompt={aiInitialPrompt}
              onClearInitialPrompt={() => setAiInitialPrompt('')}
              onRefreshData={handleRefresh}
            />
          )}

          {safeNav === 'sales-performance' && (
            <SalesPerformanceView data={dataset} permissions={activePermissions} />
          )}

          {safeNav === 'sales-opportunities' && (
            <CustomersRetentionView
              mode="opportunities"
              branchFilter={branchFilter}
              authUid={authContext.uid}
              permissions={activePermissions}
              authContext={authContext}
              onViewCustomerAssets={(customerName) => {
                setFocusedAssetSearch(customerName);
                handleSelectNav('hardware-assets');
              }}
              onPrepareQuotationForCustomer={(customerId) => {
                setFocusedCustomerId(customerId);
                handleSelectNav('sales-quotations');
              }}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {safeNav === 'sales-quotations' && (
            <SalesQuotationsView
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              authUid={authContext.uid}
              authContext={authContext}
              branchFilter={branchFilter}
              handoff={pendingQuotationHandoff}
              onClearHandoff={() => setPendingQuotationHandoff(null)}
              focusedCustomerId={focusedCustomerId}
              onClearFocusedCustomer={() => setFocusedCustomerId('')}
              onOpenProductCatalog={() => handleSelectNav('product-catalog')}
              onRefreshData={handleRefresh}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {(safeNav === 'demand-forecast' || safeNav === 'inventory-health') && (
            <ForecastingInventoryView
              mode={safeNav === 'demand-forecast' ? 'forecasting' : 'inventory'}
              data={dataset}
              branchFilter={branchFilter}
              defaultHorizon={preferredHorizon}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {(safeNav === 'product-catalog' || safeNav === 'solution-builder') && (
            <ProductIntelligenceView
              mode={safeNav === 'solution-builder' ? 'solutions' : 'catalog'}
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              authUid={authContext.uid}
              authContext={authContext}
              branchFilter={branchFilter}
              onSendSolutionToQuotation={(handoff) => {
                setPendingQuotationHandoff(handoff);
                handleSelectNav('sales-quotations');
              }}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {(safeNav === 'customer-360' ||
            safeNav === 'customer-replenishment' ||
            safeNav === 'customer-retention') && (
            <CustomersRetentionView
              mode={
                safeNav === 'customer-360'
                  ? 'customers'
                  : safeNav === 'customer-replenishment'
                    ? 'replenishment'
                    : 'retention'
              }
              branchFilter={branchFilter}
              authUid={authContext.uid}
              permissions={activePermissions}
              authContext={authContext}
              focusedCustomerId={focusedCustomerId}
              onClearFocusedCustomer={() => setFocusedCustomerId('')}
              onViewCustomerAssets={(customerName) => {
                setFocusedAssetSearch(customerName);
                handleSelectNav('hardware-assets');
              }}
              onPrepareQuotationForCustomer={(customerId) => {
                setFocusedCustomerId(customerId);
                handleSelectNav('sales-quotations');
              }}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {(safeNav === 'hardware-assets' ||
            safeNav === 'warranty-lifecycle' ||
            safeNav === 'service-history') && (
            <AssetsServiceView
              mode={
                safeNav === 'hardware-assets'
                  ? 'assets'
                  : safeNav === 'warranty-lifecycle'
                    ? 'warranty'
                    : 'service'
              }
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              branchFilter={branchFilter}
              initialSearch={focusedAssetSearch}
              onClearInitialSearch={() => setFocusedAssetSearch('')}
              onOpenCustomer360={(customerId) => {
                setFocusedCustomerId(customerId);
                handleSelectNav('customer-360');
              }}
              onRefreshData={handleRefresh}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {safeNav === 'executive-overview' && (
            <OverviewView
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              branchFilter={branchFilter}
              onNavigate={(key) => {
                const destination: Record<string, NavigationKey> = {
                  sales: 'sales',
                  inventory: 'inventory',
                  retention: 'customer',
                  replenishment: 'customer',
                  assets: 'assets',
                  warranty: 'assets',
                };
                handleSelectNav(destination[key] ?? 'home');
              }}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {(safeNav === 'executive-reports' || safeNav === 'admin-integrations') && (
            <ReportsIntegrationsAdminView
              mode={safeNav === 'admin-integrations' ? 'integrations' : 'reports'}
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              authContext={authContext}
              branchFilter={branchFilter}
            />
          )}

          {(safeNav === 'admin-users' ||
            safeNav === 'admin-roles' ||
            safeNav === 'admin-audit' ||
            safeNav === 'admin-settings') && (
            <PlatformAdministrationView
              mode={
                safeNav === 'admin-users'
                  ? 'users'
                  : safeNav === 'admin-roles'
                    ? 'roles'
                    : safeNav === 'admin-audit'
                      ? 'audit'
                      : 'settings'
              }
              data={dataset}
              authContext={authContext}
              branchFilter={branchFilter}
              onPreferencesUpdated={(prefs: UserWorkspacePreferences) => {
                if (prefs.defaultHorizonDays && [7, 30, 60, 90, 180].includes(prefs.defaultHorizonDays)) {
                  setPreferredHorizon(prefs.defaultHorizonDays);
                }
                if (
                  prefs.preferredBranchId &&
                  isRequestedBranchPermitted(prefs.preferredBranchId, authContext) &&
                  prefs.preferredBranchId !== branchFilter
                ) {
                  void handleBranchFilterChange(prefs.preferredBranchId);
                }
              }}
            />
          )}
          </div>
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
