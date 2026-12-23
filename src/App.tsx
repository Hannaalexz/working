import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  AlertTriangle,
  BarChart3,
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
  CommandCenterView,
  type ServerAiStatus,
} from './components/AgentExperienceView.tsx';
import { AiAssistantView } from './components/AiAssistantView.tsx';
import { AssetsServiceView } from './components/AssetsServiceView.tsx';
import { BusinessInsightsView } from './components/BusinessInsightsView.tsx';
import { CustomersRetentionView } from './components/CustomersRetentionView.tsx';
import { DocumentPreviewModal } from './components/DocumentPreviewModal.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { ForecastingInventoryView } from './components/ForecastingInventoryView.tsx';
import { HomeWorkspaceView } from './components/HomeWorkspaceView.tsx';
import { NotificationCenter } from './components/NotificationCenter.tsx';
import { OpportunitiesWorkspaceView } from './components/OpportunitiesWorkspaceView.tsx';
import { PlatformAdministrationView } from './components/PlatformAdministrationView.tsx';
import { ProductsReferencesWorkspace } from './components/ProductsReferencesWorkspace.tsx';
import { ReportsIntegrationsAdminView } from './components/ReportsIntegrationsAdminView.tsx';
import {
  RequirementsSolutionsWorkspace,
  type SolutionPrefillPayload,
} from './components/RequirementsSolutionsWorkspace.tsx';
import { SalesQuotationsView } from './components/SalesQuotationsView.tsx';
import {
  ApiRequestError,
  auth,
  logOut,
  registerWithEmail,
  sendVerificationEmailForCurrentUser,
  signInWithEmail,
  signInWithGoogle,
} from './lib/firebase.ts';
import {
  canNavigateTo,
  getNavigationTitle,
  getPrimaryNavigationKey,
  getVisibleNavigation,
  resolveCanonicalNavigationKey,
  type NavigationKey,
  type PrimaryNavigationKey,
} from './navigation.ts';
import { TERMS } from './lib/terminology.ts';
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
  type KnowledgeDoc,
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
  const [serverHealth, setServerHealth] = useState<ServerAiStatus | null>(null);

  const [activeNav, setActiveNav] = useState<NavigationKey>('home');
  const [assistantReturnNav, setAssistantReturnNav] = useState<NavigationKey>('home');
  const [branchFilter, setBranchFilter] = useState<string>('');
  const [preferredHorizon, setPreferredHorizon] = useState<ForecastHorizon>(30);
  const [pendingQuotationHandoff, setPendingQuotationHandoff] = useState<SolutionQuotationHandoff | null>(null);
  const [focusedCustomerId, setFocusedCustomerId] = useState<string>('');
  const [focusedProductId, setFocusedProductId] = useState<string>('');
  const [focusedIntakeId, setFocusedIntakeId] = useState<string>('');
  const [focusedAssetSearch, setFocusedAssetSearch] = useState<string>('');
  const [focusedNotificationId, setFocusedNotificationId] = useState<string>('');
  const [productsSubView, setProductsSubView] = useState<'catalog' | 'references'>('catalog');
  const [productsInitialSection, setProductsInitialSection] = useState<'catalogue' | 'documents' | 'compatibility'>('catalogue');
  const [requirementsStep, setRequirementsStep] = useState<'requirements' | 'intakes' | 'solution'>('solution');
  const [requirementsInitialSection, setRequirementsInitialSection] = useState<'rfps' | 'extracted' | 'matching' | 'solution-builder'>('rfps');
  const [opportunityInitialSection, setOpportunityInitialSection] = useState<'discover' | 'saved' | 'pipeline' | 'followups'>('discover');
  const [quotationInitialSection, setQuotationInitialSection] = useState<'overview' | 'prepare' | 'drafts' | 'official' | 'followups'>('overview');
  const [inventoryInitialSection, setInventoryInitialSection] = useState<'availability' | 'warehouse' | 'risks' | 'forecast'>('availability');
  const [adminUsersInitialTab, setAdminUsersInitialTab] = useState<'users' | 'roles'>('users');
  const [solutionPrefill, setSolutionPrefill] = useState<SolutionPrefillPayload | null>(null);
  const [insightsInitialTab, setInsightsInitialTab] = useState<'overview' | 'sales' | 'customers' | 'products' | 'inventory' | 'executive' | 'reports'>('executive');
  const [inventoryInitialMode, setInventoryInitialMode] = useState<'inventory' | 'forecasting'>('inventory');
  const [serviceInitialMode, setServiceInitialMode] = useState<'assets' | 'warranty' | 'service'>('assets');
  const [customerInitialMode, setCustomerInitialMode] = useState<'directory' | 'customers' | 'retention' | 'replenishment'>('directory');
  const [previewDoc, setPreviewDoc] = useState<{ doc: KnowledgeDoc; page?: number } | null>(null);
  const [aiInitialPrompt, setAiInitialPrompt] = useState<string>('');
  const [knowledgeResourceTab, setKnowledgeResourceTab] = useState<'product-docs' | 'commercial-resources' | 'customer-requirements' | 'search'>('product-docs');
  const [aiWorkflowContext, setAiWorkflowContext] = useState<import('./types/enterprise.ts').AiWorkflowLaunchContext | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [expandedMenus, setExpandedMenus] = useState<Set<PrimaryNavigationKey>>(
    () => new Set<PrimaryNavigationKey>(['home']),
  );
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'register'>('signin');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [submittingEmailAuth, setSubmittingEmailAuth] = useState(false);
  const [resendingVerification, setResendingVerification] = useState(false);
  const [verificationMessage, setVerificationMessage] = useState('');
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
    setFocusedProductId('');
    setFocusedIntakeId('');
    setFocusedAssetSearch('');
    setFocusedNotificationId('');
    setProductsSubView('catalog');
    setProductsInitialSection('catalogue');
    setRequirementsStep('solution');
    setRequirementsInitialSection('rfps');
    setOpportunityInitialSection('discover');
    setQuotationInitialSection('overview');
    setInventoryInitialSection('availability');
    setAdminUsersInitialTab('users');
    setSolutionPrefill(null);
    setInsightsInitialTab('executive');
    setInventoryInitialMode('inventory');
    setServiceInitialMode('assets');
    setCustomerInitialMode('directory');
    setPreviewDoc(null);
    setActiveNav('home');
    setAssistantReturnNav('home');
    setExpandedMenus(new Set<PrimaryNavigationKey>(['home']));
    setAiInitialPrompt('');
    setAuthError('');
    setAuthStatusCode(null);
    setDataError('');
    setServerHealth(null);
    setPasswordInput('');
    setResendingVerification(false);
    setVerificationMessage('');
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
        void fetch('/api/health')
          .then((res) => (res.ok ? res.json() : null))
          .then((health) => {
            if (!health) return;
            setServerHealth({
              dataSourceMode: String(health.dataSourceMode || 'synthetic-demo'),
              aiConfigured: Boolean(health.aiConfigured),
              aiModel: String(health.aiModel || 'not-configured'),
            });
          })
          .catch(() => {});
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
    const currentHost = typeof window !== 'undefined' ? window.location.hostname : 'this hostname';
    try {
      await signInWithGoogle();
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === 'auth/popup-blocked') {
        setAuthError('Sign-in popup was blocked by the browser. Allow popups for this site and retry.');
      } else if (code === 'auth/unauthorized-domain') {
        setAuthError(
          `This domain (${currentHost}) is not listed in Firebase Auth Authorized Domains. Add it in Firebase Console → Authentication → Settings → Authorized domains, or open the app on an authorized host such as localhost.`,
        );
      } else if (code === 'auth/operation-not-allowed') {
        setAuthError('Google sign-in is not enabled in the Firebase project configuration. Contact your AMU administrator.');
      } else if (code === 'auth/popup-closed-by-user') {
        setAuthError('Google sign-in window was closed before completing authentication.');
      } else if (code === 'auth/too-many-requests') {
        setAuthError('Too many sign-in attempts. Please wait a moment before trying again.');
      } else {
        setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
      }
    }
  }

  async function handleEmailAuthSubmit(event: React.FormEvent) {
    event.preventDefault();
    setAuthError('');
    setAuthStatusCode(null);
    const currentHost = typeof window !== 'undefined' ? window.location.hostname : 'this hostname';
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
      } else if (code === 'auth/invalid-email') {
        setAuthError('Enter a valid email address.');
      } else if (code === 'auth/email-already-in-use') {
        setAuthError('An account with this email already exists. Switch to Sign In.');
      } else if (code === 'auth/weak-password') {
        setAuthError('Password must be at least 6 characters.');
      } else if (code === 'auth/unauthorized-domain') {
        setAuthError(
          `This domain (${currentHost}) is not listed in Firebase Auth Authorized Domains. Add it in Firebase Console → Authentication → Settings → Authorized domains.`,
        );
      } else if (code === 'auth/too-many-requests') {
        setAuthError('Too many authentication attempts. Please wait a moment before retrying.');
      } else if (code === 'auth/operation-not-allowed') {
        setAuthError('Email/password sign-in is disabled in the Firebase project configuration. Use "Sign in with Google" above, or enable Email/Password in Firebase Console → Authentication → Sign-in method.');
      } else {
        setAuthError(err instanceof Error ? err.message : 'AMU sign-in failed.');
      }
    } finally {
      setSubmittingEmailAuth(false);
    }
  }

  async function handleResendVerification() {
    setVerificationMessage('');
    setResendingVerification(true);
    try {
      await sendVerificationEmailForCurrentUser();
      setVerificationMessage('Verification email sent. Check your inbox, open the link, then click Retry Verification.');
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === 'auth/too-many-requests') {
        setVerificationMessage('Verification email was sent recently. Please wait a minute before requesting another.');
      } else {
        setVerificationMessage(
          err instanceof Error ? err.message : 'Unable to send verification email right now.',
        );
      }
    } finally {
      setResendingVerification(false);
    }
  }

  async function handleRetryVerification() {
    if (!firebaseUser) return;
    setVerificationMessage('');
    if (!firebaseUser.emailVerified || authStatusCode === 403) {
      try {
        await firebaseUser.reload();
        await firebaseUser.getIdToken(true);
      } catch {
        // Proceed to server verification so the user gets an accurate status message
      }
    }
    const refreshedUser = auth.currentUser ?? firebaseUser;
    setFirebaseUser(refreshedUser);
    await verifyAndInitializeSession(refreshedUser);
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

  function handleOpenAiWithPrompt(
    prompt: string,
    context?: import('./types/enterprise.ts').AiWorkflowLaunchContext,
  ) {
    if (activeNav !== 'assistant') {
      setAssistantReturnNav(getPrimaryNavigationKey(activeNav));
    }
    setAiInitialPrompt(prompt);
    if (context) {
      setAiWorkflowContext(context);
    }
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

    // Map consolidated, retired, and legacy keys to the exact target tab inside each unified workspace
    switch (key) {
      // Products & References
      case 'knowledge':
      case 'products-documents':
        setProductsSubView('references');
        setProductsInitialSection('documents');
        break;
      case 'products-compatibility':
        setProductsSubView('catalog');
        setProductsInitialSection('compatibility');
        break;
      case 'product':
      case 'product-catalog':
      case 'products':
      case 'products-catalogue':
      case 'products-specs':
        setProductsSubView('catalog');
        setProductsInitialSection('catalogue');
        break;
      // Opportunities
      case 'opportunities-saved':
        setOpportunityInitialSection('saved');
        break;
      case 'opportunities-pipeline':
        setOpportunityInitialSection('pipeline');
        break;
      case 'opportunities-followups':
        setOpportunityInitialSection('followups');
        break;
      case 'opportunities':
      case 'opportunities-workspace':
      case 'opportunities-discover':
      case 'sales-opportunities':
        setOpportunityInitialSection('discover');
        break;
      // Requirements & Solutions
      case 'requirements-extracted':
        setRequirementsStep('requirements');
        setRequirementsInitialSection('extracted');
        break;
      case 'requirements-rfps':
      case 'requirements-solutions':
        setRequirementsStep('requirements');
        setRequirementsInitialSection('rfps');
        break;
      case 'requirements-matching':
        setRequirementsStep('solution');
        setRequirementsInitialSection('matching');
        break;
      case 'solution-builder':
      case 'requirements-solution-design':
      case 'requirements-solution-builder':
      case 'requirements-compliance':
        setRequirementsStep('solution');
        setRequirementsInitialSection('solution-builder');
        break;
      case 'customer-intakes':
        setRequirementsStep('intakes');
        break;
      // Quotations
      case 'quotations-prepare':
        setQuotationInitialSection('prepare');
        break;
      case 'quotations-drafts':
        setQuotationInitialSection('drafts');
        break;
      case 'quotations-official':
        setQuotationInitialSection('official');
        break;
      case 'quotations-followups':
        setQuotationInitialSection('followups');
        break;
      case 'quotations':
      case 'quotations-workspace':
      case 'sales-quotations':
        setQuotationInitialSection('overview');
        break;
      // Business Insights
      case 'sales-performance':
      case 'insights-sales':
      case 'sales':
        setInsightsInitialTab('sales');
        break;
      case 'insights-customers':
        setInsightsInitialTab('customers');
        break;
      case 'insights-products':
        setInsightsInitialTab('products');
        break;
      case 'insights-inventory':
        setInsightsInitialTab('inventory');
        break;
      case 'executive-reports':
        setInsightsInitialTab('reports');
        break;
      case 'executive':
      case 'executive-overview':
      case 'insights':
      case 'insights-reports':
      case 'insights-executive':
        setInsightsInitialTab('executive');
        break;
      // Inventory & Availability
      case 'demand-forecast':
      case 'inventory-forecast':
        setInventoryInitialMode('forecasting');
        setInventoryInitialSection('forecast');
        break;
      case 'inventory-warehouse':
        setInventoryInitialMode('inventory');
        setInventoryInitialSection('warehouse');
        break;
      case 'inventory-risks':
      case 'inventory-health':
        setInventoryInitialMode('inventory');
        setInventoryInitialSection('risks');
        break;
      case 'inventory':
      case 'inventory-workspace':
      case 'inventory-availability':
        setInventoryInitialMode('inventory');
        setInventoryInitialSection('availability');
        break;
      // Contextual Service & Warranty
      case 'warranty-lifecycle':
        setServiceInitialMode('warranty');
        break;
      case 'service-history':
        setServiceInitialMode('service');
        break;
      case 'hardware-assets':
      case 'assets':
      case 'service-warranty':
        setServiceInitialMode('assets');
        break;
      // Customers
      case 'customer-retention':
      case 'customers-retention':
        setCustomerInitialMode('retention');
        break;
      case 'customer-replenishment':
      case 'customers-replenishment':
        setCustomerInitialMode('replenishment');
        break;
      case 'customers-profile':
      case 'customer-360':
        setCustomerInitialMode('customers');
        break;
      case 'customer':
      case 'customers':
      case 'customers-directory':
        setCustomerInitialMode('directory');
        break;
      // Administration
      case 'admin-roles':
        setAdminUsersInitialTab('roles');
        break;
      case 'admin-users':
        setAdminUsersInitialTab('users');
        break;
      default:
        break;
    }

    const canonical = resolveCanonicalNavigationKey(key);
    const parentKey = getPrimaryNavigationKey(canonical);
    setExpandedMenus((prev) => {
      if (prev.has(parentKey)) return prev;
      const next = new Set(prev);
      next.add(parentKey);
      return next;
    });
    setActiveNav(canonical);
    setMobileMenuOpen(false);
    setProfileMenuOpen(false);
  }

  function toggleMenuExpanded(menuKey: PrimaryNavigationKey) {
    setExpandedMenus((prev) => {
      const next = new Set(prev);
      if (next.has(menuKey)) {
        next.delete(menuKey);
      } else {
        next.add(menuKey);
      }
      return next;
    });
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#f5f8fc] flex items-center justify-center p-6">
        <div className="amu-card-sky rounded-xl px-6 py-4 text-sm font-semibold text-[#0f2544]">
          Verifying AMU enterprise session...
        </div>
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <div className="min-h-screen bg-[#f5f8fc] flex items-center justify-center p-6">
        <div className="max-w-4xl w-full grid grid-cols-1 lg:grid-cols-5 bg-[#f1f5fb] border border-[#bfd1ea] rounded-2xl overflow-hidden shadow-xl shadow-[#16345f]/12">
          <div className="lg:col-span-3 amu-sidebar text-white p-8 flex flex-col justify-between space-y-8">
            <div className="space-y-4">
              <div className="flex items-center gap-2.5 text-xs font-semibold tracking-wider text-white/90 uppercase">
                <BarChart3 className="w-5 h-5" />
                <span>AMU Sales Intelligence Platform</span>
              </div>
              <h1 className="text-2xl font-bold tracking-tight leading-snug text-white">
                Evidence-led decisions for sales, customers, products, and inventory
              </h1>
              <p className="text-sm text-white/85 leading-relaxed">
                Review observed demand and stock evidence, prepare advisory sales proposals, validate product compatibility, and follow up on documented customer and installed-base signals.
              </p>
              <p className="text-xs font-medium text-[#eef6ff] bg-white/15 border border-white/25 rounded-lg px-3 py-2">
                Demonstration environment · Workspace data displays its active source and AI mode after sign-in.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-4 border-t border-white/20 text-xs">
              <div className="p-3 rounded-xl bg-white/12 border border-white/20">
                <div className="font-semibold text-white">Demand &amp; Inventory</div>
                <div className="mt-0.5 text-white/80">Observed trends, stock evidence, data gaps</div>
              </div>
              <div className="p-3 rounded-xl bg-white/12 border border-white/20">
                <div className="font-semibold text-white">Products &amp; Solutions</div>
                <div className="mt-0.5 text-white/80">Catalog evidence, deterministic compatibility</div>
              </div>
              <div className="p-3 rounded-xl bg-white/12 border border-white/20">
                <div className="font-semibold text-white">Sales &amp; Customer Copilot</div>
                <div className="mt-0.5 text-white/80">Evidence-grounded guidance, advisory drafts</div>
              </div>
              <div className="p-3 rounded-xl bg-white/12 border border-white/20">
                <div className="font-semibold text-white">Installed-Base Intelligence</div>
                <div className="mt-0.5 text-white/80">Recorded warranty, lifecycle, service evidence</div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-2 p-8 flex flex-col justify-center space-y-5 bg-[#eef4fc]">
            <div>
              <h2 className="text-lg font-bold text-[#0f2544]">Sign in to AMU Platform</h2>
              <p className="text-xs text-slate-600 mt-1">
                Sign in with your AMU account. Users, groups, and agent permissions are managed independently inside AMU.
              </p>
            </div>

            {authError && (
              <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                {authError}
              </div>
            )}

            <button
              type="button"
              onClick={handleSignIn}
              className="w-full px-4 py-2.5 text-sm font-semibold text-white bg-[#0ca678] hover:bg-[#098c65] rounded-lg shadow-xs transition-colors"
            >
              Sign in with Google
            </button>

            <div className="relative flex items-center py-0.5">
              <div className="flex-grow border-t border-[#bfd1ea]" />
              <span className="mx-3 text-[11px] uppercase tracking-wide text-slate-500">
                or email &amp; password
              </span>
              <div className="flex-grow border-t border-[#bfd1ea]" />
            </div>

            <div className="inline-flex rounded-lg border border-[#c3dcf7] bg-[#eaf3fe] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signin');
                  setAuthError('');
                }}
                className={`flex-1 rounded px-3 py-1.5 font-medium transition-colors ${
                  authMode === 'signin'
                    ? 'bg-white text-[#0f2544] shadow-sm'
                    : 'text-slate-600 hover:text-[#0f2544]'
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
                    ? 'bg-white text-[#0f2544] shadow-sm'
                    : 'text-slate-600 hover:text-[#0f2544]'
                }`}
              >
                Create Account
              </button>
            </div>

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
                    className="w-full rounded-md border border-[#b9d6f5] px-3 py-2 text-xs text-[#0f2544] placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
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
                  className="w-full rounded-md border border-[#b9d6f5] px-3 py-2 text-xs text-[#0f2544] placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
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
                  className="w-full rounded-md border border-[#b9d6f5] px-3 py-2 text-xs text-[#0f2544] placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
              </div>
              <button
                type="submit"
                disabled={submittingEmailAuth}
                className="w-full px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-[#b9d6f5] hover:bg-[#e6f1fc] disabled:opacity-60 rounded-md transition-colors"
              >
                {submittingEmailAuth
                  ? 'Authenticating...'
                  : authMode === 'register'
                    ? 'Create AMU Account'
                    : 'Sign In with Email'}
              </button>
            </form>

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
      <div className="min-h-screen bg-[#f5f8fc] flex items-center justify-center p-6">
        <div className="max-w-md w-full amu-card-coral rounded-xl p-6 space-y-4 shadow-md">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-[#0f2544]">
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
          {verificationMessage && (
            <div className="p-2.5 bg-[#e6f1fc] border border-[#bdd9f7] rounded-md text-xs text-[#2162b3]">
              {verificationMessage}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
            {authStatusCode === 403 && !firebaseUser.emailVerified && (
              <button
                type="button"
                disabled={resendingVerification}
                onClick={() => void handleResendVerification()}
                className="px-3 py-1.5 text-xs font-medium text-[#2f7cd6] bg-[#e6f1fc] border border-[#bdd9f7] hover:bg-[#d5e8fc] disabled:opacity-60 rounded-md"
              >
                {resendingVerification ? 'Sending...' : 'Resend Verification Email'}
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleRetryVerification()}
              className="px-3 py-1.5 text-xs font-medium text-[#2162b3] bg-white border border-[#bdd9f7] hover:bg-[#e6f1fc] rounded-md"
            >
              Retry Verification
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="px-3 py-1.5 text-xs font-medium text-white bg-[#2f7cd6] hover:bg-[#2162b3] rounded-md"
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
    ? resolveCanonicalNavigationKey(activeNav)
    : 'home';
  const visibleNavigation = getVisibleNavigation(activePermissions, activeRole, allowedAgents);
  const activePrimaryNav = getPrimaryNavigationKey(safeNav);
  const activeNavTitle = getNavigationTitle(safeNav);
  const activePrimaryTitle = getNavigationTitle(activePrimaryNav);
  const isOnSubmenu = safeNav !== activePrimaryNav && safeNav !== 'assistant';
  const assistantReturnTitle = getNavigationTitle(assistantReturnNav);
  const compactSidebar = sidebarCollapsed && !mobileMenuOpen;

  const branchOptions = filterAuthorizedBranches(authorizedBranches, authContext);
  const singleBranchLocked = !authContext.allowAllBranches && authContext.allowedBranchIds.length <= 1;

  const hasAssignedBusinessAgents = visibleNavigation.some((item) =>
    ([
      'customers',
      'products',
      'opportunities',
      'requirements-solutions',
      'quotations',
      'inventory',
      'insights',
    ] as const).includes(
      item.key as
        | 'customers'
        | 'products'
        | 'opportunities'
        | 'requirements-solutions'
        | 'quotations'
        | 'inventory'
        | 'insights',
    ),
  );

  const renderNavSections = () => (
    <nav aria-label="Workspace navigation" className="flex-1 overflow-y-auto px-2.5 py-3">
      {!compactSidebar && (
        <p className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-widest text-white/60">
          Workspace
        </p>
      )}
      <div className="space-y-0.5">
        {visibleNavigation.map((item) => {
          const Icon = item.icon;
          const isParentActive = activePrimaryNav === item.key;
          const isDirectActive = safeNav === item.key;
          const children = item.children ?? [];
          const hasChildren = children.length > 0;
          const isExpanded = hasChildren && (expandedMenus.has(item.key) || isParentActive);

          return (
            <div key={item.key}>
              <div
                className={`flex w-full items-center rounded-lg transition-all ${
                  compactSidebar ? 'justify-center' : ''
                } ${
                  isDirectActive
                    ? 'bg-white text-[#1e5cb3] shadow-sm'
                    : isParentActive
                      ? 'bg-white/20 text-white'
                      : 'text-white/90 hover:bg-white/15 hover:text-white'
                }`}
              >
                <button
                  type="button"
                  aria-current={isDirectActive ? 'page' : undefined}
                  title={item.title}
                  onClick={() => {
                    if (hasChildren) {
                      setExpandedMenus((prev) => {
                        const next = new Set(prev);
                        next.add(item.key);
                        return next;
                      });
                    }
                    handleSelectNav(item.key);
                  }}
                  className={`flex min-w-0 flex-1 items-center gap-2.5 py-2 text-left text-[13px] ${
                    compactSidebar ? 'justify-center px-1.5' : 'pl-3 pr-1.5'
                  } ${isDirectActive || isParentActive ? 'font-semibold' : 'font-medium'}`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isDirectActive ? 'text-[#1e5cb3]' : 'text-white/85'
                    }`}
                  />
                  {!compactSidebar && <span className="min-w-0 flex-1 truncate">{item.title}</span>}
                </button>
                {!compactSidebar && hasChildren && (
                  <button
                    type="button"
                    aria-label={isExpanded ? `Collapse ${item.title} menu` : `Expand ${item.title} menu`}
                    aria-expanded={isExpanded}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleMenuExpanded(item.key);
                    }}
                    className={`mr-1 rounded-md p-1 transition-colors ${
                      isDirectActive
                        ? 'text-[#1e5cb3] hover:bg-[#e6f0fc]'
                        : 'text-white/75 hover:bg-white/15 hover:text-white'
                    }`}
                  >
                    {isExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
              </div>

              {!compactSidebar && hasChildren && isExpanded && (
                <div
                  role="group"
                  aria-label={`${item.title} submenu`}
                  className="ml-4 mt-1 mb-1.5 space-y-0.5 border-l border-white/25 pl-2.5"
                >
                  {children.map((child) => {
                    const ChildIcon = child.icon;
                    const childActive =
                      safeNav === child.key ||
                      (safeNav === 'home' && child.key === 'home-dashboard') ||
                      (safeNav === 'customers' && child.key === 'customers-directory') ||
                      (safeNav === 'products' && child.key === 'products-catalogue') ||
                      (safeNav === 'opportunities' && child.key === 'opportunities-workspace') ||
                      (safeNav === 'requirements-solutions' && child.key === 'requirements-rfps') ||
                      (safeNav === 'quotations' && child.key === 'quotations-workspace') ||
                      (safeNav === 'inventory' && child.key === 'inventory-workspace') ||
                      (safeNav === 'insights' && child.key === 'insights-reports');
                    return (
                      <button
                        key={child.key}
                        type="button"
                        aria-current={childActive ? 'page' : undefined}
                        title={child.title}
                        onClick={() => handleSelectNav(child.key)}
                        className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] leading-snug transition-colors ${
                          childActive
                            ? 'bg-white font-semibold text-[#1e5cb3] shadow-sm'
                            : 'font-medium text-white/85 hover:bg-white/15 hover:text-white'
                        }`}
                      >
                        <ChildIcon
                          className={`h-3.5 w-3.5 shrink-0 ${
                            childActive ? 'text-[#1e5cb3]' : 'text-white/75'
                          }`}
                        />
                        <span className="min-w-0 flex-1 truncate">{child.title}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {!hasAssignedBusinessAgents && !compactSidebar && (
        <p className="mx-2 mt-3 rounded-lg border border-dashed border-white/30 bg-white/10 px-2.5 py-2 text-[11px] leading-snug text-white/90">
          No business workspaces assigned to {activeGroupLabel}.
        </p>
      )}
    </nav>
  );

  return (
    <div key={authContext.uid} className="flex h-dvh overflow-hidden bg-[#edf4fc]">
      {/* Desktop Azure Sidebar */}
      <aside
        className={`amu-sidebar hidden shrink-0 flex-col text-white transition-[width] duration-150 lg:flex ${
          sidebarCollapsed ? 'w-16' : 'w-60'
        }`}
      >
        <div className={`flex h-16 items-center border-b border-white/15 ${sidebarCollapsed ? 'justify-between px-2' : 'gap-2.5 px-4'}`}>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/20">
            <BarChart3 className="h-4.5 w-4.5 text-white" />
          </div>
          {!sidebarCollapsed && (
            <div className="min-w-0 flex-1">
              <div className="truncate text-[16px] font-bold tracking-tight text-white">
                AMU Intelligence
              </div>
              <div className="truncate text-[11px] text-white/75">Sales &amp; Operations</div>
            </div>
          )}
          <button
            type="button"
            aria-label={sidebarCollapsed ? 'Expand desktop navigation' : 'Collapse desktop navigation'}
            title={sidebarCollapsed ? 'Expand navigation' : 'Collapse navigation'}
            onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
            className="hidden rounded-md p-1 text-white/80 hover:bg-white/15 hover:text-white lg:inline-flex"
          >
            {sidebarCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        </div>

        {renderNavSections()}

        <div className={`border-t border-white/15 bg-black/10 text-xs ${sidebarCollapsed ? 'p-2.5 text-center' : 'space-y-0.5 p-4'}`}>
          {sidebarCollapsed ? (
            <UserRound
              className="mx-auto h-4 w-4 text-white/90"
              aria-label={`${authContext.displayName || firebaseUser.email}, ${activeRole}`}
            />
          ) : (
            <>
              <div className="truncate font-semibold text-white">
                {authContext.displayName || firebaseUser.email}
              </div>
              <div className="truncate text-white/80">{activeGroupLabel}</div>
              {!authContext.allowAllBranches && (
                <div className="truncate text-[11px] text-white/65">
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
          <div className="fixed inset-0 bg-[#0f294a]/45" onClick={() => setMobileMenuOpen(false)} />
          <aside className="amu-sidebar relative z-10 flex h-full w-72 max-w-[85vw] flex-col text-white shadow-xl">
            <div className="flex h-16 items-center justify-between border-b border-white/15 px-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/20">
                  <BarChart3 className="h-4.5 w-4.5 text-white" />
                </div>
                <span className="text-[15px] font-bold tracking-tight text-white">AMU Intelligence</span>
              </div>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-md p-1 text-white/80 hover:bg-white/15 hover:text-white"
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
        <header className="relative z-20 flex min-h-16 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#bed1eb] bg-gradient-to-r from-[#f8fbff] via-[#fafcff] to-[#f1faf7] px-3 py-2 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg p-1.5 text-[#1e4b85] hover:bg-[#dbe7f8] lg:hidden"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div aria-label="Breadcrumb" className="min-w-0">
              <div className="truncate text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                <button
                  type="button"
                  onClick={() => handleSelectNav('home')}
                  className="hover:text-[#1d4ed8] hover:underline"
                >
                  AMU Workspace
                </button>
                {activePrimaryNav !== 'home' && (
                  <>
                    <span> / </span>
                    {isOnSubmenu ? (
                      <button
                        type="button"
                        onClick={() => handleSelectNav(activePrimaryNav)}
                        className="hover:text-[#1d4ed8] hover:underline"
                      >
                        {activePrimaryTitle}
                      </button>
                    ) : (
                      <span>{activePrimaryTitle}</span>
                    )}
                  </>
                )}
                {isOnSubmenu && activePrimaryNav === 'home' && (
                  <span> / Home</span>
                )}
              </div>
              <div className="truncate text-[15px] font-bold text-slate-900">
                {safeNav === 'assistant' ? 'Ask AMU' : activeNavTitle}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {safeNav === 'assistant' ? (
              <button
                type="button"
                onClick={() => handleSelectNav(assistantReturnNav)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#b4cceb] bg-[#e2ecfa] px-3 py-1.5 text-xs font-semibold text-[#173f78] hover:bg-[#d3e2f7]"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Back to {assistantReturnTitle}</span>
                <span className="sm:hidden">Back</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleOpenAiWithPrompt('I need help with a business decision. Ask one clarifying question if needed, then use relevant authorized AMU evidence and explain any gaps.')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0ca678] px-3.5 py-1.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-[#098c65] sm:px-4"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Ask AMU</span>
              </button>
            )}
            <div className="hidden sm:flex items-center gap-1.5 text-xs text-[#2b4d78]">
              <Building2 className="h-3.5 w-3.5 text-[#3b6da8]" />
              <select
                value={branchFilter}
                disabled={singleBranchLocked}
                onChange={(e) => void handleBranchFilterChange(e.target.value)}
                aria-label="Filter by Branch"
                className="rounded-lg border border-[#b8cde8] bg-[#e4edf9] px-2.5 py-1.5 text-xs font-semibold text-[#112f58] disabled:opacity-75"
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

            <NotificationCenter
              authUid={authContext.uid}
              branchFilter={branchFilter}
              onNavigate={(navKey) => handleSelectNav(navKey)}
              onViewAll={() => {
                setFocusedNotificationId('');
                handleSelectNav('home-notifications');
              }}
              onOpenDetail={(notificationId) => {
                setFocusedNotificationId(notificationId);
                handleSelectNav('home-notifications');
              }}
            />

            <button
              type="button"
              onClick={handleRefresh}
              disabled={loadingData}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#b8cde8] bg-[#e4edf9] px-2.5 py-1.5 text-xs font-semibold text-[#173f78] hover:bg-[#d4e3f7] disabled:opacity-50"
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
                className="inline-flex max-w-48 items-center gap-2 rounded-lg border border-[#b8cde8] bg-[#e4edf9] px-2.5 py-1.5 text-xs font-semibold text-[#112f58] hover:bg-[#d4e3f7]"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0aa89e] text-white">
                  <UserRound className="h-3.5 w-3.5" />
                </span>
                <span className="hidden truncate sm:inline">{authContext.displayName || firebaseUser.email}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#3b6da8]" />
              </button>
              {profileMenuOpen && (
                <div
                  role="menu"
                  aria-label="Account and session"
                  className="absolute right-0 mt-2 w-72 max-w-[calc(100vw-1.5rem)] rounded-xl border border-[#b4cae6] bg-[#f2f6fc] p-3 shadow-lg"
                >
                  <div className="border-b border-[#d0def0] pb-3">
                    <div className="truncate text-sm font-bold text-[#0e2647]">
                      {authContext.displayName || firebaseUser.email}
                    </div>
                    <div className="mt-0.5 break-all text-xs text-[#4a6588]">{authContext.email}</div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="rounded-md border border-[#8cdbd0] bg-[#ccf3eb] px-2 py-0.5 text-[11px] font-semibold text-[#066862]">
                        {activeGroupLabel}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {authContext.emailVerified ? 'Verified identity' : 'Identity unverified'}
                      </span>
                    </div>
                    <div className="mt-2 text-[11px] text-slate-500">
                      {TERMS.selectedBranch}: {authContext.allowAllBranches ? 'All authorized branches' : authContext.allowedBranchIds.join(', ')}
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
                      className="mt-1 w-full rounded-lg border border-[#c3dcf7] bg-white px-2 py-2 text-xs text-slate-800 disabled:opacity-70"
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
                    className="mt-2 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs font-medium text-slate-700 hover:bg-[#e6f1fc] hover:text-[#2162b3]"
                  >
                    <LogOut className="h-4 w-4" />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto bg-[#f5f8fc]">
          <div className="mx-auto w-full max-w-[1440px] space-y-6 px-4 py-5 sm:px-6">
          {/* Single compact truthful workspace status strip */}
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 rounded-xl border border-[#c2d4ec] bg-[#eef3fa] px-4 py-2 text-[11px] font-medium text-[#2c4a73]"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {dataset.provenance?.isSynthetic !== false ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-amber-800">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                  {TERMS.demoDataNotice}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-medium text-emerald-800">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  Live Odoo 18 read-only
                  {dataset.provenance?.retrievedAt && (
                    <span className="font-mono font-normal text-slate-500">
                      · {new Date(dataset.provenance.retrievedAt).toLocaleTimeString()}
                    </span>
                  )}
                </span>
              )}
              <span className="hidden text-slate-300 sm:inline">|</span>
              <span className="text-slate-600">
                AI:{' '}
                <strong className="font-medium text-slate-800">
                  {serverHealth?.aiConfigured
                    ? `Gemini (${serverHealth.aiModel})`
                    : serverHealth
                      ? TERMS.aiUnavailableBasicAnalysis
                      : 'Checking…'}
                </strong>
              </span>
              {dataset.provenance?.mappingWarnings && dataset.provenance.mappingWarnings.length > 0 && (
                <>
                  <span className="hidden text-slate-300 sm:inline">|</span>
                  <span className="font-medium text-amber-800">
                    {dataset.provenance.mappingWarnings.length} mapping warning(s)
                  </span>
                </>
              )}
            </div>
            <span className="font-mono text-[10px] text-slate-500">
              {TERMS.selectedBranch}: {branchFilter || (authContext.allowAllBranches ? 'All branches' : authContext.allowedBranchIds.join(', '))}
            </span>
          </div>

          {loadingData && !dataset.provenance && (
            <div className="px-4 py-3 amu-card-sky rounded-xl text-xs font-medium text-[#153e80]">
              Loading server-filtered AMU workspace dataset...
            </div>
          )}

          {(authError || dataError) && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700 flex items-center justify-between gap-4">
              <span>{authError || dataError}</span>
              <button
                type="button"
                onClick={handleRefresh}
                className="px-2.5 py-1 bg-[#fff5f5] border border-red-300 rounded text-red-800 font-medium shrink-0 hover:bg-red-100"
              >
                Retry
              </button>
            </div>
          )}

          {(safeNav === 'home' ||
            safeNav === 'home-dashboard' ||
            safeNav === 'home-activities' ||
            safeNav === 'home-notifications') &&
            ((safeNav === 'home' || safeNav === 'home-dashboard') &&
            Array.isArray(allowedAgents) &&
            allowedAgents.length === 0 ? (
              <CommandCenterView
                role={activeRole}
                permissions={activePermissions}
                allowedAgents={allowedAgents}
                groupNames={authContext.groupNames}
                data={dataset}
                dataReadiness={dataset.provenance?.dataReadiness}
                aiStatus={serverHealth}
                onOpen={handleSelectNav}
                onAsk={handleOpenAiWithPrompt}
              />
            ) : (
              <HomeWorkspaceView
                data={dataset}
                role={activeRole}
                permissions={activePermissions}
                allowedAgents={allowedAgents}
                authContext={authContext}
                branchFilter={branchFilter}
                section={
                  safeNav === 'home-activities'
                    ? 'activities'
                    : safeNav === 'home-notifications'
                      ? 'notifications'
                      : 'dashboard'
                }
                selectedNotificationId={focusedNotificationId}
                onClearSelectedNotification={() => setFocusedNotificationId('')}
                onNavigate={(key, opts) => {
                  if (opts?.customerId) {
                    setFocusedCustomerId(opts.customerId);
                  }
                  if (opts?.productId) {
                    setFocusedProductId(opts.productId);
                    setProductsSubView('catalog');
                    setProductsInitialSection('catalogue');
                  }
                  if (opts?.resourceTab === 'product-docs') {
                    setKnowledgeResourceTab('product-docs');
                    setProductsSubView('references');
                    setProductsInitialSection('documents');
                    handleSelectNav('products-documents');
                    return;
                  }
                  if (opts?.resourceTab === 'customer-requirements') {
                    setRequirementsStep('requirements');
                    setRequirementsInitialSection('rfps');
                    handleSelectNav('requirements-rfps');
                    return;
                  }
                  handleSelectNav(key);
                }}
                onOpenAiWithPrompt={handleOpenAiWithPrompt}
              />
            ))}

          {(safeNav === 'customers' ||
            safeNav === 'customers-directory' ||
            safeNav === 'customers-profile' ||
            safeNav === 'customers-intake' ||
            safeNav === 'customers-retention' ||
            safeNav === 'customers-replenishment') && (
            <CustomersRetentionView
              mode={
                safeNav === 'customers-intake'
                  ? 'intakes'
                  : safeNav === 'customers-retention' || safeNav === 'customers-replenishment'
                    ? customerInitialMode === 'replenishment' || safeNav === 'customers-replenishment'
                      ? 'replenishment'
                      : 'retention'
                    : safeNav === 'customers-profile' || customerInitialMode === 'customers'
                      ? 'customers'
                      : 'directory'
              }
              hideTabs={true}
              onSelectSection={handleSelectNav}
              branchFilter={branchFilter}
              authUid={authContext.uid}
              permissions={activePermissions}
              authContext={authContext}
              availableBranches={dataset.branches.map((b) => ({ id: b.id, name: b.name }))}
              focusedCustomerId={focusedCustomerId}
              onClearFocusedCustomer={() => setFocusedCustomerId('')}
              knowledgeDocs={dataset.knowledgeDocs}
              onOpenDocument={(doc, page) => setPreviewDoc({ doc, page })}
              onStartRequirementsForCustomer={(customer) => {
                setSolutionPrefill({
                  title: `Solution for ${customer.name}`,
                  organization: customer.name,
                  customerId: customer.id,
                });
                setRequirementsStep('solution');
                setRequirementsInitialSection('solution-builder');
                handleSelectNav('requirements-solution-design');
              }}
              onViewCustomerAssets={(customerName) => {
                setFocusedAssetSearch(customerName);
                setServiceInitialMode('assets');
                handleSelectNav('service-warranty');
              }}
              onPrepareQuotationForCustomer={(customerId) => {
                setFocusedIntakeId('');
                setFocusedCustomerId(customerId);
                setQuotationInitialSection('prepare');
                handleSelectNav('quotations-prepare');
              }}
              onPrepareQuotationForIntake={(intakeId) => {
                setFocusedCustomerId('');
                setFocusedIntakeId(intakeId);
                setQuotationInitialSection('prepare');
                handleSelectNav('quotations-prepare');
              }}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {(safeNav === 'products' ||
            safeNav === 'products-catalogue' ||
            safeNav === 'products-specs' ||
            safeNav === 'products-documents' ||
            safeNav === 'products-compatibility') && (
            <ProductsReferencesWorkspace
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              authUid={authContext.uid}
              authContext={authContext}
              branchFilter={branchFilter}
              section={
                safeNav === 'products-documents'
                  ? 'documents'
                  : safeNav === 'products-compatibility'
                    ? 'compatibility'
                    : productsInitialSection
              }
              hideTabs={true}
              onSelectSection={handleSelectNav}
              initialSubView={productsSubView}
              initialResourceTab={knowledgeResourceTab}
              focusedProductId={focusedProductId}
              onClearFocusedProduct={() => setFocusedProductId('')}
              onOpenDocument={(doc, page) => setPreviewDoc({ doc, page })}
              onStartSolutionWithProduct={(product) => {
                setSolutionPrefill({
                  title: `${product.name} solution`,
                  productId: product.id,
                  notes: `Starting from catalog SKU ${product.sku}.`,
                });
                setRequirementsStep('solution');
                setRequirementsInitialSection('solution-builder');
                handleSelectNav('requirements-solution-design');
              }}
              onRefreshData={handleRefresh}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {(safeNav === 'opportunities' ||
            safeNav === 'opportunities-workspace' ||
            safeNav === 'opportunities-discover' ||
            safeNav === 'opportunities-pipeline' ||
            safeNav === 'opportunities-saved' ||
            safeNav === 'opportunities-followups') && (
            <OpportunitiesWorkspaceView
              branchFilter={branchFilter}
              permissions={activePermissions}
              authContext={authContext}
              section={
                safeNav === 'opportunities-discover'
                  ? 'discover'
                  : safeNav === 'opportunities-pipeline'
                    ? 'pipeline'
                    : safeNav === 'opportunities-saved'
                      ? 'saved'
                      : safeNav === 'opportunities-followups'
                        ? 'followups'
                        : opportunityInitialSection
              }
              onSelectSection={handleSelectNav}
              onStartRequirements={(payload) => {
                setSolutionPrefill({
                  title: payload.title,
                  organization: payload.organization,
                  customerId: payload.customerId,
                  reference: payload.reference,
                  notes: payload.notes,
                });
                setRequirementsStep('solution');
                setRequirementsInitialSection('solution-builder');
                handleSelectNav('requirements-solution-design');
              }}
              onOpenCustomer={(customerId) => {
                setFocusedCustomerId(customerId);
                setCustomerInitialMode('customers');
                handleSelectNav('customers-profile');
              }}
              onPrepareQuotationForCustomer={(customerId) => {
                setFocusedIntakeId('');
                setFocusedCustomerId(customerId);
                setQuotationInitialSection('prepare');
                handleSelectNav('quotations-prepare');
              }}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {(safeNav === 'requirements-solutions' ||
            safeNav === 'requirements-rfps' ||
            safeNav === 'requirements-solution-design' ||
            safeNav === 'requirements-extracted' ||
            safeNav === 'requirements-matching' ||
            safeNav === 'requirements-solution-builder' ||
            safeNav === 'requirements-compliance') && (
            <RequirementsSolutionsWorkspace
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              authUid={authContext.uid}
              authContext={authContext}
              branchFilter={branchFilter}
              section={
                safeNav === 'requirements-solution-design'
                  ? requirementsInitialSection === 'matching'
                    ? 'matching'
                    : 'solution-builder'
                  : safeNav === 'requirements-rfps'
                    ? requirementsInitialSection === 'extracted'
                      ? 'extracted'
                      : 'rfps'
                    : safeNav === 'requirements-extracted'
                      ? 'extracted'
                      : safeNav === 'requirements-matching'
                        ? 'matching'
                        : safeNav === 'requirements-solution-builder' ||
                            safeNav === 'requirements-compliance'
                          ? 'solution-builder'
                          : requirementsInitialSection
              }
              hideStepper={true}
              onSelectSection={handleSelectNav}
              initialStep={requirementsStep}
              solutionPrefill={solutionPrefill}
              onClearSolutionPrefill={() => setSolutionPrefill(null)}
              onOpenDocument={(doc, page) => setPreviewDoc({ doc, page })}
              onSendSolutionToQuotation={(handoff) => {
                setPendingQuotationHandoff(handoff);
                setQuotationInitialSection('prepare');
                handleSelectNav('quotations-prepare');
              }}
              onPrepareQuotationForIntake={(intakeId) => {
                setFocusedCustomerId('');
                setFocusedIntakeId(intakeId);
                setQuotationInitialSection('prepare');
                handleSelectNav('quotations-prepare');
              }}
              onRefreshData={handleRefresh}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {(safeNav === 'quotations' ||
            safeNav === 'quotations-workspace' ||
            safeNav === 'quotations-prepare' ||
            safeNav === 'quotations-drafts' ||
            safeNav === 'quotations-official' ||
            safeNav === 'quotations-followups') && (
            <SalesQuotationsView
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              authUid={authContext.uid}
              authContext={authContext}
              branchFilter={branchFilter}
              section={
                safeNav === 'quotations-prepare'
                  ? 'prepare'
                  : safeNav === 'quotations-drafts'
                    ? 'drafts'
                    : safeNav === 'quotations-official'
                      ? 'official'
                      : safeNav === 'quotations-followups'
                        ? 'followups'
                        : quotationInitialSection
              }
              hideTabs={true}
              onSelectSection={handleSelectNav}
              handoff={pendingQuotationHandoff}
              onClearHandoff={() => setPendingQuotationHandoff(null)}
              focusedCustomerId={focusedCustomerId}
              focusedIntakeId={focusedIntakeId}
              onClearFocusedCustomer={() => setFocusedCustomerId('')}
              onClearFocusedIntake={() => setFocusedIntakeId('')}
              onOpenProductCatalog={() => {
                setProductsSubView('catalog');
                setProductsInitialSection('catalogue');
                handleSelectNav('products-catalogue');
              }}
              onOpenDocument={(doc, page) => setPreviewDoc({ doc, page })}
              onRefreshData={handleRefresh}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {(safeNav === 'inventory' ||
            safeNav === 'inventory-workspace' ||
            safeNav === 'inventory-availability' ||
            safeNav === 'inventory-warehouse' ||
            safeNav === 'inventory-risks' ||
            safeNav === 'inventory-forecast') && (
            <ForecastingInventoryView
              mode={
                safeNav === 'inventory-forecast' || inventoryInitialSection === 'forecast'
                  ? 'forecasting'
                  : inventoryInitialMode
              }
              section={
                safeNav === 'inventory-availability'
                  ? 'availability'
                  : safeNav === 'inventory-warehouse'
                    ? 'warehouse'
                    : safeNav === 'inventory-risks'
                      ? 'risks'
                      : safeNav === 'inventory-forecast'
                        ? 'forecast'
                        : inventoryInitialSection
              }
              hideTabs={true}
              onSelectSection={handleSelectNav}
              data={dataset}
              branchFilter={branchFilter}
              defaultHorizon={preferredHorizon}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {safeNav === 'service-warranty' && (
            <AssetsServiceView
              mode={serviceInitialMode}
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              branchFilter={branchFilter}
              initialSearch={focusedAssetSearch}
              onClearInitialSearch={() => setFocusedAssetSearch('')}
              onOpenCustomer360={(customerId) => {
                setFocusedCustomerId(customerId);
                setCustomerInitialMode('customers');
                handleSelectNav('customers-profile');
              }}
              onRefreshData={handleRefresh}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {(safeNav === 'insights' ||
            safeNav === 'insights-reports' ||
            safeNav === 'insights-sales' ||
            safeNav === 'insights-customers' ||
            safeNav === 'insights-products' ||
            safeNav === 'insights-inventory' ||
            safeNav === 'insights-executive') && (
            <BusinessInsightsView
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              allowedAgents={allowedAgents}
              authContext={authContext}
              branchFilter={branchFilter}
              section={
                safeNav === 'insights-sales'
                  ? 'sales'
                  : safeNav === 'insights-customers'
                    ? 'customers'
                    : safeNav === 'insights-products'
                      ? 'products'
                      : safeNav === 'insights-inventory'
                        ? 'inventory'
                        : safeNav === 'insights-executive'
                          ? 'executive'
                          : insightsInitialTab
              }
              onSelectSection={handleSelectNav}
              onNavigate={(key) => {
                if (key === 'knowledge-product-docs') {
                  setKnowledgeResourceTab('product-docs');
                  setProductsSubView('references');
                  setProductsInitialSection('documents');
                  handleSelectNav('products-documents');
                  return;
                }
                if (key === 'knowledge-requirements') {
                  setRequirementsStep('requirements');
                  setRequirementsInitialSection('rfps');
                  handleSelectNav('requirements-rfps');
                  return;
                }
                const destination: Record<string, NavigationKey> = {
                  customers: 'customers-directory',
                  products: 'products-catalogue',
                  opportunities: 'opportunities-discover',
                  solutions: 'requirements-solution-design',
                  quotations: 'quotations-official',
                  sales: 'insights-sales',
                  inventory: 'inventory-availability',
                  retention: 'customers-retention',
                  replenishment: 'customers-replenishment',
                  assets: 'service-warranty',
                  warranty: 'service-warranty',
                };
                handleSelectNav(destination[key] ?? 'home');
              }}
              onOpenAiWithPrompt={handleOpenAiWithPrompt}
            />
          )}

          {safeNav === 'assistant' && (
            <AiAssistantView
              data={dataset}
              role={activeRole}
              permissions={activePermissions}
              branchFilter={branchFilter}
              initialTab="assistant"
              initialResourceTab={knowledgeResourceTab}
              initialPrompt={aiInitialPrompt}
              workflowContext={aiWorkflowContext}
              onClearWorkflowContext={() => setAiWorkflowContext(null)}
              onClearInitialPrompt={() => setAiInitialPrompt('')}
              onRefreshData={handleRefresh}
              onBack={() => handleSelectNav(assistantReturnNav)}
              backLabel={assistantReturnTitle}
              onOpenProductsReferences={() => {
                setKnowledgeResourceTab('product-docs');
                setProductsSubView('references');
                setProductsInitialSection('documents');
                handleSelectNav('products-documents');
              }}
            />
          )}

          {safeNav === 'administration' && (
            <AdministrationLandingView
              role={activeRole}
              permissions={activePermissions}
              isSynthetic={dataset.provenance?.isSynthetic !== false}
              onOpen={handleSelectNav}
            />
          )}

          {safeNav === 'admin-integrations' && (
            <ReportsIntegrationsAdminView
              mode="integrations"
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
                  ? adminUsersInitialTab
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

      <DocumentPreviewModal
        doc={previewDoc?.doc ?? null}
        highlightPage={previewDoc?.page}
        onClose={() => setPreviewDoc(null)}
        onAskAboutDoc={(doc) => {
          setPreviewDoc(null);
          handleOpenAiWithPrompt(
            `Summarize key specifications, compatibility details, and constraints from "${doc.title}"${doc.linkedSkus?.length ? ` (SKUs: ${doc.linkedSkus.join(', ')})` : ''}.`,
          );
        }}
        onOpenInReferences={(doc) => {
          setPreviewDoc(null);
          if (doc.resourceGroup === 'customer-requirements') {
            setRequirementsStep('requirements');
            setRequirementsInitialSection('rfps');
            handleSelectNav('requirements-rfps');
          } else {
            setKnowledgeResourceTab(
              doc.resourceGroup === 'commercial-resources'
                ? 'commercial-resources'
                : 'product-docs',
            );
            setProductsSubView('references');
            setProductsInitialSection('documents');
            handleSelectNav('products-documents');
          }
        }}
      />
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
