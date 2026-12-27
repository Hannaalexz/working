import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  LockKeyhole,
  Mail,
  Moon,
  Sun,
  UserRound,
  Eye,
  EyeOff,
  Loader2,
} from 'lucide-react';
import type { Theme } from './ui/ThemePicker.tsx';
import './login.css';

interface LoginViewProps {
  theme: Theme;
  onThemeChange: (value: 'light' | 'dark') => void;
  authMode: 'signin' | 'register';
  onChangeAuthMode: (mode: 'signin' | 'register') => void;
  nameInput: string;
  onChangeName: (value: string) => void;
  emailInput: string;
  onChangeEmail: (value: string) => void;
  passwordInput: string;
  onChangePassword: (value: string) => void;
  authError: string;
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
  authMode,
  onChangeAuthMode,
  nameInput,
  onChangeName,
  emailInput,
  onChangeEmail,
  passwordInput,
  onChangePassword,
  authError,
  submittingEmailAuth,
  onGoogleSignIn,
  onEmailAuthSubmit,
}) => {
  const [showPassword, setShowPassword] = useState(false);
  const [googlePending, setGooglePending] = useState(false);

  const isRegister = authMode === 'register';

  const handleGoogleClick = async () => {
    if (googlePending) return;
    setGooglePending(true);
    try {
      await onGoogleSignIn();
    } finally {
      setGooglePending(false);
    }
  };

  const busy = submittingEmailAuth || googlePending;
  const toggleTheme = () => {
    const dark = theme === 'system' ? window.matchMedia('(prefers-color-scheme: dark)').matches : theme === 'dark';
    onThemeChange(dark ? 'light' : 'dark');
  };

  return (
    <div className="amu-login">
      <aside className="amu-login-art" aria-label="AMU Sales Intelligence">
        <Brand />
        <div className="amu-login-message">
          <h2>From first request<br />to final quote.</h2>
          <p>Review customer requests, check stock and prepare quotations in one place.</p>
        </div>
        <Landscape />
      </aside>
      <main className="amu-login-main">
        <div className="amu-login-tools">
          <Brand />
          <button type="button" onClick={toggleTheme} className="amu-login-toggle">
            <span className="amu-to-dark"><Moon size={15} aria-hidden="true" />Dark mode</span>
            <span className="amu-to-light"><Sun size={15} aria-hidden="true" />Light mode</span>
          </button>
        </div>
        <div className="amu-login-form">
          <h1>{isRegister ? 'Create your account' : 'Welcome back'}</h1>
          <p className="amu-login-intro">
            {isRegister
              ? 'Use your work email to register. Your administrator will assign your workspace access.'
              : 'Sign in to your AMU Sales Intelligence workspace.'}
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

          <form onSubmit={onEmailAuthSubmit} aria-busy={submittingEmailAuth}>
            {isRegister && (
              <label className="amu-login-field">
                <span>Full name <small>(optional)</small></span>
                <span>
                  <UserRound aria-hidden="true" />
                  <input id="amu-auth-name" type="text" autoComplete="name" value={nameInput}
                    onChange={(event) => onChangeName(event.target.value)} placeholder="Your full name" />
                </span>
              </label>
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
                  placeholder={isRegister ? 'At least 6 characters' : 'Enter your password'} />
                <button type="button" onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}>
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </span>
            </div>
            <button type="submit" className="amu-login-submit" disabled={busy}>
              {submittingEmailAuth
                ? isRegister ? 'Creating account...' : 'Signing in...'
                : isRegister ? 'Create account' : 'Sign in'}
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
            {isRegister ? 'Already have an account?' : 'New to AMU?'}{' '}
            <button type="button" disabled={busy} onClick={() => {
              setShowPassword(false);
              onChangeAuthMode(isRegister ? 'signin' : 'register');
            }}>
              {isRegister ? 'Sign in' : 'Create an account'}
            </button>
          </p>
        </div>
        <footer>Need help signing in? Contact your AMU administrator.</footer>
      </main>
    </div>
  );
};

function Brand() {
  return (
    <div className="amu-login-brand">
      <BarChart3 aria-hidden="true" />
      <strong>AMU</strong>
      <span>Sales Intelligence</span>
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
