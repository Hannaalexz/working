import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  LockKeyhole,
  Mail,
  Moon,
  Sun,
  UserRound,
  Eye,
  EyeOff,
  Loader2,
} from 'lucide-react';
import { DEPARTMENT_GROUPS, type DepartmentDefinition } from '../lib/departments.ts';
import type { Theme } from './ui/ThemePicker.tsx';
import './login.css';

function useLiveActiveDepartments(): readonly DepartmentDefinition[] {
  const [departments, setDepartments] = useState<readonly DepartmentDefinition[]>(DEPARTMENT_GROUPS);

  useEffect(() => {
    let active = true;
    fetch('/api/departments')
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { departments?: DepartmentDefinition[] } | null) => {
        if (!active || !payload || !Array.isArray(payload.departments) || payload.departments.length === 0) {
          return;
        }
        setDepartments(payload.departments);
      })
      .catch(() => {
        // Keep seeded fallback list if endpoint is temporarily unreachable
      });
    return () => {
      active = false;
    };
  }, []);

  return departments;
}

interface LoginViewProps {
  theme: Theme;
  onThemeChange: (value: 'light' | 'dark') => void;
  onBackToHome?: () => void;
  authMode: 'signin' | 'register' | 'verify';
  onChangeAuthMode: (mode: 'signin' | 'register' | 'verify') => void;
  nameInput: string;
  onChangeName: (value: string) => void;
  emailInput: string;
  onChangeEmail: (value: string) => void;
  passwordInput: string;
  onChangePassword: (value: string) => void;
  departmentId: string;
  onChangeDepartment: (value: string) => void;
  verificationEmail: string;
  verificationCode: string;
  onChangeVerificationCode: (value: string) => void;
  verificationDeliveryMode: 'smtp' | 'preview' | null;
  verificationPreviewCode: string;
  resendCooldownSeconds: number;
  resendingCode: boolean;
  onResendCode: () => void | Promise<void>;
  onVerifyCodeSubmit: (event: React.FormEvent) => void | Promise<void>;
  authError: string;
  authNotice: string;
  submittingEmailAuth: boolean;
  onGoogleSignIn: () => void | Promise<void>;
  onEmailAuthSubmit: (event: React.FormEvent) => void | Promise<void>;
}

const GoogleLogo: React.FC = () => (
  <svg className="h-4.5 w-4.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
    />
    <path
      fill="#34A853"
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
    />
    <path
      fill="#FBBC05"
      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
    />
    <path
      fill="#EA4335"
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
    />
  </svg>
);

export const SessionLoadingView: React.FC = () => (
  <div className="flex min-h-screen items-center justify-center bg-surface px-6">
    <div className="flex items-center gap-3 text-sm font-medium text-ink">
      <Loader2 className="h-4 w-4 animate-spin text-brand" aria-hidden="true" />
      <span>Opening your workspace...</span>
    </div>
  </div>
);

export const LoginView: React.FC<LoginViewProps> = ({
  theme,
  onThemeChange,
  onBackToHome,
  authMode,
  onChangeAuthMode,
  nameInput,
  onChangeName,
  emailInput,
  onChangeEmail,
  passwordInput,
  onChangePassword,
  departmentId,
  onChangeDepartment,
  verificationEmail,
  verificationCode,
  onChangeVerificationCode,
  verificationDeliveryMode,
  verificationPreviewCode,
  resendCooldownSeconds,
  resendingCode,
  onResendCode,
  onVerifyCodeSubmit,
  authError,
  authNotice,
  submittingEmailAuth,
  onGoogleSignIn,
  onEmailAuthSubmit,
}) => {
  const [showPassword, setShowPassword] = useState(false);
  const [googlePending, setGooglePending] = useState(false);
  const departments = useLiveActiveDepartments();

  const isRegister = authMode === 'register';
  const isVerify = authMode === 'verify';

  const handleGoogleClick = async () => {
    if (googlePending) return;
    setGooglePending(true);
    try {
      await onGoogleSignIn();
    } finally {
      setGooglePending(false);
    }
  };

  const busy = submittingEmailAuth || googlePending || resendingCode;
  const toggleTheme = () => {
    const dark = theme === 'system' ? window.matchMedia('(prefers-color-scheme: dark)').matches : theme === 'dark';
    onThemeChange(dark ? 'light' : 'dark');
  };

  return (
    <div className="amu-login">
      <aside className="amu-login-art" aria-label="Sales Intelligence">
        <div className="amu-login-grid" aria-hidden="true" />
        <svg
          className="amu-login-orbits"
          viewBox="0 0 720 900"
          fill="none"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
        >
          <circle cx="675" cy="435" r="390" stroke="currentColor" strokeOpacity="0.06" strokeWidth="1" />
          <circle cx="675" cy="435" r="265" stroke="currentColor" strokeOpacity="0.08" strokeWidth="1" />
          <circle cx="675" cy="435" r="145" stroke="currentColor" strokeOpacity="0.05" strokeWidth="1" />
          <circle cx="628" cy="216" r="10" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.5" />
          <circle cx="602" cy="524" r="5" fill="#2bd4b2" fillOpacity="0.9" />
        </svg>
        <div className="amu-login-orb a" aria-hidden="true" />
        <div className="amu-login-orb b" aria-hidden="true" />

        <div className="amu-login-art-top">
          {onBackToHome ? (
            <button
              type="button"
              onClick={onBackToHome}
              title="Back to landing page"
              className="amu-login-brand-btn"
            >
              <Brand showSubtitle />
            </button>
          ) : (
            <Brand showSubtitle />
          )}

          <div className="amu-login-kicker">
            <span className="amu-login-kicker-mark" aria-hidden="true" />
            <span>Your sales team, in sync</span>
          </div>

          <div className="amu-login-hero">
            <h2>
              Every deal.
              <br />
              <span className="amu-login-gradient">One clear path.</span>
            </h2>
            <p>
              Bring opportunities, specialist teams, compliance evidence and approvals together in one focused workspace.
            </p>
          </div>

          <ol className="amu-login-steps" aria-label="Sales and tender workflow">
            <li className="amu-login-step is-first">
              <span className="amu-login-step-node" aria-hidden="true" />
              <span className="amu-login-step-num">01</span>
              <span className="amu-login-step-label">Discover</span>
            </li>
            <li className="amu-login-step">
              <span className="amu-login-step-node" aria-hidden="true" />
              <span className="amu-login-step-num">02</span>
              <span className="amu-login-step-label">Coordinate</span>
            </li>
            <li className="amu-login-step">
              <span className="amu-login-step-node" aria-hidden="true" />
              <span className="amu-login-step-num">03</span>
              <span className="amu-login-step-label">Submit</span>
            </li>
          </ol>
        </div>

        <div className="amu-login-art-foot">
          <span className="amu-login-foot-label">
            <span className="amu-login-kicker-mark" aria-hidden="true" />
            Secure team access
          </span>
          {onBackToHome && (
            <button type="button" onClick={onBackToHome} className="amu-login-explore">
              <span>Explore the platform</span>
              <span aria-hidden="true">↗</span>
            </button>
          )}
        </div>
      </aside>
      <main className="amu-login-main">
        <div className="amu-login-tools">
          <div className="flex items-center gap-3">
            <Brand />
            {onBackToHome && (
              <button type="button" onClick={onBackToHome} className="amu-login-back">
                <ArrowLeft size={15} aria-hidden="true" />
                Back to landing page
              </button>
            )}
          </div>
          <button type="button" onClick={toggleTheme} className="amu-login-toggle">
            <span className="amu-to-dark"><Moon size={15} aria-hidden="true" />Dark mode</span>
            <span className="amu-to-light"><Sun size={15} aria-hidden="true" />Light mode</span>
          </button>
        </div>
        <div className="amu-login-form">
          <h1>
            {isVerify
              ? 'Verify your email'
              : isRegister
                ? 'Create your account'
                : 'Welcome back'}
          </h1>
          <p className="amu-login-intro">
            {isVerify
              ? (
                <>
                  Enter the 6-digit verification code sent to{' '}
                  <strong className="font-semibold text-ink">{verificationEmail || emailInput}</strong>.
                  The code expires in 10 minutes.
                </>
              )
              : isRegister
                ? 'Use your work email and choose your department group. We will send you a 6-digit verification code to activate your account.'
                : 'Sign in to your Sales Intelligence workspace.'}
          </p>

          {authError && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-2.5 rounded-lg border border-danger/25 bg-danger-soft px-3.5 py-3 text-xs leading-relaxed text-danger"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
              <span>{authError}</span>
            </div>
          )}

          {authNotice && !authError && (
            <div
              role="status"
              className="mb-5 rounded-lg border border-brand/25 bg-brand/5 px-3.5 py-3 text-xs leading-relaxed text-ink"
            >
              {authNotice}
            </div>
          )}

          {isVerify ? (
            <>
              {verificationDeliveryMode === 'preview' && verificationPreviewCode && (
                <div className="mb-5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-3 text-xs leading-relaxed text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200">
                  <div className="font-semibold">Preview mode (SMTP not configured)</div>
                  <p className="mt-1">
                    Email sending is not configured in this environment yet. Use verification code{' '}
                    <strong className="font-mono text-sm tracking-widest">{verificationPreviewCode}</strong>{' '}
                    to complete sign-up.
                  </p>
                  <button
                    type="button"
                    onClick={() => onChangeVerificationCode(verificationPreviewCode)}
                    className="mt-2 font-semibold underline hover:opacity-80"
                  >
                    Fill code automatically
                  </button>
                </div>
              )}

              <form onSubmit={onVerifyCodeSubmit} aria-busy={submittingEmailAuth}>
                <label className="amu-login-field" htmlFor="amu-auth-code">
                  <span>6-digit verification code</span>
                  <span>
                    <LockKeyhole aria-hidden="true" />
                    <input
                      id="amu-auth-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      required
                      value={verificationCode}
                      onChange={(event) => {
                        const digitsOnly = event.target.value.replace(/\D/g, '').slice(0, 6);
                        onChangeVerificationCode(digitsOnly);
                      }}
                      placeholder="123456"
                      className="font-mono tracking-[0.28em]"
                    />
                  </span>
                </label>

                <button
                  type="submit"
                  className="amu-login-submit"
                  disabled={busy || verificationCode.length !== 6}
                >
                  {submittingEmailAuth ? 'Verifying...' : 'Verify & sign in'}
                  {submittingEmailAuth ? <Loader2 size={16} className="animate-spin" /> : <ArrowRight size={16} />}
                </button>
              </form>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <button
                  type="button"
                  disabled={busy || resendCooldownSeconds > 0}
                  onClick={() => void onResendCode()}
                  className="font-semibold text-brand hover:underline disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {resendingCode
                    ? 'Sending...'
                    : resendCooldownSeconds > 0
                      ? `Resend code in ${resendCooldownSeconds}s`
                      : 'Resend code'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onChangeAuthMode('signin')}
                  className="font-medium text-muted hover:text-ink hover:underline"
                >
                  Back to sign in
                </button>
              </div>
            </>
          ) : (
            <>
              <form onSubmit={onEmailAuthSubmit} aria-busy={submittingEmailAuth}>
                {isRegister && (
                  <>
                    <label className="amu-login-field">
                      <span>Full name <small>(optional)</small></span>
                      <span>
                        <UserRound aria-hidden="true" />
                        <input id="amu-auth-name" type="text" autoComplete="name" value={nameInput}
                          onChange={(event) => onChangeName(event.target.value)} placeholder="Your full name" />
                      </span>
                    </label>
                    <label className="amu-login-field" htmlFor="amu-auth-department">
                      <span>Department group</span>
                      <span>
                        <Building2 aria-hidden="true" />
                        <select
                          id="amu-auth-department"
                          required
                          value={departmentId}
                          onChange={(event) => onChangeDepartment(event.target.value)}
                          className="h-full w-full flex-1 bg-transparent text-sm text-inherit outline-none"
                        >
                          <option value="">Select your department...</option>
                          {departments.map((dept) => (
                            <option key={dept.id} value={dept.id}>
                              {dept.name}
                            </option>
                          ))}
                        </select>
                      </span>
                    </label>
                  </>
                )}
                <label className="amu-login-field">
                  Work email
                  <span>
                    <Mail aria-hidden="true" />
                    <input id="amu-auth-email" type="email" autoComplete="email" required value={emailInput}
                      onChange={(event) => onChangeEmail(event.target.value)} placeholder="name@company.com" />
                  </span>
                </label>
                <div className="amu-login-field">
                  <label htmlFor="amu-auth-password">Password</label>
                  <span>
                    <LockKeyhole aria-hidden="true" />
                    <input id="amu-auth-password" type={showPassword ? 'text' : 'password'}
                      autoComplete={isRegister ? 'new-password' : 'current-password'} required
                      value={passwordInput} onChange={(event) => onChangePassword(event.target.value)}
                      placeholder={isRegister ? 'At least 8 characters' : 'Enter your password'} />
                    <button type="button" onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}>
                      {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </span>
                </div>
                <button type="submit" className="amu-login-submit" disabled={busy}>
                  {submittingEmailAuth
                    ? isRegister ? 'Sending code...' : 'Signing in...'
                    : isRegister ? 'Send verification code' : 'Sign in'}
                  {submittingEmailAuth ? <Loader2 size={16} className="animate-spin" /> : <ArrowRight size={16} />}
                </button>
              </form>
              <div className="amu-login-divider">or</div>
              {/* Google sign-in */}
              <button
                type="button"
                disabled={googlePending || submittingEmailAuth}
                onClick={() => void handleGoogleClick()}
                className="amu-auth-google flex w-full items-center justify-center gap-2.5 rounded-lg border border-slate-300 bg-surface px-4 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-60"
              >
                {googlePending ? (
                  <Loader2 className="h-4 w-4 animate-spin text-slate-500" aria-hidden="true" />
                ) : (
                  <GoogleLogo />
                )}
                <span>{googlePending ? 'Opening Google...' : 'Continue with Google'}</span>
              </button>

              <p className="amu-login-alternate">
                {isRegister ? 'Already have an account?' : 'New here?'}{' '}
                <button type="button" disabled={busy} onClick={() => {
                  setShowPassword(false);
                  onChangeAuthMode(isRegister ? 'signin' : 'register');
                }}>
                  {isRegister ? 'Sign in' : 'Create an account'}
                </button>
              </p>
            </>
          )}
        </div>
        <footer>Need help signing in? Contact your workspace administrator.</footer>
      </main>
    </div>
  );
};

interface DepartmentSelectionModalProps {
  userEmail: string;
  onSelect: (departmentId: string) => Promise<void>;
  onSignOut: () => Promise<void>;
}

export const DepartmentSelectionModal: React.FC<DepartmentSelectionModalProps> = ({
  userEmail,
  onSelect,
  onSignOut,
}) => {
  const departments = useLiveActiveDepartments();
  const [selectedId, setSelectedId] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function handleConfirm(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedId) {
      setError('Please choose your department group to continue.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      await onSelect(selectedId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your department. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="h-full w-full overflow-y-auto bg-canvas px-4 py-8">
      <div className="flex min-h-full items-center justify-center">
        <div className="w-full max-w-xl rounded-2xl border border-line bg-surface p-6 shadow-sm sm:p-8">
          <div className="flex items-center gap-2.5 text-brand">
            <Building2 className="h-5 w-5" aria-hidden="true" />
            <span className="text-xs font-semibold uppercase tracking-wide">Department Setup</span>
          </div>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-ink">
            Choose your department group
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-copy">
            Signed in as <strong className="font-semibold text-ink">{userEmail}</strong>. Select the department you work in so your products, quotations, RFPs, and workspace data stay focused on your team.
          </p>

          {error && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-lg border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs text-danger"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleConfirm} className="mt-5 space-y-3">
            {departments.map((dept) => {
              const active = selectedId === dept.id;
              return (
                <label
                  key={dept.id}
                  className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-colors ${
                    active
                      ? 'border-brand bg-brand/5 ring-1 ring-brand/20'
                      : 'border-line bg-wash/50 hover:border-edge hover:bg-wash'
                  }`}
                >
                  <input
                    type="radio"
                    name="department-group"
                    value={dept.id}
                    checked={active}
                    onChange={() => {
                      setSelectedId(dept.id);
                      setError('');
                    }}
                    className="mt-1 h-4 w-4 accent-brand"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-ink">{dept.name}</div>
                    <div className="mt-0.5 text-xs leading-relaxed text-muted">{dept.description}</div>
                  </div>
                </label>
              );
            })}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-4">
              <button
                type="button"
                onClick={() => void onSignOut()}
                className="text-xs font-medium text-muted hover:text-ink"
              >
                Sign out
              </button>
              <button
                type="submit"
                disabled={saving || !selectedId}
                className="inline-flex items-center gap-2 rounded-lg bg-brand px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Saving...
                  </>
                ) : (
                  <>
                    Continue to workspace
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

function Brand({ showSubtitle = false }: { showSubtitle?: boolean }) {
  return (
    <div className="amu-login-brand">
      <span className="amu-login-logo-wrap">
        <img
          src="/assets/logo/ALTA%20logo%20Main%20color.png"
          alt="ALTA Computec"
        />
      </span>
      <span className="amu-login-brand-copy">
        <strong>Sales <span>Intelligence</span></strong>
        {showSubtitle && <small>AI commercial &amp; tender workspace</small>}
      </span>
    </div>
  );
}

function Landscape() {
  return (
    <svg className="amu-landscape" viewBox="0 0 720 510" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="amu-river" x2="0" y2="1">
          <stop stopColor="var(--horizon)" />
          <stop offset="1" stopColor="var(--ridge)" />
        </linearGradient>
        <path id="amu-pine" d="M0 0l-5 15 2-1-5 13 4-2-7 14 9-2v5h4v-5l9 2-7-14 4 2-5-13 2 1Z" />
      </defs>
      <g className="amu-stars" fill="#fff">
        {Array.from({ length: 36 }, (_, i) => (
          <circle key={i} cx={(i * 139) % 720} cy={(i * i * 17) % 137} r={i % 4 === 0 ? 1.4 : .7} />
        ))}
      </g>
      <circle cx="510" cy="142" r="114" fill="var(--horizon)" opacity=".09" />
      <circle cx="510" cy="142" r="85" fill="var(--horizon)" opacity=".14" />
      <circle cx="510" cy="142" r="60" fill="var(--horizon)" />
      <path d="M257 110q9-5 17 2 5-10 15-9m19-28q8-3 13 3 5-7 12-7m-5 51q5-3 10 2 4-6 10-5"
        fill="none" stroke="var(--deep)" strokeWidth="2.4" strokeLinecap="round" />
      <path fill="var(--far)" d="M0 150L137 190 223 160 290 176 340 160 459 200 575 148 598 153 697 103 720 107V510H0Z" />
      <path fill="var(--ridge)" d="M0 105Q88 124 157 167T302 215Q395 247 530 208L720 155V510H0Z" />
      <path fill="var(--middle)" d="M0 277C146 211 280 288 384 251S585 243 720 186V510H0Z" />
      <path fill="url(#amu-river)" d="M405 246C289 265 549 263 425 296S263 322 420 348 604 422 357 510H102C527 415 481 411 330 371S283 313 400 294 281 263 405 246Z" />
      <path fill="var(--near)" d="M0 193Q97 236 160 252T312 300Q150 323 337 375L0 484ZM720 237Q618 270 548 278T427 335Q593 375 445 435L720 422Z" />
      <g fill="var(--deep)">
        {Array.from({ length: 98 }, (_, i) => {
          const x = i * 7.5;
          const y = x < 360 ? 310 + x * .44 : 523 - (x - 360) * .59;
          const scale = (.2 + Math.abs(x - 360) / 340) * (.35 + ((i * 31) % 17) / 14);
          return <use key={i} href="#amu-pine" transform={`translate(${x} ${y - 35 * scale}) scale(${scale})`} />;
        })}
        <path d="M0 308L360 467 246 510H0ZM720 308L370 510H720Z" />
      </g>
    </svg>
  );
}
