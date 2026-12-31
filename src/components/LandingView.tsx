import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Boxes,
  ClipboardCheck,
  FileSearch,
  FileText,
  History,
  Lightbulb,
  LogIn,
  Menu,
  Moon,
  PackageCheck,
  ShieldCheck,
  Sun,
  UserPlus,
  X,
} from 'lucide-react';
import type { Theme } from './ui/ThemePicker.tsx';
import './landing.css';

export interface LandingViewProps {
  theme: Theme;
  onThemeChange: (value: 'light' | 'dark') => void;
  onSignIn: () => void;
  onGetStarted: () => void;
}

const ALTA_LOGO_SRC = '/assets/logo/ALTA%20logo%20Main%20color.png';

const CAPABILITIES = [
  {
    icon: Lightbulb,
    title: 'Opportunities & Customers',
    text: 'Discover public tenders, register customer intakes with duplicate checks, and manage follow-ups in one pipeline.',
  },
  {
    icon: FileSearch,
    title: 'RFP & RFQ Analysis',
    text: 'Upload PDF, DOCX, or TXT files to extract source-linked checklists for human review and approval.',
  },
  {
    icon: Boxes,
    title: 'Catalogue & Compatibility',
    text: 'Manage products, stock levels, and references while catching sizing, power, rack, or lifecycle issues early.',
  },
  {
    icon: FileText,
    title: 'Solutions & Bid Documents',
    text: 'Build RFP, tender, and RFQ solutions, draft structured proposals, and export review-ready packages.',
  },
  {
    icon: ClipboardCheck,
    title: 'Quotations & Stock Control',
    text: 'Prepare editable quotation drafts, update inventory quantities, and monitor low-stock risks and forecasts.',
  },
  {
    icon: ShieldCheck,
    title: 'Warranties & Governance',
    text: 'Track manufacturer and optional company warranties with role-based permissions, department scoping, and audit logs.',
  },
] as const;

const WORKFLOW_STEPS = [
  {
    num: '01',
    title: 'Discover',
    text: 'Capture opportunities, customer requests, and uploaded RFP or RFQ documents.',
  },
  {
    num: '02',
    title: 'Coordinate',
    text: 'Review checklists, match compatible products, and check stock across your team.',
  },
  {
    num: '03',
    title: 'Submit',
    text: 'Prepare quotes or bid documents, approve internally, and track warranties.',
  },
] as const;

const WORKSPACE_HIGHLIGHTS = [
  {
    num: '01',
    icon: FileSearch,
    title: 'RFP & RFQ Analysis',
    text: 'Source-linked checklists with approval review',
    tone: 'violet',
  },
  {
    num: '02',
    icon: Boxes,
    title: 'Solutions & Compatibility',
    text: 'Catalog matching, rack, UPS, and lifecycle checks',
    tone: 'cyan',
  },
  {
    num: '03',
    icon: ClipboardCheck,
    title: 'Stock, Quotes & Warranties',
    text: 'Editable drafts, inventory updates, and warranty dates',
    tone: 'teal',
  },
] as const;

const SYSTEM_CONTROLS = [
  {
    icon: ClipboardCheck,
    title: 'Short, approved checklists',
    text: 'Only management-approved items become checklist tasks, keeping reviews focused and easy to complete.',
  },
  {
    icon: ShieldCheck,
    title: 'Dual warranty records',
    text: 'Track manufacturer coverage (such as Dell, HP, or Oracle) and record optional company warranty dates separately.',
  },
  {
    icon: PackageCheck,
    title: 'Inventory you can update',
    text: 'Add and adjust on-hand stock quantities directly so quotations and forecasts reflect real availability.',
  },
  {
    icon: History,
    title: 'Verified access & audit trail',
    text: 'Email-verified sign-up, role-based permissions, and activity history keep commercial records accountable.',
  },
] as const;

export const LandingView: React.FC<LandingViewProps> = ({
  theme,
  onThemeChange,
  onSignIn,
  onGetStarted,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isDark =
    theme === 'dark' ||
    (theme === 'system' &&
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const toggleTheme = () => onThemeChange(isDark ? 'light' : 'dark');

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const onScroll = () => setScrolled(el.scrollTop > 12);
    onScroll();
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  const scrollTo = (id: string) => {
    setMobileMenuOpen(false);
    rootRef.current?.querySelector(`#${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div
      ref={rootRef}
      className="si-landing"
      data-landing-mode={isDark ? 'dark' : 'light'}
    >
      <div className="si-landing-grid-bg" aria-hidden="true" />

      <header className={`si-nav${scrolled ? ' is-scrolled' : ''}`} id="top">
        <div className="si-nav-inner">
          <a
            href="#home"
            className="si-brand"
            onClick={(e) => {
              e.preventDefault();
              scrollTo('home');
            }}
          >
            <span className="si-brand-logo">
              <img src={ALTA_LOGO_SRC} alt="ALTA Computec" referrerPolicy="no-referrer" />
            </span>
            <strong>Sales <span>Intelligence</span></strong>
          </a>

          <nav className="si-nav-links" aria-label="Main navigation">
            <a href="#features" onClick={(e) => { e.preventDefault(); scrollTo('features'); }}>Features</a>
            <a href="#workflow" onClick={(e) => { e.preventDefault(); scrollTo('workflow'); }}>Workflow</a>
            <a href="#controls" onClick={(e) => { e.preventDefault(); scrollTo('controls'); }}>Controls</a>
          </nav>

          <div className="si-nav-actions">
            <button
              type="button"
              className="si-icon-btn"
              onClick={toggleTheme}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {isDark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
            </button>
            <button type="button" className="si-btn-ghost" onClick={onSignIn}>
              Sign in
            </button>
            <button type="button" className="si-btn-primary" onClick={onGetStarted}>
              Get started
            </button>
          </div>

          <button
            type="button"
            className="si-menu-btn"
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen((v) => !v)}
          >
            {mobileMenuOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
          </button>
        </div>

        {mobileMenuOpen && (
          <nav className="si-mobile-menu" aria-label="Mobile navigation">
            <a href="#features" onClick={(e) => { e.preventDefault(); scrollTo('features'); }}>Features</a>
            <a href="#workflow" onClick={(e) => { e.preventDefault(); scrollTo('workflow'); }}>Workflow</a>
            <a href="#controls" onClick={(e) => { e.preventDefault(); scrollTo('controls'); }}>Controls</a>
            <div className="si-mobile-actions">
              <button type="button" className="si-icon-btn" onClick={toggleTheme} aria-label="Toggle theme">
                {isDark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
              </button>
              <button type="button" className="si-btn-ghost" onClick={onSignIn}>Sign in</button>
              <button type="button" className="si-btn-primary" onClick={onGetStarted}>Get started</button>
            </div>
          </nav>
        )}
      </header>

      <main className="si-main">
        {/* Hero */}
        <section className="si-hero" id="home">
          <svg
            className="si-hero-orbits"
            viewBox="0 0 800 600"
            fill="none"
            preserveAspectRatio="xMidYMid slice"
            aria-hidden="true"
          >
            <circle cx="620" cy="280" r="320" stroke="currentColor" strokeOpacity="0.06" strokeWidth="1" />
            <circle cx="620" cy="280" r="220" stroke="currentColor" strokeOpacity="0.08" strokeWidth="1" />
            <circle cx="620" cy="280" r="120" stroke="currentColor" strokeOpacity="0.05" strokeWidth="1" />
          </svg>

          <div className="si-hero-copy">
            <p className="si-kicker-line">
              <span className="si-kicker-rule" aria-hidden="true" />
              <span>ALTA Computec commercial workspace</span>
            </p>
            <h1>
              Every deal.
              <br />
              <span className="si-gradient si-gradient-shift">One clear path.</span>
            </h1>
            <p className="si-lead">
              Manage opportunities, analyze RFPs and RFQs, verify stock compatibility, and prepare quotations or bid documents in one department-scoped workspace.
            </p>
            <div className="si-hero-actions">
              <button type="button" className="si-btn-primary si-btn-lg" onClick={onGetStarted}>
                <span>Get started</span>
                <ArrowRight size={16} className="si-arrow-nudge" aria-hidden="true" />
              </button>
              <button type="button" className="si-btn-outline si-btn-lg" onClick={onSignIn}>
                Sign in
              </button>
            </div>
            <div className="si-hero-meta" aria-label="Workspace highlights">
              <span>Role-based access</span>
              <span aria-hidden="true">·</span>
              <span>Dual warranty tracking</span>
              <span aria-hidden="true">·</span>
              <span>Audit trail included</span>
            </div>
          </div>

          <aside className="si-index" aria-label="Inside the workspace">
            <div className="si-index-head">
              <span className="si-index-label">Inside the workspace</span>
              <span className="si-index-range" aria-hidden="true">01 — 03</span>
            </div>

            <ol className="si-index-list">
              {WORKSPACE_HIGHLIGHTS.map(({ num, icon: Icon, title, text, tone }) => (
                <li key={num} className={`si-index-row is-${tone}`}>
                  <button
                    type="button"
                    className="si-index-btn"
                    onClick={() => scrollTo('features')}
                  >
                    <span className="si-index-node" aria-hidden="true" />
                    <span className="si-index-num">{num}</span>
                    <div className="si-index-copy">
                      <strong>{title}</strong>
                      <span>{text}</span>
                    </div>
                    <span className="si-index-icon" aria-hidden="true">
                      <Icon size={17} />
                    </span>
                  </button>
                </li>
              ))}
            </ol>

            <button
              type="button"
              className="si-index-explore"
              onClick={() => scrollTo('features')}
            >
              <span>Explore features</span>
              <ArrowUpRight size={15} className="si-explore-arrow" aria-hidden="true" />
            </button>
          </aside>
        </section>

        {/* Features */}
        <section className="si-section" id="features">
          <div className="si-section-head">
            <p className="si-kicker">Core capabilities</p>
            <h2>Built around how your team sells and delivers</h2>
          </div>
          <div className="si-feature-grid">
            {CAPABILITIES.map(({ icon: Icon, title, text }) => (
              <article key={title} className="si-feature-card">
                <span className="si-feature-icon">
                  <Icon size={17} aria-hidden="true" />
                </span>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </section>

        {/* Workflow */}
        <section className="si-section" id="workflow">
          <div className="si-section-head">
            <p className="si-kicker">Workflow</p>
            <h2>From request to submission in three steps</h2>
          </div>
          <ol className="si-workflow-rail">
            {WORKFLOW_STEPS.map((step, idx) => (
              <li key={step.num} className={`si-step${idx === 0 ? ' is-first' : ''}`}>
                <span className="si-step-dot" aria-hidden="true" />
                <span className="si-step-num">{step.num}</span>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* System controls */}
        <section className="si-section" id="controls">
          <div className="si-controls-layout">
            <div className="si-controls-intro">
              <p className="si-kicker">How it stays reliable</p>
              <h2>Built around real commercial controls</h2>
              <p className="si-section-sub">
                Instead of scattered spreadsheets and long unreviewed templates, every step connects back to source documents, actual stock, and clear approval rules.
              </p>
              <div className="si-controls-facts" aria-label="Supported standards">
                <span>PDF · DOCX · TXT</span>
                <span aria-hidden="true">·</span>
                <span>Dual warranty tracking</span>
                <span aria-hidden="true">·</span>
                <span>Audit history</span>
              </div>
            </div>

            <div className="si-controls-ledger">
              {SYSTEM_CONTROLS.map(({ icon: Icon, title, text }) => (
                <article key={title} className="si-control-row">
                  <span className="si-control-icon" aria-hidden="true">
                    <Icon size={17} />
                  </span>
                  <div>
                    <h3>{title}</h3>
                    <p>{text}</p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Sign up / Sign in section */}
        <section className="si-section si-access-section" id="access">
          <div className="si-section-head">
            <p className="si-kicker">Workspace access</p>
            <h2>Sign up or sign in</h2>
            <p className="si-section-sub">
              Start a new account with email verification or return to your team&apos;s active opportunities, quotations, and stock records.
            </p>
          </div>

          <div className="si-access-grid">
            <div className="si-access-card is-primary">
              <div className="si-access-top">
                <span className="si-access-icon" aria-hidden="true">
                  <UserPlus size={18} />
                </span>
                <span className="si-access-meta">New user</span>
              </div>
              <h3>Create an account</h3>
              <p>
                Register with your work email and confirm your address using a one-time verification code.
              </p>
              <button
                type="button"
                className="si-btn-primary si-btn-lg si-access-btn"
                onClick={onGetStarted}
              >
                <span>Create account</span>
                <ArrowRight size={16} className="si-arrow-nudge" aria-hidden="true" />
              </button>
            </div>

            <div className="si-access-card">
              <div className="si-access-top">
                <span className="si-access-icon" aria-hidden="true">
                  <LogIn size={18} />
                </span>
                <span className="si-access-meta">Returning user</span>
              </div>
              <h3>Sign in to workspace</h3>
              <p>
                Open your saved RFPs, RFQs, compatibility checks, editable quotes, inventory updates, and warranty dates.
              </p>
              <button
                type="button"
                className="si-btn-outline si-btn-lg si-access-btn"
                onClick={onSignIn}
              >
                <span>Sign in</span>
                <ArrowRight size={16} className="si-arrow-nudge" aria-hidden="true" />
              </button>
            </div>
          </div>
        </section>
      </main>

      <footer className="si-footer">
        <span>© 2026 ALTA Computec · Sales Intelligence</span>
        <button type="button" className="si-top-link" onClick={() => scrollTo('home')}>
          Back to top ↑
        </button>
      </footer>
    </div>
  );
};
