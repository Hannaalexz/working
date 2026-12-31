import { readBrowserTheme, storeBrowserTheme } from './lib/browserTheme.ts';
import { ThemeContext, ThemePicker, type Theme } from './components/ui/ThemePicker.tsx';
import { ToastProvider, toast } from './components/ui/ToastProvider.tsx';
import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  AlertTriangle,
  Building2,
  LayoutDashboard,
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
import { LandingView } from './components/LandingView.tsx';
import {
  DepartmentSelectionModal,
  LoginView,
  SessionLoadingView,
} from './components/LoginView.tsx';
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
  SolutionCartMenu,
  type SolutionCartItem,
} from './components/SolutionCartMenu.tsx';
import {
  WorkspaceSettingsView,
  type WorkspaceSettingsTab,
} from './components/WorkspaceSettingsView.tsx';
import {
  ApiRequestError,
  auth,
  EmailAuthApiError,
  getActiveAuthToken,
  getActiveAuthUid,
  getActiveEmailSessionUser,
  logOut,
  registerWithEmailCode,
  resendEmailCode,
  sendVerificationEmailForCurrentUser,
  signInWithEmailSession,
  signInWithGoogle,
  verifyEmailCode,
  type EmailSessionUser,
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
import { getDepartmentLabel } from './lib/departments.ts';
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
  saveUserPreferences,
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
  const [theme, setTheme] = useState<Theme>(() => readBrowserTheme() ?? 'system');
  const [savingTheme, setSavingTheme] = useState(false);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      document.documentElement.dataset.theme = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme;
    };
    apply();
    if (theme === 'system') media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [emailSessionUser, setEmailSessionUser] = useState<EmailSessionUser | null>(null);
  const activeUser = emailSessionUser ?? firebaseUser;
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
  const [requirementsInitialSection, setRequirementsInitialSection] = useState<
    | 'rfps'
    | 'extracted'
    | 'matching'
    | 'solution-builder'
    | 'rfp-solutions'
    | 'tender-solutions'
    | 'rfq-solutions'
  >('rfps');
  const [opportunityInitialSection, setOpportunityInitialSection] = useState<'discover' | 'saved' | 'pipeline' | 'followups'>('discover');
  const [quotationInitialSection, setQuotationInitialSection] = useState<'overview' | 'prepare' | 'drafts' | 'official' | 'followups'>('overview');
  const [inventoryInitialSection, setInventoryInitialSection] = useState<'availability' | 'warehouse' | 'risks' | 'forecast'>('availability');
  const [adminUsersInitialTab, setAdminUsersInitialTab] = useState<'users' | 'departments' | 'roles'>('users');
  const [settingsInitialTab, setSettingsInitialTab] = useState<WorkspaceSettingsTab>('company');
  const [solutionPrefill, setSolutionPrefill] = useState<SolutionPrefillPayload | null>(null);
  const [solutionCartItems, setSolutionCartItems] = useState<SolutionCartItem[]>(() => {
    try {
      const raw = window.localStorage.getItem('amu_solution_cart_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter(
            (i): i is SolutionCartItem =>
              Boolean(i && typeof i.productId === 'string' && typeof i.quantity === 'number' && i.quantity > 0),
          )
        : [];
    } catch {
      return [];
    }
  });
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
  const [showLogin, setShowLogin] = useState<boolean>(
    () => typeof window !== 'undefined' && window.location.pathname === '/login',
  );
  useEffect(() => {
    const onPopState = () => {
      setShowLogin(window.location.pathname === '/login');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  const [authMode, setAuthMode] = useState<'signin' | 'register' | 'verify'>('signin');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [departmentInput, setDepartmentInput] = useState('');
  const [verificationEmail, setVerificationEmail] = useState('');
  const [verificationCodeInput, setVerificationCodeInput] = useState('');
  const [verificationDeliveryMode, setVerificationDeliveryMode] = useState<'smtp' | 'preview' | null>(null);
  const [verificationPreviewCode, setVerificationPreviewCode] = useState('');
  const [resendCooldownSeconds, setResendCooldownSeconds] = useState(0);
  const [authNotice, setAuthNotice] = useState('');
  const [submittingEmailAuth, setSubmittingEmailAuth] = useState(false);
  const [resendingVerification, setResendingVerification] = useState(false);
  const [verificationMessage, setVerificationMessage] = useState('');
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const pendingLoginThemeRef = useRef<Theme | null>(null);

  useEffect(() => {
    if (resendCooldownSeconds <= 0) return;
    const timer = window.setTimeout(() => {
      setResendCooldownSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldownSeconds]);

  const sessionGuardRef = useRef(createSessionSnapshotGuard());

  const clearWorkspaceState = useCallback(() => {
    setAuthContext(null);
    setDataset(EMPTY_DATASET);
    setAuthorizedBranches([]);
    setBranchFilter('');
    setPreferredHorizon(30);
    setTheme(readBrowserTheme() ?? 'system');
    setSavingTheme(false);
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
    setSolutionCartItems([]);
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

  useEffect(() => {
    try {
      if (solutionCartItems.length === 0) {
        window.localStorage.removeItem('amu_solution_cart_v1');
      } else {
        window.localStorage.setItem('amu_solution_cart_v1', JSON.stringify(solutionCartItems));
      }
    } catch {
      // Ignore storage quota/privacy errors
    }
  }, [solutionCartItems]);

  const handleToggleCartProduct = useCallback((productId: string) => {
    setSolutionCartItems((prev) =>
      prev.some((i) => i.productId === productId)
        ? prev.filter((i) => i.productId !== productId)
        : [...prev, { productId, quantity: 1 }],
    );
  }, []);

  const handleUpdateCartQty = useCallback((productId: string, delta: number) => {
    setSolutionCartItems((prev) =>
      prev
        .map((i) => (i.productId === productId ? { ...i, quantity: i.quantity + delta } : i))
        .filter((i) => i.quantity > 0),
    );
  }, []);

  const handleRemoveCartProduct = useCallback((productId: string) => {
    setSolutionCartItems((prev) => prev.filter((i) => i.productId !== productId));
  }, []);

  const handleClearCart = useCallback(() => {
    setSolutionCartItems([]);
  }, []);

  const handleBuildSolutionFromCart = useCallback(() => {
    if (solutionCartItems.length === 0) return;
    setSolutionPrefill({
      sourceType: 'cart',
      title: 'Selected products',
      productIds: solutionCartItems,
    });
    setSolutionCartItems([]);
    setRequirementsStep('solution');
    setRequirementsInitialSection('rfq-solutions');
    handleSelectNav('requirements-rfq-solutions');
  }, [solutionCartItems]);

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
            getActiveAuthUid(),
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
            getActiveAuthUid(),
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
            getActiveAuthUid(),
          )
        ) {
          setLoadingData(false);
        }
      }
    },
    [],
  );

  const verifyAndInitializeSession = useCallback(
    async (user: { uid: string; email: string | null; displayName: string | null; emailVerified: boolean }, existingSeq?: number) => {
      const seq = existingSeq ?? sessionGuardRef.current.beginAuthTransition(user.uid);
      setAuthError('');
      setAuthStatusCode(null);
      setDataError('');
      try {
        const serverContext = await fetchServerAuthContext();
        if (
          !sessionGuardRef.current.isCurrentSession(seq, user.uid, getActiveAuthUid())
        ) {
          return;
        }

        if (!serverContext.active) {
          setAuthContext(null);
          setDataset(EMPTY_DATASET);
          setAuthorizedBranches([]);
          setAuthStatusCode(403);
          setAuthError('Your account is inactive. Contact your platform administrator.');
          setAuthReady(true);
          return;
        }

        // Load optional private preferences safely (never expands permissions or branch scope)
        let effectiveInitialBranch =
          !serverContext.allowAllBranches && serverContext.allowedBranchIds.length === 1
            ? serverContext.allowedBranchIds[0]
            : '';
        const explicitLoginTheme = pendingLoginThemeRef.current;
        pendingLoginThemeRef.current = null;
        const pendingTheme = explicitLoginTheme ?? readBrowserTheme(serverContext.uid);
        const storedLoginTheme = readBrowserTheme();
        if (pendingTheme) {
          setTheme(pendingTheme);
          storeBrowserTheme(pendingTheme);
        } else if (storedLoginTheme) {
          setTheme(storedLoginTheme);
        }
        try {
          const prefs = await loadUserPreferences(serverContext.uid);
          if (prefs && sessionGuardRef.current.isCurrentSession(seq, user.uid, getActiveAuthUid())) {
            if (explicitLoginTheme && prefs.theme !== explicitLoginTheme) {
              // Persist an explicit sign-in page toggle into the user's account preferences.
              void saveUserPreferences(serverContext.uid, {
                theme: explicitLoginTheme,
                preferredBranchId: prefs.preferredBranchId,
                defaultHorizonDays: prefs.defaultHorizonDays,
              })
                .then(() => storeBrowserTheme(null, serverContext.uid))
                .catch(() => storeBrowserTheme(explicitLoginTheme, serverContext.uid));
            } else if (!pendingTheme && prefs.theme) {
              setTheme(prefs.theme);
              storeBrowserTheme(prefs.theme);
            }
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
          !sessionGuardRef.current.isCurrentSession(seq, user.uid, getActiveAuthUid())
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
          !sessionGuardRef.current.isCurrentSession(seq, user.uid, getActiveAuthUid())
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
      // Preserve active in-memory email session when Firebase reports no Google user.
      if (!user && getActiveEmailSessionUser()) {
        setFirebaseUser(null);
        setAuthReady(true);
        return;
      }
      const seq = sessionGuardRef.current.beginAuthTransition(user?.uid ?? null);
      // Always clear previous user's sensitive state on sign-out or account switch
      clearWorkspaceState();
      setActiveNav('home');
      setEmailSessionUser(null);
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
          `Sign-in is unavailable because "${window.location.hostname}" is not in Firebase Authentication → Authorized domains.`,
        );
      } else if (code === 'auth/operation-not-allowed') {
        setAuthError('Google sign-in is unavailable. Use your work email and password instead.');
      } else if (code === 'auth/popup-closed-by-user') {
        setAuthError('Google sign-in window was closed before completing authentication.');
      } else if (code === 'auth/too-many-requests') {
        setAuthError('Too many sign-in attempts. Please wait a moment before trying again.');
      } else {
        setAuthError('Google sign-in was interrupted. Please try again.');
      }
    }
  }

  async function handleEmailAuthSubmit(event: React.FormEvent) {
    event.preventDefault();
    setAuthError('');
    setAuthNotice('');
    setAuthStatusCode(null);
    const trimmedEmail = emailInput.trim().toLowerCase();
    if (!trimmedEmail || !passwordInput) {
      setAuthError('Enter both your work email address and password.');
      return;
    }
    if (authMode === 'register') {
      if (!departmentInput) {
        setAuthError('Please select your department group before creating your account.');
        return;
      }
      if (passwordInput.length < 8) {
        setAuthError('Password must be at least 8 characters long.');
        return;
      }
    }
    setSubmittingEmailAuth(true);
    try {
      if (authMode === 'register') {
        const res = await registerWithEmailCode({
          email: trimmedEmail,
          password: passwordInput,
          displayName: nameInput.trim() || undefined,
          departmentId: departmentInput,
        });
        setVerificationEmail(res.email);
        setVerificationCodeInput('');
        setVerificationDeliveryMode(res.deliveryMode);
        setVerificationPreviewCode(res.previewCode || '');
        setResendCooldownSeconds(res.cooldownSeconds || 45);
        setPasswordInput('');
        setAuthMode('verify');
        setAuthNotice(
          res.deliveryMode === 'smtp'
            ? 'Verification code sent to your inbox. Enter the 6-digit code below.'
            : 'Verification code generated. Complete verification below to activate your account.',
        );
        toast.success(
          res.deliveryMode === 'smtp'
            ? `Verification code sent to ${res.email}`
            : 'Verification code ready — enter it below to finish signing up.',
        );
      } else {
        const session = await signInWithEmailSession(trimmedEmail, passwordInput);
        setPasswordInput('');
        setVerificationPreviewCode('');
        setVerificationDeliveryMode(null);
        setAuthNotice('');
        const emailUser: EmailSessionUser = { ...session.user, provider: 'email' };
        const seq = sessionGuardRef.current.beginAuthTransition(emailUser.uid);
        clearWorkspaceState();
        setActiveNav('home');
        setFirebaseUser(null);
        setEmailSessionUser(emailUser);
        setAuthReady(false);
        await verifyAndInitializeSession(emailUser, seq);
      }
    } catch (err) {
      if (err instanceof EmailAuthApiError) {
        if (err.code === 'EMAIL_NOT_VERIFIED') {
          setVerificationEmail(err.email || trimmedEmail);
          setVerificationCodeInput('');
          setVerificationDeliveryMode(null);
          setVerificationPreviewCode('');
          setAuthMode('verify');
          setAuthNotice('Your email is not verified yet. Enter your 6-digit code or click Resend code.');
          return;
        }
        setAuthError(err.message);
        return;
      }
      setAuthError('We could not complete your request. Check your connection and try again.');
    } finally {
      setSubmittingEmailAuth(false);
    }
  }

  async function handleVerifyCodeSubmit(event: React.FormEvent) {
    event.preventDefault();
    setAuthError('');
    setAuthNotice('');
    const targetEmail = (verificationEmail || emailInput).trim().toLowerCase();
    const cleanCode = verificationCodeInput.replace(/\D/g, '');
    if (cleanCode.length !== 6) {
      setAuthError('Enter the 6-digit verification code.');
      return;
    }
    setSubmittingEmailAuth(true);
    try {
      const session = await verifyEmailCode(targetEmail, cleanCode);
      setVerificationCodeInput('');
      setVerificationPreviewCode('');
      setVerificationDeliveryMode(null);
      setPasswordInput('');
      setAuthMode('signin');
      const emailUser: EmailSessionUser = { ...session.user, provider: 'email' };
      const seq = sessionGuardRef.current.beginAuthTransition(emailUser.uid);
      clearWorkspaceState();
      setActiveNav('home');
      setFirebaseUser(null);
      setEmailSessionUser(emailUser);
      setAuthReady(false);
      toast.success('Email verified! Welcome to your workspace.');
      await verifyAndInitializeSession(emailUser, seq);
    } catch (err) {
      if (err instanceof EmailAuthApiError) {
        setAuthError(err.message);
      } else {
        setAuthError('Could not verify your code right now. Please try again.');
      }
    } finally {
      setSubmittingEmailAuth(false);
    }
  }

  async function handleResendEmailCode() {
    const targetEmail = (verificationEmail || emailInput).trim().toLowerCase();
    if (!targetEmail) {
      setAuthError('Enter your email address first.');
      return;
    }
    setAuthError('');
    setAuthNotice('');
    setResendingVerification(true);
    try {
      const res = await resendEmailCode(targetEmail);
      setVerificationDeliveryMode(res.deliveryMode);
      setVerificationPreviewCode(res.previewCode || '');
      setResendCooldownSeconds(res.cooldownSeconds || 45);
      setVerificationCodeInput('');
      setAuthNotice(
        res.deliveryMode === 'smtp'
          ? 'A new 6-digit verification code has been sent to your email.'
          : 'A new verification code has been generated below.',
      );
      toast.info(
        res.deliveryMode === 'smtp'
          ? `New verification code sent to ${res.email}`
          : 'A fresh verification code is ready below.',
      );
    } catch (err) {
      if (err instanceof EmailAuthApiError) {
        setAuthError(err.message);
      } else {
        setAuthError('Could not resend verification code right now.');
      }
    } finally {
      setResendingVerification(false);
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
    if (!activeUser) return;
    setVerificationMessage('');
    if (firebaseUser && (!firebaseUser.emailVerified || authStatusCode === 403)) {
      try {
        await firebaseUser.reload();
        await firebaseUser.getIdToken(true);
      } catch {
        // Proceed to server verification so the user gets an accurate status message
      }
    }
    const refreshedUser = emailSessionUser ?? auth.currentUser ?? firebaseUser;
    if (!refreshedUser) return;
    if (!emailSessionUser && auth.currentUser) {
      setFirebaseUser(auth.currentUser);
    }
    await verifyAndInitializeSession(refreshedUser);
  }

  async function handleSignOut() {
    sessionGuardRef.current.beginAuthTransition(null);
    clearWorkspaceState();
    setEmailSessionUser(null);
    setFirebaseUser(null);
    setActiveNav('home');
    setProfileMenuOpen(false);
    setVerificationPreviewCode('');
    setVerificationDeliveryMode(null);
    setAuthNotice('');
    setShowLogin(false);
    if (typeof window !== 'undefined' && window.location.pathname === '/login') {
      window.history.replaceState(null, '', '/');
    }
    try {
      await logOut();
    } catch {
      // Local workspace state is already cleared cleanly even if Firebase sign-out fails offline
    }
  }

  async function handleRefresh() {
    if (!activeUser) return;
    const seq = sessionGuardRef.current.currentSessionSeq();
    if (!authContext) {
      await verifyAndInitializeSession(activeUser);
      return;
    }
    await loadDataForContext(authContext, branchFilter || undefined, seq);
  }

  useEffect(() => {
    const onDepartmentsUpdated = () => {
      if (!authContext) return;
      void loadDataForContext(
        authContext,
        branchFilter || undefined,
        sessionGuardRef.current.currentSessionSeq(),
      );
    };
    window.addEventListener('si:departments-updated', onDepartmentsUpdated);
    return () => window.removeEventListener('si:departments-updated', onDepartmentsUpdated);
  }, [authContext, branchFilter, loadDataForContext]);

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
      case 'requirements-rfp-solutions':
        setRequirementsStep('solution');
        setRequirementsInitialSection('rfp-solutions');
        break;
      case 'requirements-tender-solutions':
        setRequirementsStep('solution');
        setRequirementsInitialSection('tender-solutions');
        break;
      case 'solution-builder':
      case 'requirements-rfq-solutions':
      case 'requirements-solution-design':
      case 'requirements-solution-builder':
      case 'requirements-compliance':
        setRequirementsStep('solution');
        setRequirementsInitialSection('rfq-solutions');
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
      case 'insights-reports':
      case 'executive-reports':
        setInsightsInitialTab('reports');
        break;
      case 'executive':
      case 'executive-overview':
      case 'insights':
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
    return <SessionLoadingView />;
  }

  if (!activeUser) {
    if (!showLogin) {
      return (
        <LandingView
          theme={theme}
          onThemeChange={(next) => {
            pendingLoginThemeRef.current = next;
            setTheme(next);
            storeBrowserTheme(next);
          }}
          onSignIn={() => {
            setAuthMode('signin');
            setAuthError('');
            setAuthNotice('');
            setShowLogin(true);
            if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
              window.history.pushState(null, '', '/login');
            }
          }}
          onGetStarted={() => {
            setAuthMode('register');
            setAuthError('');
            setAuthNotice('');
            setShowLogin(true);
            if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
              window.history.pushState(null, '', '/login');
            }
          }}
        />
      );
    }
    return (
      <LoginView
        theme={theme}
        onThemeChange={(next) => {
          pendingLoginThemeRef.current = next;
          setTheme(next);
          storeBrowserTheme(next);
        }}
        onBackToHome={() => {
          setShowLogin(false);
          if (typeof window !== 'undefined' && window.location.pathname !== '/') {
            window.history.pushState(null, '', '/');
          }
        }}
        authMode={authMode}
        onChangeAuthMode={(mode) => {
          setAuthMode(mode);
          setAuthError('');
          setAuthNotice('');
          if (mode !== 'verify') {
            setVerificationPreviewCode('');
            setVerificationDeliveryMode(null);
          }
        }}
        nameInput={nameInput}
        onChangeName={setNameInput}
        emailInput={emailInput}
        onChangeEmail={setEmailInput}
        passwordInput={passwordInput}
        onChangePassword={setPasswordInput}
        departmentId={departmentInput}
        onChangeDepartment={setDepartmentInput}
        verificationEmail={verificationEmail}
        verificationCode={verificationCodeInput}
        onChangeVerificationCode={setVerificationCodeInput}
        verificationDeliveryMode={verificationDeliveryMode}
        verificationPreviewCode={verificationPreviewCode}
        resendCooldownSeconds={resendCooldownSeconds}
        resendingCode={resendingVerification}
        onResendCode={handleResendEmailCode}
        onVerifyCodeSubmit={handleVerifyCodeSubmit}
        authError={authError}
        authNotice={authNotice}
        submittingEmailAuth={submittingEmailAuth}
        onGoogleSignIn={handleSignIn}
        onEmailAuthSubmit={handleEmailAuthSubmit}
      />
    );
  }

  if (!authContext) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-xl border border-line bg-surface p-6 space-y-4 shadow-sm">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-ink">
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
            {authStatusCode === 403 && !activeUser.emailVerified && firebaseUser && (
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
              className="px-3 py-1.5 text-xs font-medium text-[#2162b3] bg-surface border border-[#bdd9f7] hover:bg-[#e6f1fc] rounded-md"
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

  if (!authContext.allowAllBranches && !authContext.departmentSelected) {
    return (
      <DepartmentSelectionModal
        userEmail={authContext.email || activeUser.email || ''}
        onSignOut={handleSignOut}
        onSelect={async (selectedDeptId) => {
          const currentUser = emailSessionUser ?? auth.currentUser;
          if (!currentUser) throw new Error('Please sign in again.');
          const token = await getActiveAuthToken();
          const res = await fetch('/api/auth/register-department', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              departmentId: selectedDeptId,
              displayName: authContext.displayName || currentUser.displayName || undefined,
            }),
          });
          const body = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(
              typeof body?.error === 'string'
                ? body.error
                : 'Could not save your department group.',
            );
          }
          await verifyAndInitializeSession(currentUser);
        }}
      />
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
  async function changeTheme(next: Theme) {
    pendingLoginThemeRef.current = null;
    setTheme(next);
    storeBrowserTheme(next);
    if (!authContext) return;
    const { uid } = authContext;
    storeBrowserTheme(next, uid);
    if (savingTheme) return;
    const seq = sessionGuardRef.current.currentSessionSeq();
    const current = () => sessionGuardRef.current.isCurrentSession(seq, uid, getActiveAuthUid());
    setSavingTheme(true);
    try {
      // The preferences endpoint replaces the whole record. Keep other defaults intact.
      const prefs = await loadUserPreferences(uid);
      if (!current()) return;
      const saved = await saveUserPreferences(uid, {
        theme: next,
        preferredBranchId: prefs?.preferredBranchId,
        defaultHorizonDays: prefs?.defaultHorizonDays,
      });
      if (current()) storeBrowserTheme(saved.theme === next ? null : next, uid);
    } catch {
      if (current()) storeBrowserTheme(next, uid);
    } finally {
      if (current()) setSavingTheme(false);
    }
  }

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
        {visibleNavigation
          .filter((item) => item.key !== 'assistant')
          .map((item) => {
          const Icon = item.icon;
          const isParentActive = activePrimaryNav === item.key;
          const isDirectActive = safeNav === item.key;
          const children = item.children ?? [];
          const hasChildren = children.length > 0;
          const isExpanded = hasChildren && (expandedMenus.has(item.key) || isParentActive);

          return (
            <div key={item.key}>
              <div
                className={`flex w-full items-center rounded-lg transition-colors ${
                  compactSidebar ? 'justify-center' : ''
                } ${
                  isDirectActive
                    ? 'bg-brand text-white'
                    : isParentActive
                      ? 'bg-white/8 text-white'
                      : 'text-[#c4cbe2] hover:bg-white/6 hover:text-white'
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
                      isDirectActive ? 'text-white' : isParentActive ? 'text-white/90' : 'text-[#9ba8cc]'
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
                    className="mr-1 rounded-md p-1 text-[#9ba8cc] transition-colors hover:bg-white/10 hover:text-white"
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
                  className="ml-4 mt-1 mb-1.5 space-y-0.5 border-l border-white/12 pl-2.5"
                >
                  {children.map((child) => {
                    const ChildIcon = child.icon;
                    const childActive =
                      safeNav === child.key ||
                      (safeNav === 'customers' && child.key === 'customers-directory') ||
                      (safeNav === 'requirements-solutions' && child.key === 'requirements-rfps');
                    return (
                      <button
                        key={child.key}
                        type="button"
                        aria-current={childActive ? 'page' : undefined}
                        title={child.title}
                        onClick={() => handleSelectNav(child.key)}
                        className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] leading-snug transition-colors ${
                          childActive
                            ? 'bg-brand font-semibold text-white'
                            : 'font-medium text-[#b8c3de] hover:bg-white/6 hover:text-white'
                        }`}
                      >
                        <ChildIcon
                          className={`h-3.5 w-3.5 shrink-0 ${
                            childActive ? 'text-white' : 'text-[#94a3c8]'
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
        <p className="mx-2 mt-3 rounded-lg border border-dashed border-white/20 bg-white/5 px-2.5 py-2 text-[11px] leading-snug text-white/75">
          No workspaces assigned to {activeGroupLabel}.
        </p>
      )}
    </nav>
  );

  return (
    <div key={authContext.uid} className="flex h-full w-full overflow-hidden bg-canvas">
      {/* Desktop navigation */}
      <aside
        className={`amu-sidebar hidden shrink-0 flex-col border-r border-white/6 text-white transition-[width] duration-150 lg:flex ${
          sidebarCollapsed ? 'w-16' : 'w-[238px]'
        }`}
      >
        <div className={`flex h-16 items-center border-b border-white/10 ${sidebarCollapsed ? 'justify-between px-1.5' : 'gap-2.5 px-3.5'}`}>
          <div className={`flex shrink-0 items-center justify-center rounded-lg bg-white ${sidebarCollapsed ? 'h-8 w-8 p-1' : 'px-1.5 py-1'}`}>
            <img
              src="/assets/logo/ALTA%20logo%20Main%20color.png"
              alt="ALTA Computec"
              className={sidebarCollapsed ? 'h-full w-full object-contain' : 'h-6 w-auto object-contain'}
            />
          </div>
          {!sidebarCollapsed && (
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold tracking-tight text-white">
                Sales Intelligence
              </div>
            </div>
          )}
          <button
            type="button"
            aria-label={sidebarCollapsed ? 'Expand desktop navigation' : 'Collapse desktop navigation'}
            title={sidebarCollapsed ? 'Expand navigation' : 'Collapse navigation'}
            onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
            className="hidden rounded-md p-1 text-[#9ba8cc] hover:bg-white/10 hover:text-white lg:inline-flex"
          >
            {sidebarCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        </div>

        {renderNavSections()}

        <div className={`border-t border-white/10 text-xs ${sidebarCollapsed ? 'p-2.5 text-center' : 'space-y-0.5 px-4 py-3.5'}`}>
          {sidebarCollapsed ? (
            <UserRound
              className="mx-auto h-4 w-4 text-white/80"
              aria-label={`${authContext.displayName || activeUser.email}, ${activeRole}`}
            />
          ) : (
            <>
              <div className="truncate font-medium text-white">
                {authContext.displayName || activeUser.email}
              </div>
              <div className="truncate text-[11px] text-[#b8c3de]">{activeGroupLabel}</div>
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
                <div className="flex shrink-0 items-center justify-center rounded-lg bg-white px-2 py-1">
                  <img
                    src="/assets/logo/ALTA%20logo%20Main%20color.png"
                    alt="ALTA Computec"
                    className="h-6 w-auto object-contain"
                  />
                </div>
                <span className="text-[14px] font-bold tracking-tight text-white">Sales Intelligence</span>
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
        <header className="amu-topbar relative z-20 flex h-16 shrink-0 items-center justify-between gap-1 border-b border-line bg-surface px-2 sm:gap-3 sm:px-5 xl:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg p-1.5 text-copy hover:bg-mist lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-sm">
              <LayoutDashboard aria-hidden="true" className="hidden h-4 w-4 shrink-0 text-brand lg:block" />
              {activePrimaryNav !== 'home' && (
                <>
                  <button
                    type="button"
                    onClick={() => handleSelectNav(activePrimaryNav)}
                    className={isOnSubmenu ? 'hidden truncate text-muted hover:text-brand sm:inline' : 'truncate font-semibold text-ink hover:text-brand'}
                  >
                    {activePrimaryTitle}
                  </button>
                  {isOnSubmenu && <span className="hidden text-edge sm:inline">/</span>}
                </>
              )}
              {(!isOnSubmenu && activePrimaryNav !== 'home') ? null : (
                <span className="truncate font-semibold text-ink">
                  {safeNav === 'assistant' ? 'Sales Assistant' : activeNavTitle}
                </span>
              )}
              {dataset.provenance?.isSynthetic !== false && (
                <span className="hidden shrink-0 items-center gap-1.5 rounded-full bg-warning-soft px-2.5 py-1 text-[10px] font-semibold text-warning md:inline-flex">
                  <span className="h-1.5 w-1.5 rounded-full bg-current" /> Sample data
                </span>
              )}
            </div>
          </div>

          <div className="amu-tools flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            {safeNav === 'assistant' ? (
              <button
                type="button"
                onClick={() => handleSelectNav(assistantReturnNav)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-copy transition-colors hover:bg-mist whitespace-nowrap"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Back</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleOpenAiWithPrompt('I need help with a business decision. Ask one clarifying question if needed, then use relevant authorized department data and explain any gaps.')}
                aria-label="Ask Sales Assistant"
                className="amu-ask inline-flex h-10 items-center gap-2 rounded-lg bg-brand px-2 sm:px-3.5 text-xs font-semibold text-white transition-colors hover:bg-brand-dark whitespace-nowrap"
              >
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Ask AI</span>
                <span className="sm:hidden">Ask</span>
              </button>
            )}
            <div className="relative hidden items-center sm:flex">
              <Building2 aria-hidden="true" className="pointer-events-none absolute left-3 h-4 w-4 text-brand" />
              <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2 h-4 w-4 text-muted" />
              <select
                value={branchFilter}
                disabled={singleBranchLocked}
                onChange={(e) => void handleBranchFilterChange(e.target.value)}
                aria-label="Filter by Department Group"
                className="h-10 max-w-60 appearance-none rounded-lg border border-line bg-wash pl-9 pr-7 text-xs font-semibold text-copy transition-colors hover:border-edge disabled:opacity-80"
              >
                {authContext.allowAllBranches && <option value="">All Departments</option>}
                {!authContext.allowAllBranches && authContext.allowedBranchIds.length > 1 && (
                  <option value="">All My Departments</option>
                )}
                {branchOptions.length > 0 ? (
                  branchOptions.map((b) => (
                    <option key={b.id} value={b.id}>
                      {getDepartmentLabel(b.id, b.name)}
                    </option>
                  ))
                ) : (
                  <option value={authContext.branchId}>{getDepartmentLabel(authContext.branchId)}</option>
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

            <SolutionCartMenu
              items={solutionCartItems}
              products={dataset.products}
              onUpdateQty={handleUpdateCartQty}
              onRemoveItem={handleRemoveCartProduct}
              onClear={handleClearCart}
              onBuildSolution={handleBuildSolutionFromCart}
              onBrowseCatalogue={() => {
                setProductsInitialSection('catalogue');
                setProductsSubView('catalog');
                handleSelectNav('products-catalogue');
              }}
            />

            <button
              type="button"
              onClick={handleRefresh}
              disabled={loadingData}
              aria-label="Refresh"
              title="Refresh"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-surface text-muted sm:h-10 sm:w-10 transition-colors hover:bg-mist hover:text-ink disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingData ? 'animate-spin' : ''}`} />
            </button>

            <div className="relative" ref={profileMenuRef}>
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={profileMenuOpen}
                aria-label="Open account menu"
                onClick={() => setProfileMenuOpen((open) => !open)}
                className="inline-flex max-w-52 items-center gap-2 rounded-xl p-1 text-left text-xs font-medium text-ink transition-colors hover:bg-mist aria-expanded:bg-mist"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-[11px] font-bold text-brand-dark ring-1 ring-brand-line">
                  {(authContext.displayName || activeUser.email || 'U').trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase()}
                </span>
                <span className="hidden min-w-0 xl:block">
                  <span className="block truncate font-semibold">{authContext.displayName || activeUser.email}</span>
                  <span className="block truncate text-[10px] text-muted">{activeGroupLabel}</span>
                </span>
                <ChevronDown className="hidden h-3.5 w-3.5 shrink-0 text-quiet sm:block" />
              </button>
              {profileMenuOpen && (
                <div
                  role="menu"
                  aria-label="Account and session"
                  className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-1.5rem)] rounded-xl border border-line bg-surface p-3 shadow-lg"
                >
                  <div className="border-b border-line pb-2.5">
                    <div className="truncate text-sm font-semibold text-ink">
                      {authContext.displayName || activeUser.email}
                    </div>
                    <div className="mt-0.5 break-all text-xs text-muted">{authContext.email}</div>
                    <div className="mt-1.5 text-[11px] text-muted">{activeGroupLabel}</div>
                  </div>
                  <div className="border-b border-line py-3">
                    <ThemePicker value={theme} onChange={changeTheme} disabled={savingTheme} />
                  </div>
                  <div className="py-2 sm:hidden">
                    <label className="block text-[11px] font-medium text-muted" htmlFor="mobile-branch-filter">
                      Department group
                    </label>
                    <select
                      id="mobile-branch-filter"
                      value={branchFilter}
                      disabled={singleBranchLocked}
                      onChange={(event) => void handleBranchFilterChange(event.target.value)}
                      className="mt-1 w-full rounded-lg border border-edge bg-surface px-2 py-2 text-xs text-ink disabled:opacity-70"
                    >
                      {authContext.allowAllBranches && <option value="">All Departments</option>}
                      {!authContext.allowAllBranches && authContext.allowedBranchIds.length > 1 && (
                        <option value="">All My Departments</option>
                      )}
                      {branchOptions.map((branch) => (
                        <option key={branch.id} value={branch.id}>
                          {getDepartmentLabel(branch.id, branch.name)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleSignOut()}
                    className="mt-1.5 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs font-medium text-copy hover:bg-mist hover:text-ink"
                  >
                    <LogOut className="h-4 w-4" />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <ThemeContext.Provider value={theme}>
        <main className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden bg-canvas">
          <div className="mx-auto w-full space-y-4 p-3 sm:p-5 xl:px-6">
          {loadingData && !dataset.provenance && (
            <div className="rounded-xl border border-line bg-surface px-4 py-3 text-xs font-medium text-muted">
              Loading workspace…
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
                  sourceType: customer.autoPrepareWithAi ? 'text-request' : 'customer',
                  allowQuotation: true,
                  autoPrepareWithAi: Boolean(customer.autoPrepareWithAi),
                  title: customer.title || `Solution for ${customer.name}`,
                  organization: customer.name,
                  customerId: customer.id,
                  productSku: customer.productSku,
                  notes: customer.notes,
                });
                setRequirementsStep('solution');
                setRequirementsInitialSection('rfq-solutions');
                handleSelectNav('requirements-rfq-solutions');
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
                  sourceType: 'product',
                  title: `${product.name} solution`,
                  productId: product.id,
                  notes: `Starting from SKU ${product.sku}.`,
                });
                setRequirementsStep('solution');
                setRequirementsInitialSection('rfq-solutions');
                handleSelectNav('requirements-rfq-solutions');
              }}
              solutionCartItems={solutionCartItems}
              onToggleCartProduct={handleToggleCartProduct}
              onClearCart={handleClearCart}
              onStartSolutionWithProducts={(items) => {
                setSolutionPrefill({
                  sourceType: 'cart',
                  title: 'Selected products',
                  productIds: items,
                });
                setSolutionCartItems([]);
                setRequirementsStep('solution');
                setRequirementsInitialSection('rfq-solutions');
                handleSelectNav('requirements-rfq-solutions');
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
              onOpenSettings={(tab) => {
                setSettingsInitialTab(tab ?? 'websites');
                handleSelectNav('settings');
              }}
              onStartRequirements={(payload) => {
                setSolutionPrefill({
                  sourceType: payload.sourceType ?? 'tender',
                  opportunityId: payload.opportunityId,
                  allowQuotation: payload.allowQuotation ?? false,
                  autoPrepareWithAi: payload.autoPrepareWithAi,
                  attachedSolution: payload.attachedSolution,
                  title: payload.title,
                  organization: payload.organization,
                  customerId: payload.customerId,
                  reference: payload.reference,
                  deadline: payload.deadline,
                  category: payload.category,
                  notes: payload.notes,
                  productSku: payload.productSku,
                  productIds: payload.productIds,
                });
                setRequirementsStep('solution');
                setRequirementsInitialSection('tender-solutions');
                handleSelectNav('requirements-tender-solutions');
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
            safeNav === 'requirements-rfp-solutions' ||
            safeNav === 'requirements-tender-solutions' ||
            safeNav === 'requirements-rfq-solutions' ||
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
                safeNav === 'requirements-rfp-solutions'
                  ? 'rfp-solutions'
                  : safeNav === 'requirements-tender-solutions'
                    ? 'tender-solutions'
                    : safeNav === 'requirements-rfq-solutions'
                      ? 'rfq-solutions'
                      : safeNav === 'requirements-solution-design'
                        ? requirementsInitialSection === 'matching'
                          ? 'matching'
                          : 'rfq-solutions'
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
                                ? 'rfq-solutions'
                                : requirementsInitialSection
              }
              hideStepper={true}
              onSelectSection={handleSelectNav}
              initialStep={requirementsStep}
              solutionPrefill={solutionPrefill}
              onClearSolutionPrefill={() => setSolutionPrefill(null)}
              onLaunchSolutionWithPrefill={(payload) => {
                setSolutionPrefill(payload);
                setRequirementsStep('solution');
                const targetNav =
                  payload.sourceType === 'tender' || payload.sourceType === 'opportunity'
                    ? 'requirements-tender-solutions'
                    : payload.sourceType === 'rfp'
                      ? 'requirements-rfp-solutions'
                      : 'requirements-rfq-solutions';
                const targetSection =
                  payload.sourceType === 'tender' || payload.sourceType === 'opportunity'
                    ? 'tender-solutions'
                    : payload.sourceType === 'rfp'
                      ? 'rfp-solutions'
                      : 'rfq-solutions';
                setRequirementsInitialSection(targetSection);
                handleSelectNav(targetNav);
              }}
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
              canManageInventory={
                Boolean(activePermissions.manageInventory) &&
                (!allowedAgents || allowedAgents.includes('inventory'))
              }
              onRefreshData={handleRefresh}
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
              onBackToCustomers={() => handleSelectNav('customers-directory')}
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
                  solutions: 'requirements-rfq-solutions',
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
              onBuildSolutionFromChat={(payload) => {
                const isRfp = payload.documentCategory === 'Customer RFP';
                setSolutionPrefill({
                  sourceType: isRfp ? 'rfp' : 'text-request',
                  allowQuotation: !isRfp,
                  autoPrepareWithAi: true,
                  title: payload.title,
                  notes: payload.notes,
                  sourceDocumentIds: payload.sourceDocumentIds,
                  requirements: payload.requirements?.map((r) => ({
                    ...r,
                    category: r.category as import('./engines/productIntelligence.ts').SolutionRequirementEntry['category'],
                  })),
                });
                setRequirementsStep('solution');
                const targetNav = isRfp ? 'requirements-rfp-solutions' : 'requirements-rfq-solutions';
                setRequirementsInitialSection(isRfp ? 'rfp-solutions' : 'rfq-solutions');
                handleSelectNav(targetNav);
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

          {safeNav === 'settings' && (
            <WorkspaceSettingsView
              data={dataset}
              authContext={authContext}
              initialTab={settingsInitialTab}
              onThemeChange={(next) => { void changeTheme(next); }}
              onPreferencesUpdated={(prefs: UserWorkspacePreferences) => {
                if (prefs.theme) {
                  storeBrowserTheme(null, authContext.uid);
                  storeBrowserTheme(prefs.theme);
                  setTheme(prefs.theme);
                }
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
              onThemeChange={(next) => { void changeTheme(next); }}
              onOpenDepartments={() => {
                setAdminUsersInitialTab('departments');
                handleSelectNav('admin-users');
              }}
              onPreferencesUpdated={(prefs: UserWorkspacePreferences) => {
                if (prefs.theme) {
                  storeBrowserTheme(null, authContext.uid);
                  storeBrowserTheme(prefs.theme);
                  setTheme(prefs.theme);
                }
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
        </ThemeContext.Provider>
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
      <ToastProvider>
        <AmuWorkspace />
      </ToastProvider>
    </ErrorBoundary>
  );
}
