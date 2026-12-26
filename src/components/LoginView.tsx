import React, { useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Eye,
  EyeOff,
  Loader2,
} from 'lucide-react';
import architectureHero from '../assets/images/amu_login_architecture_1798178745186.jpg';

interface LoginViewProps {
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
  <div className="flex min-h-screen items-center justify-center bg-white px-6">
    <div className="flex items-center gap-3 text-sm font-medium text-[#102a4e]">
      <Loader2 className="h-4 w-4 animate-spin text-[#163a70]" aria-hidden="true" />
      <span>Signing you in…</span>
    </div>
  </div>
);

export const LoginView: React.FC<LoginViewProps> = ({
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
  const [heroImageFailed, setHeroImageFailed] = useState(false);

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

  return (
    <div className="grid h-dvh w-full grid-cols-1 overflow-y-auto bg-white lg:grid-cols-12 lg:overflow-hidden">
      {/* Left architectural brand panel */}
      <aside
        aria-label="AMU Sales Intelligence"
        className="relative hidden overflow-hidden bg-gradient-to-br from-[#0f2544] via-[#163a70] to-[#1e5399] lg:col-span-6 lg:flex lg:flex-col lg:justify-between"
      >
        {!heroImageFailed && (
          <img
            src={architectureHero}
            alt="Modern glass and steel headquarters facade"
            referrerPolicy="no-referrer"
            onError={() => setHeroImageFailed(true)}
            className="absolute inset-0 h-full w-full object-cover object-center"
          />
        )}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-[#09182e]/95 via-[#0f2544]/58 to-[#0f2544]/38"
        />

        {/* Brand mark */}
        <div className="relative z-10 flex items-center gap-2.5 p-8 xl:p-12">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15 ring-1 ring-white/25 backdrop-blur-sm">
            <BarChart3 className="h-4.5 w-4.5 text-white" aria-hidden="true" />
          </div>
          <span className="text-base font-semibold tracking-tight text-white whitespace-nowrap">
            AMU Platform
          </span>
        </div>

        {/* Calm editorial message */}
        <div className="relative z-10 max-w-lg p-8 pt-0 xl:p-12 xl:pt-0">
          <h1
            className="text-2xl font-semibold leading-[1.2] tracking-tight text-white xl:text-3xl"
            style={{ textWrap: 'balance' }}
          >
            Sales, solutions, and stock in one calm workspace.
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-white/80">
            Review customer requests, verify product compatibility, prepare quotation drafts, and follow open opportunities without switching tools.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-white/20 pt-5 text-xs font-medium tracking-[0.01em] text-white/80">
            <span>Customer requests</span>
            <span aria-hidden="true" className="text-white/40">·</span>
            <span>Product compatibility</span>
            <span aria-hidden="true" className="text-white/40">·</span>
            <span>Draft quotations</span>
            <span aria-hidden="true" className="text-white/40">·</span>
            <span>Stock visibility</span>
          </div>
        </div>
      </aside>

      {/* Right clean authentication form */}
      <main className="flex min-h-full flex-col justify-between bg-white px-6 py-6 sm:px-10 lg:col-span-6 lg:h-full lg:overflow-y-auto lg:px-14">
        {/* Mobile brand header */}
        <div className="flex items-center gap-2.5 lg:hidden">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#163a70]">
            <BarChart3 className="h-4.5 w-4.5 text-white" aria-hidden="true" />
          </div>
          <span className="text-base font-semibold tracking-tight text-[#0f2544] whitespace-nowrap">
            AMU Platform
          </span>
        </div>

        {/* Centered form container */}
        <div className="mx-auto my-6 w-full max-w-[360px] lg:my-auto">
          <div className="mb-5">
            <h2 className="text-xl font-bold tracking-tight text-[#0f2544]">
              {isRegister ? 'Create your account' : 'Sign in'}
            </h2>
            <p className="mt-1.5 text-sm text-slate-600">
              {isRegister
                ? 'Set up your AMU workspace credentials to get started.'
                : 'Continue to your AMU Sales Intelligence workspace.'}
            </p>
          </div>

          {authError && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-xs leading-relaxed text-red-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
              <span>{authError}</span>
            </div>
          )}

          {/* Google sign-in */}
          <button
            type="button"
            disabled={googlePending || submittingEmailAuth}
            onClick={() => void handleGoogleClick()}
            className="flex h-11 w-full items-center justify-center gap-2.5 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#163a70] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {googlePending ? (
              <Loader2 className="h-4 w-4 animate-spin text-slate-500" aria-hidden="true" />
            ) : (
              <GoogleLogo />
            )}
            <span>{googlePending ? 'Opening Google…' : 'Continue with Google'}</span>
          </button>

          {/* Subtle divider */}
          <div className="my-6 flex items-center gap-3">
            <div className="h-px flex-1 bg-slate-200" />
            <span className="text-xs text-slate-500">or</span>
            <div className="h-px flex-1 bg-slate-200" />
          </div>

          {/* Email & password form */}
          <form onSubmit={onEmailAuthSubmit} className="space-y-4">
            {isRegister && (
              <div>
                <label
                  htmlFor="amu-auth-name"
                  className="mb-1.5 block text-[13px] font-medium text-[#0f2544]"
                >
                  Full name
                </label>
                <input
                  id="amu-auth-name"
                  type="text"
                  autoComplete="name"
                  value={nameInput}
                  onChange={(event) => onChangeName(event.target.value)}
                  placeholder="Abebe Bikila"
                  className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-[#0f2544] placeholder:text-slate-400 transition-colors focus:border-[#163a70] focus:outline-none focus:ring-2 focus:ring-[#163a70]/15"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="amu-auth-email"
                className="mb-1.5 block text-[13px] font-medium text-[#0f2544]"
              >
                Work email
              </label>
              <input
                id="amu-auth-email"
                type="email"
                autoComplete="email"
                required
                value={emailInput}
                onChange={(event) => onChangeEmail(event.target.value)}
                placeholder="name@company.com"
                className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-[#0f2544] placeholder:text-slate-400 transition-colors focus:border-[#163a70] focus:outline-none focus:ring-2 focus:ring-[#163a70]/15"
              />
            </div>

            <div>
              <label
                htmlFor="amu-auth-password"
                className="mb-1.5 block text-[13px] font-medium text-[#0f2544]"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="amu-auth-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={isRegister ? 'new-password' : 'current-password'}
                  required
                  value={passwordInput}
                  onChange={(event) => onChangePassword(event.target.value)}
                  placeholder={isRegister ? 'At least 6 characters' : 'Enter your password'}
                  className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-3.5 pr-11 text-sm text-[#0f2544] placeholder:text-slate-400 transition-colors focus:border-[#163a70] focus:outline-none focus:ring-2 focus:ring-[#163a70]/15"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-slate-400 transition-colors hover:text-[#0f2544] focus-visible:outline-none focus-visible:text-[#163a70]"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submittingEmailAuth || googlePending}
              className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#163a70] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#102c56] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#163a70] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submittingEmailAuth && (
                <Loader2 className="h-4 w-4 animate-spin text-white/80" aria-hidden="true" />
              )}
              <span>
                {submittingEmailAuth
                  ? isRegister
                    ? 'Creating account…'
                    : 'Signing in…'
                  : isRegister
                    ? 'Create account'
                    : 'Sign in'}
              </span>
            </button>
          </form>

          {/* Subtle mode switch */}
          <p className="mt-6 text-center text-sm text-slate-600">
            {isRegister ? 'Already have an account?' : 'New to AMU?'}{' '}
            <button
              type="button"
              onClick={() => onChangeAuthMode(isRegister ? 'signin' : 'register')}
              className="font-semibold text-[#163a70] transition-colors hover:text-[#102c56] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#163a70]"
            >
              {isRegister ? 'Sign in' : 'Create an account'}
            </button>
          </p>
        </div>

        {/* Quiet plain-language governance note */}
        <footer className="mx-auto flex w-full max-w-[380px] flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-xs text-slate-500">
          <span>AMU accounts are separate from Odoo</span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span>Permissions are managed by your admin</span>
        </footer>
      </main>
    </div>
  );
};
