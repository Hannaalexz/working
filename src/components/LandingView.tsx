import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Boxes,
  Check,
  ClipboardCheck,
  FileSearch,
  FileText,
  History,
  LayoutDashboard,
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

const WORKFLOW_STEPS = [
  {
    num: '01',
    title: 'Discover',
    text: 'Capture opportunities, customer requests, and uploaded RFP or RFQ documents.',
    tone: 'violet',
  },
  {
    num: '02',
    title: 'Coordinate',
    text: 'Review checklists, match compatible products, and check stock across your team.',
    tone: 'cyan',
  },
  {
    num: '03',
    title: 'Submit',
    text: 'Prepare quotes or bid documents, approve internally, and track warranties.',
    tone: 'teal',
  },
] as const;

const SYSTEM_CONTROLS = [
  {
    icon: ClipboardCheck,
    title: 'Short, approved checklists',
    text: 'Only management-approved items become checklist tasks, keeping reviews focused.',
    tone: 'violet',
  },
  {
    icon: ShieldCheck,
    title: 'Dual warranty records',
    text: 'Track manufacturer coverage (Dell, HP, Oracle) plus optional company warranty dates.',
    tone: 'teal',
  },
  {
    icon: PackageCheck,
    title: 'Editable inventory stock',
    text: 'Add and adjust on-hand stock quantities so quotes reflect real availability.',
    tone: 'cyan',
  },
  {
    icon: History,
    title: 'Verified access & audit trail',
    text: 'Email-verified sign-up, role-based permissions, and activity history built in.',
    tone: 'violet',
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
  const [previewTab, setPreviewTab] = useState<'rfp' | 'solutions' | 'quotes'>('rfp');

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
      <div className="si-ambient" aria-hidden="true" />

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
        {/* Hero — Asymmetric with Soft Floating Trio */}
        <section className="si-hero" id="home">
          <div className="si-hero-copy">
            <p className="si-eyebrow">
              <span className="si-dot" aria-hidden="true" />
              <span>ALTA Computec commercial workspace</span>
            </p>
            <h1>
              Every deal.
              <br />
              <span className="si-gradient">One clear path.</span>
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
          </div>

          <div className="si-app-shot" aria-label="Inside the workspace">
            <aside className="si-shot-side" aria-label="Workspace preview navigation">
              <div className="si-shot-brand">
                <span className="si-shot-logo">
                  <img src={ALTA_LOGO_SRC} alt="" referrerPolicy="no-referrer" />
                </span>
                <span className="si-shot-brand-text">ALTA SI</span>
              </div>

              <div className="si-shot-nav">
                <div className="si-shot-nav-muted">
                  <LayoutDashboard size={12} aria-hidden="true" />
                  <span>Overview</span>
                </div>
                <div className="si-shot-nav-muted">
                  <Lightbulb size={12} aria-hidden="true" />
                  <span>Opportunities</span>
                </div>
                <button
                  type="button"
                  className={`si-shot-nav-btn${previewTab === 'rfp' ? ' is-active' : ''}`}
                  onClick={() => setPreviewTab('rfp')}
                >
                  <FileSearch size={12} aria-hidden="true" />
                  <span>RFP &amp; RFQ</span>
                </button>
                <button
                  type="button"
                  className={`si-shot-nav-btn${previewTab === 'solutions' ? ' is-active' : ''}`}
                  onClick={() => setPreviewTab('solutions')}
                >
                  <Boxes size={12} aria-hidden="true" />
                  <span>Solutions</span>
                </button>
                <button
                  type="button"
                  className={`si-shot-nav-btn${previewTab === 'quotes' ? ' is-active' : ''}`}
                  onClick={() => setPreviewTab('quotes')}
                >
                  <ClipboardCheck size={12} aria-hidden="true" />
                  <span>Stock &amp; Quotes</span>
                </button>
                <div className="si-shot-nav-muted">
                  <ShieldCheck size={12} aria-hidden="true" />
                  <span>Warranties</span>
                </div>
              </div>

              <div className="si-shot-side-foot">
                <span className="si-shot-avatar" aria-hidden="true">AS</span>
                <span>Team workspace</span>
              </div>
            </aside>

            <div className="si-shot-main">
              <div className="si-shot-topbar">
                <div className="si-shot-crumb">
                  <span className="si-shot-crumb-root">Inside the workspace</span>
                  <span aria-hidden="true">/</span>
                  <strong>
                    {previewTab === 'rfp'
                      ? 'RFP & RFQ Analysis'
                      : previewTab === 'solutions'
                        ? 'Solutions & Compatibility'
                        : 'Stock, Quotes & Warranties'}
                  </strong>
                </div>
                <div className="si-shot-dots" aria-hidden="true">
                  <span />
                  <span />
                </div>
              </div>

              <div className="si-shot-canvas" key={previewTab}>
                {previewTab === 'rfp' && (
                  <>
                    <div className="si-shot-panel">
                      <div className="si-shot-panel-head">
                        <span>Uploaded document</span>
                        <span className="si-shot-mono">PDF · DOCX · TXT</span>
                      </div>
                      <div className="si-shot-doc-excerpt">
                        Source-linked clause highlighted for requirement review
                        <span className="si-shot-bar-line" aria-hidden="true" />
                      </div>
                    </div>

                    <div className="si-shot-panel">
                      <div className="si-shot-panel-head">
                        <span>Approval checklist</span>
                        <span className="si-shot-mono">Short list</span>
                      </div>
                      <div className="si-shot-check is-done">
                        <span className="si-shot-check-box"><Check size={10} aria-hidden="true" /></span>
                        <span>Mandatory warranty clause verified</span>
                      </div>
                      <div className="si-shot-check">
                        <span className="si-shot-check-box" />
                        <span>Management review &amp; approval</span>
                      </div>
                    </div>

                    <div className="si-shot-routes">
                      <span><strong>RFP</strong> → Bid documents</span>
                      <span><strong>RFQ</strong> → Quotation draft</span>
                    </div>
                  </>
                )}

                {previewTab === 'solutions' && (
                  <>
                    <div className="si-shot-panel">
                      <div className="si-shot-panel-head">
                        <span>Compatibility checks</span>
                        <span className="si-shot-mono">Catalog match</span>
                      </div>
                      <div className="si-shot-compat-grid">
                        <div className="si-shot-compat-card">
                          <strong>UPS Sizing</strong>
                          <span>Load headroom</span>
                        </div>
                        <div className="si-shot-compat-card">
                          <strong>Rack Fit</strong>
                          <span>Unit height</span>
                        </div>
                        <div className="si-shot-compat-card">
                          <strong>PoE Budget</strong>
                          <span>Power balance</span>
                        </div>
                        <div className="si-shot-compat-card">
                          <strong>Lifecycle</strong>
                          <span>SKU guidance</span>
                        </div>
                      </div>
                    </div>
                    <div className="si-shot-routes">
                      <span>Catalog &amp; reference linked</span>
                      <span>Ready for solution export</span>
                    </div>
                  </>
                )}

                {previewTab === 'quotes' && (
                  <>
                    <div className="si-shot-panel">
                      <div className="si-shot-panel-head">
                        <span>Quotation draft &amp; stock</span>
                        <span className="si-shot-mono">Editable</span>
                      </div>
                      <div className="si-shot-table-row is-head">
                        <span>Line item</span>
                        <span>Stock</span>
                        <span>Warranty</span>
                      </div>
                      <div className="si-shot-table-row">
                        <span>Server / Network SKU</span>
                        <span className="si-shot-tag-cyan">Editable qty</span>
                        <span className="si-shot-tag-teal">Manufacturer</span>
                      </div>
                      <div className="si-shot-table-row">
                        <span>Additional hardware</span>
                        <span className="si-shot-tag-cyan">On-hand check</span>
                        <span className="si-shot-tag-violet">Company (opt.)</span>
                      </div>
                    </div>
                    <div className="si-shot-routes">
                      <span>Manufacturer warranty</span>
                      <span>Optional company coverage</span>
                    </div>
                  </>
                )}
              </div>

              <div className="si-shot-foot">
                <span>Click sidebar items to preview</span>
                <button
                  type="button"
                  className="si-shot-explore"
                  onClick={() => scrollTo('features')}
                >
                  <span>Explore features</span>
                  <ArrowUpRight size={13} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Features — Asymmetric Bento Grid */}
        <section className="si-section" id="features">
          <div className="si-section-center">
            <p className="si-kicker">Core capabilities</p>
            <h2>Built around how your team sells and delivers</h2>
          </div>

          <div className="si-bento">
            <article className="si-bento-tile is-span-7 is-violet">
              <span className="si-tile-icon" aria-hidden="true">
                <Lightbulb size={20} />
              </span>
              <h3>Opportunities &amp; Customers</h3>
              <p>
                Discover public tenders, register customer intakes with duplicate checks, and manage follow-ups in one pipeline.
              </p>
            </article>

            <article className="si-bento-tile is-span-5">
              <span className="si-tile-icon is-cyan" aria-hidden="true">
                <FileSearch size={20} />
              </span>
              <h3>RFP &amp; RFQ Analysis</h3>
              <p>
                Upload PDF, DOCX, or TXT files to extract source-linked checklists for human review and approval.
              </p>
            </article>

            <article className="si-bento-tile is-span-4">
              <span className="si-tile-icon is-cyan" aria-hidden="true">
                <Boxes size={19} />
              </span>
              <h3>Catalogue &amp; Compatibility</h3>
              <p>
                Manage products, stock levels, and references while catching sizing, power, rack, or lifecycle issues early.
              </p>
            </article>

            <article className="si-bento-tile is-span-4">
              <span className="si-tile-icon" aria-hidden="true">
                <FileText size={19} />
              </span>
              <h3>Solutions &amp; Bid Documents</h3>
              <p>
                Build RFP, tender, and RFQ solutions, draft structured proposals, and export review-ready packages.
              </p>
            </article>

            <article className="si-bento-tile is-span-4">
              <span className="si-tile-icon is-teal" aria-hidden="true">
                <ClipboardCheck size={19} />
              </span>
              <h3>Quotations &amp; Stock Control</h3>
              <p>
                Prepare editable quotation drafts, update inventory quantities, and monitor low-stock risks and forecasts.
              </p>
            </article>

            <article className="si-bento-tile is-span-12 is-wide is-teal">
              <span className="si-tile-icon is-teal" aria-hidden="true">
                <ShieldCheck size={20} />
              </span>
              <div>
                <h3>Warranties &amp; Governance</h3>
                <p>
                  Track manufacturer and optional company warranties with role-based permissions, department scoping, and audit logs.
                </p>
              </div>
            </article>
          </div>
        </section>

        {/* Workflow — Elevated Band */}
        <section className="si-workflow-band" id="workflow">
          <div className="si-section-center">
            <p className="si-kicker">Workflow</p>
            <h2>From request to submission in three steps</h2>
          </div>

          <ol className="si-flow-grid">
            {WORKFLOW_STEPS.map((step, idx) => (
              <li key={step.num} className={`si-flow-card is-${step.tone}`}>
                <div className="si-flow-head">
                  <span className="si-flow-badge">{step.num}</span>
                  {idx < WORKFLOW_STEPS.length - 1 && (
                    <ArrowRight size={16} className="si-flow-arrow" aria-hidden="true" />
                  )}
                </div>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* Controls — Clean 4-column Strip */}
        <section className="si-section" id="controls">
          <div className="si-section-center">
            <p className="si-kicker">Commercial controls</p>
            <h2>Practical safeguards built into every deal</h2>
          </div>

          <div className="si-controls-grid">
            {SYSTEM_CONTROLS.map(({ icon: Icon, title, text, tone }) => (
              <article key={title} className="si-control-item">
                <span className={`si-control-badge is-${tone}`} aria-hidden="true">
                  <Icon size={18} />
                </span>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>

          <p className="si-standards-line">
            Supports PDF, TXT, MD, HTML &amp; CSV uploads · Manufacturer &amp; optional company warranties · Audit trail included
          </p>
        </section>

        {/* Sign up or sign in — Deep Accent Focal Banner */}
        <section className="si-access-banner" id="access">
          <div className="si-access-intro">
            <p className="si-access-kicker">Workspace access</p>
            <h2>Sign up or sign in</h2>
            <p>
              Create a verified work account in minutes or jump straight back into your opportunities, quotes, and inventory.
            </p>
          </div>

          <div className="si-access-actions">
            <div className="si-access-option is-solid">
              <div className="si-option-head">
                <UserPlus size={18} aria-hidden="true" />
                <span>New user</span>
              </div>
              <strong>Create an account</strong>
              <p>Register with your work email and confirm with a verification code.</p>
              <button type="button" className="si-btn-white" onClick={onGetStarted}>
                <span>Create account</span>
                <ArrowRight size={15} className="si-arrow-nudge" aria-hidden="true" />
              </button>
            </div>

            <div className="si-access-option is-glass">
              <div className="si-option-head">
                <LogIn size={18} aria-hidden="true" />
                <span>Returning user</span>
              </div>
              <strong>Sign in to workspace</strong>
              <p>Open saved RFPs, RFQs, compatibility checks, quotes, and stock.</p>
              <button type="button" className="si-btn-glass" onClick={onSignIn}>
                <span>Sign in</span>
                <ArrowRight size={15} className="si-arrow-nudge" aria-hidden="true" />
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
