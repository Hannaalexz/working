import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import type { Theme } from './ui/ThemePicker.tsx';
import './landing.css';

export interface LandingViewProps {
  theme: Theme;
  onThemeChange: (value: 'light' | 'dark') => void;
  onSignIn: () => void;
  onGetStarted: () => void;
}

const ALTA_LOGO_SRC = '/assets/logo/ALTA%20logo%20Main%20color.png';

const LIFECYCLE_STAGES = [
  {
    title: 'Opportunity discovery',
    copy: 'Discover tenders from procurement websites and register customer requests into one clear pipeline.',
    icon: '⌕',
    points: ['Source and deadline captured', 'Duplicates flagged for review', 'Department owner assigned'],
  },
  {
    title: 'Customer intake & qualification',
    copy: 'Capture new prospects, check for duplicates, and review fit before committing preparation time.',
    icon: '◉',
    points: ['Duplicate customer check', 'Customer needs captured', 'Clear follow-up ownership'],
  },
  {
    title: 'Department assignment',
    copy: 'Keep Sales, ICT, Hardware, Software, AI, and Business Strategy aligned around shared department data.',
    icon: '◎',
    points: ['Department-scoped views', 'Tasks linked to requirements', 'Ownership clearly visible'],
  },
  {
    title: 'AI RFP / RFQ analysis',
    copy: 'Extract requirements from uploaded PDF, TXT, or DOCX documents while keeping source page references.',
    icon: '✦',
    points: ['RFP & RFQ auto-routing', 'Checklist items extracted', 'Human review before approval'],
  },
  {
    title: 'Compliance checklist',
    copy: 'Review every extracted requirement alongside catalog specifications and supporting company documents.',
    icon: '☷',
    points: ['Requirement status tracked', 'Product specs linked', 'Gaps remain clearly visible'],
  },
  {
    title: 'Solution design',
    copy: 'Assemble compatible products with automatic UPS sizing, rack fit, PoE budget, and lifecycle checks.',
    icon: '⌘',
    points: ['Catalog-grounded matching', 'Plain-English compatibility alerts', 'Alternative products suggested'],
  },
  {
    title: 'Quotation drafts',
    copy: 'Prepare editable quotation drafts for customer RFQs with line-item product swaps and branch stock checks.',
    icon: '∑',
    points: ['Editable product & price lines', 'Department stock visibility', 'Human approval before sending'],
  },
  {
    title: 'Bid document preparation',
    copy: 'Generate structured technical proposals, compliance matrices, and supporting documents ready for review.',
    icon: '▤',
    points: ['Multi-page document preview', 'Versioned drafts', 'AI-assisted editing'],
  },
  {
    title: 'Final review & approval',
    copy: 'Review completeness, compatibility notes, and checklist confirmations before exporting the package.',
    icon: '✓',
    points: ['Readiness gaps highlighted', 'Reviewer confirmation tracked', 'Draft vs approved clearly marked'],
  },
  {
    title: 'Export & warranty tracking',
    copy: 'Download PDF/ZIP packages and track manufacturer and company warranties on delivered customer equipment.',
    icon: '↗',
    points: ['PDF & Markdown exports', 'Manufacturer & company warranties', 'Expiry reminders tracked'],
  },
] as const;

const DEPARTMENT_DETAILS = {
  sales: {
    title: 'Sales coordinating 6 teams',
    copy: 'Customer follow-ups, opportunities, quotes, and tender ownership stay connected.',
  },
  ict: {
    title: 'ICT Solutions preparing infrastructure',
    copy: 'Networking, servers, storage, and rack architecture linked to stock availability.',
  },
  hardware: {
    title: 'Hardware Solutions managing endpoints',
    copy: 'Printers, laptops, monitors, UPS power protection, and consumables covered.',
  },
  software: {
    title: 'Software Solutions shaping licenses',
    copy: 'Operating systems, enterprise software licensing, security, and cloud subscriptions.',
  },
  ai: {
    title: 'AI Solutions powering workflows',
    copy: 'AI-assisted RFP/RFQ analysis, Qelem chat, and traceable document retrieval.',
  },
  strategy: {
    title: 'Business Strategy tracking bids',
    copy: 'Multi-department proposals, pipeline visibility, and executive reporting in one view.',
  },
} as const;

type DepartmentKey = keyof typeof DEPARTMENT_DETAILS;

type RepoDocTuple = [string, string, string, string, string, string, 'pdf' | 'docx'];

const REPOSITORY_DOCS: Record<string, RepoDocTuple[]> = {
  'Company Profile': [
    ['Company_Profile_2026.pdf', '2.4 MB · Updated 12 Dec 2026', 'Company profile', 'v3.2', 'Verified', 'Jun 30, 2027', 'pdf'],
    ['Company_Overview_EN.pdf', '1.1 MB · Updated 04 Nov 2026', 'Company profile', 'v2.0', 'Approved', 'No expiry', 'pdf'],
    ['Organization_Structure.docx', '860 KB · Updated 18 Oct 2026', 'Company profile', 'v1.4', 'Review due', 'Mar 15, 2027', 'docx'],
    ['Project_Experience_Summary.pdf', '3.6 MB · Updated 02 Oct 2026', 'Experience', 'v2.1', 'Verified', 'No expiry', 'pdf'],
  ],
  'Product Datasheets': [
    ['Enterprise_Infrastructure_Overview.pdf', '4.8 MB · Updated 10 Dec 2026', 'Product datasheet', 'v2.3', 'Approved', 'No expiry', 'pdf'],
    ['Data_Center_Solutions.pdf', '3.2 MB · Updated 06 Nov 2026', 'Product datasheet', 'v1.8', 'Verified', 'No expiry', 'pdf'],
    ['Network_Portfolio_EN.pdf', '2.1 MB · Updated 21 Sep 2026', 'Product datasheet', 'v1.2', 'Review due', 'No expiry', 'pdf'],
    ['Managed_Services.pdf', '1.6 MB · Updated 11 Aug 2026', 'Services', 'v1.1', 'Approved', 'No expiry', 'pdf'],
  ],
  Compliance: [
    ['Business_License_2026.pdf', '972 KB · Updated 12 Dec 2026', 'Legal', 'v4.0', 'Verified', 'Jun 30, 2027', 'pdf'],
    ['VAT_Certificate.pdf', '840 KB · Updated 01 Dec 2026', 'Tax & legal', 'v2.4', 'Verified', 'Apr 18, 2027', 'pdf'],
    ['Tax_Clearance.pdf', '618 KB · Updated 19 Nov 2026', 'Tax & legal', 'v1.7', 'Review due', 'Jan 31, 2027', 'pdf'],
    ['Quality_Certification.pdf', '1.9 MB · Updated 04 Sep 2026', 'Certification', 'v3.0', 'Approved', 'Sep 04, 2027', 'pdf'],
  ],
  'CV & Certificates': [
    ['Lead_Architect_CV.pdf', '520 KB · Updated 03 Dec 2026', 'Staff CV', 'v2.1', 'Verified', 'No expiry', 'pdf'],
    ['Project_Manager_CV.pdf', '486 KB · Updated 28 Nov 2026', 'Staff CV', 'v1.9', 'Approved', 'No expiry', 'pdf'],
    ['Cloud_Certification.pdf', '314 KB · Updated 17 Oct 2026', 'Certificate', 'v1.0', 'Verified', 'Oct 17, 2028', 'pdf'],
    ['Security_Engineer_CV.pdf', '611 KB · Updated 06 Oct 2026', 'Staff CV', 'v2.0', 'Review due', 'No expiry', 'pdf'],
  ],
  'RFP & RFQ Docs': [
    ['University_Network_RFP.pdf', '4.1 MB · Updated 08 Dec 2026', 'Customer RFP', 'v1.0', 'Verified', 'Mar 01, 2027', 'pdf'],
    ['Branch_Print_RFQ.pdf', '734 KB · Updated 01 Dec 2026', 'Customer RFQ', 'v1.2', 'Review due', 'Feb 28, 2027', 'pdf'],
    ['UPS_Sizing_Clarification.docx', '394 KB · Updated 14 Oct 2026', 'Clarification', 'v1.4', 'Approved', 'No expiry', 'docx'],
    ['Data_Center_Addendum.pdf', '1.1 MB · Updated 09 Sep 2026', 'Customer RFP', 'v1.0', 'Verified', 'Mar 09, 2027', 'pdf'],
  ],
  MAF: [
    ['Oracle_Authorization_2026.pdf', '1.2 MB · Updated 07 Dec 2026', 'Manufacturer auth.', 'v3.0', 'Verified', 'Dec 31, 2027', 'pdf'],
    ['Dell_Partner_Letter.pdf', '930 KB · Updated 20 Nov 2026', 'Manufacturer auth.', 'v2.2', 'Approved', 'Nov 20, 2027', 'pdf'],
    ['Huawei_Channel_Cert.pdf', '1.4 MB · Updated 18 Oct 2026', 'Manufacturer auth.', 'v1.8', 'Review due', 'Oct 18, 2027', 'pdf'],
    ['Cisco_Partner_Status.pdf', '788 KB · Updated 06 Sep 2026', 'Manufacturer auth.', 'v2.0', 'Verified', 'Sep 06, 2027', 'pdf'],
  ],
  'Technical Proposals': [
    ['Data_Center_Methodology.docx', '1.8 MB · Updated 12 Dec 2026', 'Technical', 'v2.5', 'Approved', 'No expiry', 'docx'],
    ['Migration_Approach.docx', '1.3 MB · Updated 03 Nov 2026', 'Technical', 'v1.7', 'Verified', 'No expiry', 'docx'],
    ['Support_Model.pdf', '2.0 MB · Updated 14 Oct 2026', 'Technical', 'v3.1', 'Review due', 'No expiry', 'pdf'],
    ['Implementation_Plan.pdf', '796 KB · Updated 01 Oct 2026', 'Technical', 'v1.3', 'Approved', 'No expiry', 'pdf'],
  ],
};

const FOLDER_COUNTS: Record<string, string> = {
  'Company Profile': '08',
  'Product Datasheets': '12',
  Compliance: '16',
  'CV & Certificates': '24',
  'RFP & RFQ Docs': '06',
  MAF: '09',
  'Technical Proposals': '18',
};

const GUIDE_SUGGESTIONS = [
  'What is ALTA Sales Intelligence?',
  'How does the solution workflow work?',
  'How does AI analyze RFP & RFQ documents?',
  'Which departments are supported?',
  'How are documents and citations handled?',
  'How do warranties and approvals work?',
] as const;

function answerGuideQuestion(question: string): string {
  const q = question.toLowerCase();
  if (q.includes('department') || q.includes('team')) {
    return 'ALTA Sales Intelligence organizes workspaces around six connected teams:\n- Sales\n- ICT Solutions\n- Hardware Solutions\n- Software Solutions\n- AI Solutions\n- Business Strategy & Development\n\nEach user sees the products, opportunities, documents, and drafts authorized for their assigned department.';
  }
  if (q.includes('rfp') || q.includes('rfq') || q.includes('analyze') || q.includes('ai')) {
    return 'Upload an RFP or RFQ document (PDF, TXT, MD, DOCX, or scanned PDF via OCR) and Qelem extracts checklist items with source references.\n- RFP & Tender workflows move through Checklist, Compliance, and Bid Documents (no quote).\n- Customer RFQ workflows prepare an editable quotation draft after review.\n\nEvery AI suggestion stays subject to human review before approval.';
  }
  if (q.includes('document') || q.includes('citation') || q.includes('knowledge')) {
    return 'The Knowledge Library stores product datasheets, company evidence, RFPs, and RFQs with search and citations.\n- Hybrid lexical and semantic search retrieves relevant passages.\n- Role and department restrictions govern which documents each user can see.';
  }
  if (q.includes('warranty') || q.includes('approv') || q.includes('invoice')) {
    return 'Products in Inventory keep their manufacturer warranty duration. When a demo invoice is issued for a customer, our company warranty starts on the invoice date for every product listed.\n- All approvals and compliance reviews require explicit human sign-off and are logged in the audit trail.';
  }
  if (q.includes('workflow') || q.includes('lifecycle') || q.includes('how does')) {
    return 'The end-to-end flow connects:\n- Opportunity discovery & customer intake\n- Checklist extraction & compliance verification\n- Compatible product selection (power, rack, PoE, lifecycle)\n- Editable quotation drafts or multi-page bid documents\n- Human review, approval, export, and warranty tracking.';
  }
  return 'ALTA Sales Intelligence brings tender discovery, customer follow-ups, product compatibility, AI-assisted RFP/RFQ analysis, and bid/quotation preparation into one department-scoped workspace. Click Sign in or Get started at the top to open the workspace.';
}

interface GuideMessage {
  id: number;
  role: 'user' | 'assistant';
  text: string;
}

export const LandingView: React.FC<LandingViewProps> = ({
  theme,
  onThemeChange,
  onSignIn,
  onGetStarted,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const msgEndRef = useRef<HTMLDivElement | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [stageIndex, setStageIndex] = useState(0);
  const [departmentKey, setDepartmentKey] = useState<DepartmentKey>('sales');
  const [activeFolder, setActiveFolder] = useState<string>('Company Profile');
  const [repoSearch, setRepoSearch] = useState('');

  // Public product-guide floating widget (offline curated answers; zero broken API calls)
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideInput, setGuideInput] = useState('');
  const [guideMessages, setGuideMessages] = useState<GuideMessage[]>([]);
  const nextMsgId = useRef(1);

  const isDark =
    theme === 'dark' ||
    (theme === 'system' &&
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const toggleTheme = () => onThemeChange(isDark ? 'light' : 'dark');

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const onScroll = () => setScrolled(el.scrollTop > 20);
    onScroll();
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const targets = Array.from(el.querySelectorAll('.reveal'));
    if (
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      !('IntersectionObserver' in window)
    ) {
      targets.forEach((node) => node.classList.add('is-visible'));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { root: el, threshold: 0.1, rootMargin: '0px 0px -24px 0px' },
    );
    targets.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    msgEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [guideMessages, guideOpen]);

  const scrollToSection = (id: string) => {
    setMobileMenuOpen(false);
    const target = rootRef.current?.querySelector(`#${id}`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const activeStage = LIFECYCLE_STAGES[stageIndex];
  const activeDept = DEPARTMENT_DETAILS[departmentKey];
  const stagePercent = (stageIndex + 1) * 10;

  const filteredRepoDocs = useMemo(() => {
    const docs = REPOSITORY_DOCS[activeFolder] ?? REPOSITORY_DOCS['Company Profile'];
    const q = repoSearch.trim().toLowerCase();
    if (!q) return docs;
    return docs.filter((item) => item.join(' ').toLowerCase().includes(q));
  }, [activeFolder, repoSearch]);

  const handleStageKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
    setStageIndex((idx + dir + LIFECYCLE_STAGES.length) % LIFECYCLE_STAGES.length);
  };

  const askGuide = (raw: string) => {
    const question = raw.trim();
    if (!question) return;
    setGuideOpen(true);
    setGuideInput('');
    const userId = nextMsgId.current++;
    const botId = nextMsgId.current++;
    setGuideMessages((prev) => [
      ...prev,
      { id: userId, role: 'user', text: question },
      { id: botId, role: 'assistant', text: answerGuideQuestion(question) },
    ]);
  };

  return (
    <div
      ref={rootRef}
      className="amu-landing-root"
      data-landing-mode={isDark ? 'dark' : 'light'}
    >
      <div className="site-glow glow-top" aria-hidden="true" />
      <div className="site-glow glow-bottom" aria-hidden="true" />

      <header className={`site-header${scrolled ? ' scrolled' : ''}`} id="top">
        <a
          className="brand"
          href="#home"
          onClick={(e) => {
            e.preventDefault();
            scrollToSection('home');
          }}
          aria-label="ALTA Sales Intelligence home"
        >
          <span className="brand-logo-badge">
            <img src={ALTA_LOGO_SRC} alt="ALTA Computec" />
          </span>
          <span className="brand-copy">
            <strong>
              Sales <span>Intelligence</span>
            </strong>
            <small>AI commercial &amp; tender platform</small>
          </span>
        </a>

        <nav className="desktop-nav" aria-label="Main navigation">
          <a href="#home" onClick={(e) => { e.preventDefault(); scrollToSection('home'); }}>Home</a>
          <a href="#platform" onClick={(e) => { e.preventDefault(); scrollToSection('platform'); }}>Platform</a>
          <a href="#features" onClick={(e) => { e.preventDefault(); scrollToSection('features'); }}>Features</a>
          <a href="#solutions" onClick={(e) => { e.preventDefault(); scrollToSection('solutions'); }}>Solutions</a>
          <a href="#about" onClick={(e) => { e.preventDefault(); scrollToSection('about'); }}>About</a>
        </nav>

        <div className="header-actions">
          <button
            className="theme-toggle"
            type="button"
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            onClick={toggleTheme}
          >
            {isDark ? <Sun size={14} aria-hidden="true" /> : <Moon size={14} aria-hidden="true" />}
            {isDark ? 'Light mode' : 'Dark mode'}
          </button>
          <button
            type="button"
            className="signin-link"
            style={{ background: 'none', border: 0, cursor: 'pointer', padding: 0 }}
            onClick={onSignIn}
          >
            Sign in
          </button>
          <button
            type="button"
            className="button button-light button-small"
            onClick={onGetStarted}
          >
            Get started <span aria-hidden="true">↗</span>
          </button>
        </div>

        <button
          className="menu-toggle"
          type="button"
          aria-label={mobileMenuOpen ? 'Close navigation' : 'Open navigation'}
          aria-expanded={mobileMenuOpen}
          aria-controls="amu-mobile-nav"
          onClick={() => setMobileMenuOpen((v) => !v)}
        >
          <span />
          <span />
        </button>
      </header>

      <nav className="mobile-nav" id="amu-mobile-nav" aria-label="Mobile navigation" hidden={!mobileMenuOpen}>
        <a href="#home" onClick={(e) => { e.preventDefault(); scrollToSection('home'); }}>Home</a>
        <a href="#platform" onClick={(e) => { e.preventDefault(); scrollToSection('platform'); }}>Platform</a>
        <a href="#features" onClick={(e) => { e.preventDefault(); scrollToSection('features'); }}>Features</a>
        <a href="#solutions" onClick={(e) => { e.preventDefault(); scrollToSection('solutions'); }}>Solutions</a>
        <a href="#about" onClick={(e) => { e.preventDefault(); scrollToSection('about'); }}>About</a>
        <div style={{ flexWrap: 'wrap' }}>
          <button
            className="theme-toggle"
            type="button"
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            onClick={toggleTheme}
          >
            {isDark ? <Sun size={14} aria-hidden="true" /> : <Moon size={14} aria-hidden="true" />}
            {isDark ? 'Light mode' : 'Dark mode'}
          </button>
          <button type="button" className="button button-quiet" onClick={onSignIn}>
            Sign in
          </button>
          <button type="button" className="button button-light" onClick={onGetStarted}>
            Get started <span aria-hidden="true">↗</span>
          </button>
        </div>
      </nav>

      <main>
        {/* HERO */}
        <section className="hero section-wrap" id="home">
          <div className="hero-copy reveal is-visible">
            <div className="eyebrow-pill">
              <span className="pulse-dot" /> AI-powered sales &amp; tender intelligence
            </div>
            <h1>
              From first request to <span className="gradient-text">winning proposals.</span>
            </h1>
            <p className="hero-lede">
              Discover opportunities, analyze complex RFPs &amp; RFQs, check stock and product compatibility, and prepare quotations or bid documents — all in one intelligent workspace.
            </p>
            <div className="hero-actions">
              <button type="button" className="button button-light" onClick={onGetStarted}>
                Explore the platform <span aria-hidden="true">↘</span>
              </button>
              <a
                className="button button-outline"
                href="#workflow"
                onClick={(e) => {
                  e.preventDefault();
                  scrollToSection('workflow');
                }}
              >
                <span className="play-icon" aria-hidden="true">▶</span> See how it works
              </a>
            </div>
            <div className="trust-line">
              <span className="trust-mark" aria-hidden="true">✳</span>
              <span>One platform. Every department. Complete sales &amp; tender lifecycle.</span>
            </div>
          </div>

          <div className="hero-visual reveal is-visible" aria-label="Illustrative Sales Intelligence dashboard preview">
            <div className="orb orb-a" aria-hidden="true" />
            <div className="orb orb-b" aria-hidden="true" />
            <div className="dashboard-window">
              <div className="window-top">
                <div className="window-dots"><i /><i /><i /></div>
                <span className="preview-label">
                  <span className="live-dot" /> ALTA Sales Intelligence <em>Illustrative preview</em>
                </span>
                <span className="window-menu">•••</span>
              </div>
              <div className="preview-body">
                <aside className="preview-sidebar">
                  <div className="preview-logo">
                    <span className="preview-logo-badge">
                      <img src={ALTA_LOGO_SRC} alt="" />
                    </span>
                    Sales AI
                  </div>
                  <div className="preview-nav active"><b>◫</b> Home</div>
                  <div className="preview-nav"><b>⌁</b> Opportunities</div>
                  <div className="preview-nav"><b>▤</b> Solutions</div>
                  <div className="preview-nav"><b>✓</b> Compliance</div>
                  <div className="preview-nav"><b>◷</b> Inventory</div>
                  <div className="preview-side-foot">
                    <div className="mini-user">AC</div>
                    <span>Department view</span>
                  </div>
                </aside>
                <div className="preview-main">
                  <div className="preview-heading">
                    <div>
                      <small>COMMERCIAL WORKSPACE</small>
                      <h3>Good morning, Team <span>✦</span></h3>
                      <p>Here’s what’s moving across your pipeline today.</p>
                    </div>
                    <button type="button" className="preview-add" aria-label="Open platform" onClick={onSignIn}>＋</button>
                  </div>
                  <div className="preview-stats">
                    <div><small>Active tenders</small><strong>24</strong><span className="stat-spark">↗ 12%</span></div>
                    <div><small>Pending reviews</small><strong>08</strong><span className="stat-note">Across teams</span></div>
                    <div><small>Checklist progress</small><strong>76%</strong><div className="tiny-progress"><i /></div></div>
                    <div><small>Upcoming deadlines</small><strong>05</strong><span className="stat-warn">Next 7 days</span></div>
                  </div>
                  <div className="preview-content-grid">
                    <div className="tender-preview-card">
                      <div className="card-heading">
                        <div>
                          <small>PRIORITY OPPORTUNITY</small>
                          <span className="status-chip">In preparation</span>
                        </div>
                        <button type="button" aria-label="Preview options">···</button>
                      </div>
                      <h4>Enterprise Network &amp; Power Upgrade</h4>
                      <p>Demo Commercial Client <span>·</span> RFP/2026/014</p>
                      <div className="department-progress">
                        <div className="dept-line"><span><i className="dept-icon blue">I</i> ICT Solutions</span><b>82%</b><div className="line-track"><i style={{ width: '82%' }} /></div></div>
                        <div className="dept-line"><span><i className="dept-icon violet">S</i> Software</span><b>68%</b><div className="line-track"><i style={{ width: '68%' }} /></div></div>
                        <div className="dept-line"><span><i className="dept-icon cyan">A</i> AI Solutions</span><b>74%</b><div className="line-track"><i style={{ width: '74%' }} /></div></div>
                        <div className="dept-line"><span><i className="dept-icon amber">H</i> Hardware</span><b>55%</b><div className="line-track"><i style={{ width: '55%' }} /></div></div>
                      </div>
                      <div className="tender-foot">
                        <span>◷ Closes Jan 15, 2027</span>
                        <div className="avatar-row"><i>SM</i><i>KT</i><i>LM</i><b>+3</b></div>
                      </div>
                    </div>
                    <div className="ai-preview-card">
                      <div className="ai-card-head">
                        <span className="ai-symbol">✦</span>
                        <span><small>QELEM AI</small><b>RFP analysis complete</b></span>
                        <span className="ready-dot" />
                      </div>
                      <div className="ai-kpis">
                        <div><strong>42</strong><small>Checklist<br />items</small></div>
                        <div><strong>12</strong><small>Mandatory<br />clauses</small></div>
                      </div>
                      <div className="ai-divider" />
                      <div className="ai-row"><span>◉</span> Matched products <b>6</b></div>
                      <div className="ai-row"><span>▤</span> Supporting docs <b>8</b></div>
                      <div className="ai-citation"><span>✦</span> Every requirement links to its source clause</div>
                      <small className="sample-note">Illustrative preview · Human review required</small>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div className="float-note float-note-left">
              <span className="float-icon">✓</span>
              <span><b>Requirements mapped</b><small>Source-linked and reviewable</small></span>
            </div>
            <div className="float-note float-note-right">
              <span className="float-icon purple">✦</span>
              <span><b>Team aligned</b><small>One shared sales workspace</small></span>
            </div>
          </div>

          <div className="hero-bottom-rule">
            <span>Built for teams preparing complex ICT solutions &amp; multi-department bids</span>
            <div className="rule-line" />
            <span className="rule-stars">✦ &nbsp; ✦ &nbsp; ✦</span>
          </div>
        </section>

        {/* CAPABILITY TICKER */}
        <section className="ticker-section" aria-label="Platform capabilities">
          <div className="ticker-heading">Everything your commercial team needs</div>
          <div className="ticker-window">
            <div className="ticker-track" aria-hidden="true">
              {[0, 1].map((dup) => (
                <React.Fragment key={dup}>
                  <span><b>⌕</b> Tender discovery</span><i />
                  <span><b>✦</b> AI RFP &amp; RFQ analysis</span><i />
                  <span><b>☷</b> Compliance checklist</span><i />
                  <span><b>◎</b> Product compatibility</span><i />
                  <span><b>▤</b> Bid document drafts</span><i />
                  <span><b>◒</b> Editable quotations</span><i />
                  <span><b>✓</b> Inventory &amp; warranties</span><i />
                  <span><b>↗</b> Approval workflows</span><i />
                </React.Fragment>
              ))}
            </div>
          </div>
        </section>

        {/* PLATFORM FEATURES */}
        <section className="section section-wrap" id="platform">
          <div className="section-heading reveal">
            <div className="section-kicker">A connected operating system for ICT sales</div>
            <h2>One platform. <span className="gradient-text">Complete sales &amp; tender lifecycle.</span></h2>
            <p>Bring customer follow-ups, technical solutions, stock checks, and bid preparation into one connected workspace.</p>
          </div>
          <div className="feature-grid" id="features">
            <article className="feature-card reveal">
              <div className="feature-top">
                <span className="feature-icon blue-icon">
                  <svg viewBox="0 0 24 24"><circle cx="10.8" cy="10.8" r="6.5" /><path d="m16 16 5 5M10.8 7.5v6.6M7.5 10.8h6.6" /></svg>
                </span>
                <span className="feature-index">01 / DISCOVER</span>
              </div>
              <h3>Opportunity discovery</h3>
              <p>Discover tenders from procurement portals and track saved opportunities in one centralized pipeline.</p>
              <ul>
                <li>Tender website monitoring</li>
                <li>Customer intake &amp; dedupe</li>
                <li>Follow-up scheduling</li>
                <li>Attached tender solutions</li>
              </ul>
              <button type="button" onClick={onSignIn} className="card-link" style={{ background: 'none', border: 0, cursor: 'pointer', padding: 0 }}>
                Explore opportunities <span>↗</span>
              </button>
              <div className="card-glow blue-glow" />
            </article>

            <article className="feature-card reveal">
              <div className="feature-top">
                <span className="feature-icon violet-icon">
                  <svg viewBox="0 0 24 24"><path d="M12 3 14 8l5 2-5 2-2 5-2-5-5-2 5-2 2-5ZM19 15l1 2.5 2.5 1-2.5 1L19 22l-1-2.5-2.5-1 2.5-1L19 15Z" /><circle cx="12" cy="10" r="1" /></svg>
                </span>
                <span className="feature-index">02 / UNDERSTAND</span>
              </div>
              <h3>AI-powered RFP analysis</h3>
              <p>Turn uploaded RFPs and RFQs into structured checklists with traceable source references.</p>
              <ul>
                <li>PDF, TXT, MD &amp; OCR support</li>
                <li>Auto RFP vs RFQ routing</li>
                <li>Qelem AI product guidance</li>
                <li>Human-reviewed checklists</li>
              </ul>
              <a href="#ai-analysis" className="card-link" onClick={(e) => { e.preventDefault(); scrollToSection('ai-analysis'); }}>
                See analysis preview <span>↗</span>
              </a>
              <div className="card-glow violet-glow" />
            </article>

            <article className="feature-card reveal">
              <div className="feature-top">
                <span className="feature-icon cyan-icon">
                  <svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="2.3" /><circle cx="5" cy="18" r="2.3" /><circle cx="19" cy="18" r="2.3" /><path d="M12 7.5v4M10.6 12.8l-4.2 3.1M13.4 12.8l4.2 3.1M7.5 18h9" /></svg>
                </span>
                <span className="feature-index">03 / VALIDATE</span>
              </div>
              <h3>Solutions &amp; compatibility</h3>
              <p>Coordinate department teams and catch sizing, rack, power, and lifecycle issues before quoting.</p>
              <ul>
                <li>UPS &amp; rack fit checks</li>
                <li>Plain-English issue alerts</li>
                <li>Alternative SKU suggestions</li>
                <li>Department-scoped catalogs</li>
              </ul>
              <a href="#solutions" className="card-link" onClick={(e) => { e.preventDefault(); scrollToSection('solutions'); }}>
                Meet the workflow <span>↗</span>
              </a>
              <div className="card-glow cyan-glow" />
            </article>

            <article className="feature-card reveal">
              <div className="feature-top">
                <span className="feature-icon blue-icon">
                  <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5" /><path d="m15 15 2 2 4-4" /></svg>
                </span>
                <span className="feature-index">04 / DELIVER</span>
              </div>
              <h3>Bid docs &amp; warranties</h3>
              <p>Draft multi-page bid documents, prepare editable quotations, and track sold equipment warranties.</p>
              <ul>
                <li>Paginated bid doc previews</li>
                <li>PDF &amp; ZIP package export</li>
                <li>Manufacturer &amp; company warranty</li>
                <li>Demo invoices &amp; tracking</li>
              </ul>
              <a href="#documents" className="card-link" onClick={(e) => { e.preventDefault(); scrollToSection('documents'); }}>
                Explore document control <span>↗</span>
              </a>
              <div className="card-glow blue-glow" />
            </article>
          </div>
        </section>

        {/* 10-STAGE WORKFLOW */}
        <section className="section workflow-section" id="workflow">
          <div className="section-wrap">
            <div className="section-heading reveal">
              <div className="section-kicker">One workspace, every commercial step</div>
              <h2>From opportunity to delivery.<br /><span className="gradient-text">Every step connected.</span></h2>
              <p>Move deals forward with clear ownership, supporting evidence, and human approvals at every stage.</p>
            </div>
            <div className="workflow-layout reveal">
              <div className="workflow-stages" role="tablist" aria-label="Sales & tender lifecycle stages">
                {LIFECYCLE_STAGES.map((stage, idx) => (
                  <button
                    key={stage.title}
                    type="button"
                    className={`stage${idx === stageIndex ? ' active' : ''}`}
                    role="tab"
                    aria-selected={idx === stageIndex}
                    tabIndex={idx === stageIndex ? 0 : -1}
                    onClick={() => setStageIndex(idx)}
                    onKeyDown={(e) => handleStageKeyDown(e, idx)}
                  >
                    <span className="stage-no">{String(idx + 1).padStart(2, '0')}</span>
                    <span>
                      <b>{stage.title}</b>
                      <small>{stage.points[0]}</small>
                    </span>
                    <span className="stage-arrow">↗</span>
                  </button>
                ))}
              </div>
              <div className="stage-detail" role="tabpanel" aria-live="polite">
                <div className="detail-glow" />
                <div className="detail-top">
                  <span className="detail-icon">{activeStage.icon}</span>
                  <span className="detail-count">STAGE {String(stageIndex + 1).padStart(2, '0')} / 10</span>
                </div>
                <h3>{activeStage.title}</h3>
                <p>{activeStage.copy}</p>
                <div className="detail-points">
                  {activeStage.points.map((pt) => (
                    <span key={pt}><i>✓</i> {pt}</span>
                  ))}
                </div>
                <div className="detail-progress">
                  <div>
                    <span>Lifecycle visibility</span>
                    <b>{stagePercent}%</b>
                  </div>
                  <div className="progress-track">
                    <i style={{ width: `${stagePercent}%` }} />
                  </div>
                </div>
                <div className="detail-illustration">
                  <span className="ill-node node-a">{String(Math.max(1, stageIndex)).padStart(2, '0')}</span>
                  <span className="ill-line" />
                  <span className="ill-node node-b">{String(stageIndex + 1).padStart(2, '0')}</span>
                  <span className="ill-line" />
                  <span className="ill-node node-c">{String(Math.min(10, stageIndex + 2)).padStart(2, '0')}</span>
                  <span className="ill-glow" />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* DEPARTMENT COLLABORATION */}
        <section className="section section-wrap" id="solutions">
          <div className="section-heading reveal">
            <div className="section-kicker">Designed for cross-functional teams</div>
            <h2>Every department.<br /><span className="gradient-text">One connected workflow.</span></h2>
            <p>Keep products, inventory, customer follow-ups, and tender preparation organized around each team.</p>
          </div>
          <div className="department-layout reveal">
            <div className="department-grid">
              {(
                [
                  { key: 'sales' as const, label: 'Sales', icon: '↗', cls: 'sales-icon', desc: 'Discover opportunities, evaluate tenders, manage customers and quotations.' },
                  { key: 'ict' as const, label: 'ICT Solutions', icon: '⌘', cls: 'ict-icon', desc: 'Networking, enterprise servers, storage, cabling, and infrastructure bids.' },
                  { key: 'hardware' as const, label: 'Hardware Solutions', icon: '▣', cls: 'atm-icon', desc: 'Printers, laptops, monitors, UPS power protection, and consumables.' },
                  { key: 'software' as const, label: 'Software Solutions', icon: '{ }', cls: 'software-icon', desc: 'Operating systems, licensing, cybersecurity, and cloud subscriptions.' },
                  { key: 'ai' as const, label: 'AI Solutions', icon: '✦', cls: 'ai-icon', desc: 'AI-assisted RFP/RFQ checklists, Qelem chat, and grounded retrieval.' },
                  { key: 'strategy' as const, label: 'Business Strategy', icon: '∑', cls: 'finance-icon', desc: 'Strategic bids, executive insights, reporting, and multi-team growth.' },
                ] as const
              ).map((dept) => (
                <button
                  key={dept.key}
                  type="button"
                  className={`department-card${departmentKey === dept.key ? ' selected' : ''}`}
                  aria-pressed={departmentKey === dept.key}
                  onClick={() => setDepartmentKey(dept.key)}
                >
                  <span className={`department-icon ${dept.cls}`}>{dept.icon}</span>
                  <span className="department-copy">
                    <b>{dept.label}</b>
                    <small>{dept.desc}</small>
                  </span>
                  <span className="department-arrow">↗</span>
                </button>
              ))}
            </div>
            <div className="collaboration-visual">
              <div className="collab-heading">
                <span className="collab-live" /> SHARED WORKSPACE <small>LIVE VIEW</small>
              </div>
              <div className="orbit-map">
                <div className="orbit orbit-one" />
                <div className="orbit orbit-two" />
                <div className="orbit-center">
                  <span className="center-mark">AC</span>
                  <b>{activeDept.title}</b>
                  <small>{activeDept.copy}</small>
                </div>
                <span className={`orbit-node sales-node${departmentKey === 'sales' ? ' active' : ''}`} onClick={() => setDepartmentKey('sales')}>S</span>
                <span className={`orbit-node ict-node${departmentKey === 'ict' ? ' active' : ''}`} onClick={() => setDepartmentKey('ict')}>I</span>
                <span className={`orbit-node atm-node${departmentKey === 'hardware' ? ' active' : ''}`} onClick={() => setDepartmentKey('hardware')}>H</span>
                <span className={`orbit-node software-node${departmentKey === 'software' ? ' active' : ''}`} onClick={() => setDepartmentKey('software')}>{'{ }'}</span>
                <span className={`orbit-node ai-node${departmentKey === 'ai' ? ' active' : ''}`} onClick={() => setDepartmentKey('ai')}>✦</span>
                <span className={`orbit-node finance-node${departmentKey === 'strategy' ? ' active' : ''}`} onClick={() => setDepartmentKey('strategy')}>B</span>
                <span className="orbit-dash dash-one" />
                <span className="orbit-dash dash-two" />
              </div>
              <div className="workspace-activity">
                <div className="activity-avatars"><i>SM</i><i>KT</i><i>LM</i><i>SA</i><b>+2</b></div>
                <span>Ownership, stock, and checklists in one place</span>
                <span className="activity-check">✓</span>
              </div>
              <div className="illustrative-label">Illustrative workspace preview</div>
            </div>
          </div>
        </section>

        {/* AI RFP ANALYSIS */}
        <section className="section ai-section" id="ai-analysis">
          <div className="section-wrap">
            <div className="section-heading reveal">
              <div className="section-kicker">Traceable intelligence, human reviewed</div>
              <h2>Let AI handle the complexity<br />of <span className="gradient-text">tender documents.</span></h2>
              <p>Turn long RFPs and RFQs into structured checklists your team can review, match to stock, and act on.</p>
            </div>
            <div className="analysis-layout reveal">
              <div className="rfp-preview">
                <div className="rfp-toolbar">
                  <span className="file-badge">PDF</span>
                  <b>RFP_Enterprise_Infrastructure.pdf</b>
                  <span className="rfp-page">18 / 64</span>
                </div>
                <div className="rfp-paper">
                  <div className="paper-kicker">SECTION III · QUALIFICATION AND ELIGIBILITY</div>
                  <h4>Manufacturer Authorization</h4>
                  <p>All bidders shall submit a valid authorization from the manufacturer or its authorized representative, confirming the bidder&apos;s eligibility to provide and support the proposed equipment.</p>
                  <div className="highlight-clause">
                    <span className="clause-marker">CLAUSE 8.4</span>
                    <p>The bidder <mark>must provide a Manufacturer Authorization Letter</mark> applicable to this tender and signed by an authorized representative.</p>
                  </div>
                  <div className="paper-lines"><i /><i /><i /></div>
                  <div className="paper-foot"><span>Page 18</span><span>Sample RFP excerpt · Illustrative</span></div>
                </div>
                <div className="doc-corner">✦ Source-linked preview</div>
              </div>
              <div className="analysis-panel">
                <div className="analysis-panel-top">
                  <div className="ai-badge">✦</div>
                  <div><small>AI ANALYSIS PREVIEW</small><b>Checklist extracted</b></div>
                  <span className="analysis-status"><i /> Illustrative</span>
                </div>
                <div className="analysis-intro">Example findings from an uploaded document. A team member verifies every item.</div>
                <div className="analysis-metrics">
                  <div><strong>42</strong><small>Items<br />extracted</small></div>
                  <div><strong>12</strong><small>Mandatory<br />clauses</small></div>
                  <div><strong>08</strong><small>Admin<br />requirements</small></div>
                  <div><strong>20</strong><small>Technical<br />specs</small></div>
                </div>
                <div className="extracted-requirement">
                  <div className="req-top">
                    <span className="req-category">MANDATORY · SALES / ICT</span>
                    <span className="req-pending"><i /> Pending verification</span>
                  </div>
                  <b>Manufacturer Authorization Letter</b>
                  <p>Provide authorization applicable to the tender and signed by an authorized representative.</p>
                  <div className="req-source">
                    <span>Source</span>
                    <b>RFP document · Page 18 · Clause 8.4</b>
                    <a href="#documents" onClick={(e) => { e.preventDefault(); scrollToSection('documents'); }}>↗</a>
                  </div>
                </div>
                <div className="analysis-foot">
                  <span className="mini-spark">✦</span> AI assists analysis. It does not approve compliance or replace human review.
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* DOCUMENT REPOSITORY */}
        <section className="section section-wrap" id="documents">
          <div className="section-heading reveal">
            <div className="section-kicker">One trusted source for company evidence</div>
            <h2>Your company documents.<br /><span className="gradient-text">Always organized.</span></h2>
            <p>Stop digging through folders and repeatedly hunting down datasheets, licenses, and RFPs.</p>
          </div>
          <div className="documents-layout reveal">
            <div className="repository">
              <div className="repo-sidebar">
                <div className="repo-title"><span>▤</span> Knowledge Library</div>
                <label className="repo-search">
                  ⌕{' '}
                  <input
                    type="search"
                    value={repoSearch}
                    onChange={(e) => setRepoSearch(e.target.value)}
                    placeholder="Search documents"
                    aria-label="Search illustrative documents"
                  />
                  <kbd>⌘ K</kbd>
                </label>
                <div className="repo-section-label">FOLDERS <span>＋</span></div>
                {Object.keys(REPOSITORY_DOCS).map((folder) => (
                  <button
                    key={folder}
                    type="button"
                    className={`repo-folder${activeFolder === folder ? ' active' : ''}`}
                    onClick={() => setActiveFolder(folder)}
                  >
                    <span>▰</span> {folder} <b>{FOLDER_COUNTS[folder]}</b>
                  </button>
                ))}
                <div className="repo-storage">
                  <div><span>Indexed docs</span><b>64%</b></div>
                  <div className="storage-track"><i /></div>
                  <small>Hybrid search ready</small>
                </div>
              </div>
              <div className="repo-content">
                <div className="repo-content-head">
                  <div>
                    <small>KNOWLEDGE LIBRARY / <span>{activeFolder.toUpperCase()}</span></small>
                    <h3>Reusable company evidence</h3>
                  </div>
                  <button type="button" onClick={onSignIn} className="repo-upload" style={{ cursor: 'pointer' }}>
                    Open document center ↗
                  </button>
                </div>
                <div className="repo-table-head">
                  <span>DOCUMENT</span><span>CATEGORY</span><span>VERSION</span><span>STATUS</span><span>VALID UNTIL</span>
                </div>
                <div className="repo-doc-list">
                  {filteredRepoDocs.length > 0 ? (
                    filteredRepoDocs.map(([name, meta, category, version, status, expiry, type]) => (
                      <div key={name} className="repo-doc">
                        <span className={`doc-kind ${type}`}>{type === 'pdf' ? 'PDF' : 'DOC'}</span>
                        <span className="repo-doc-name">
                          <b>{name}</b>
                          <small>{meta}</small>
                        </span>
                        <span className="repo-category">{category}</span>
                        <span className="version-pill">{version}</span>
                        <span className={status === 'Review due' ? 'review-pill' : 'verified-pill'}>
                          {status === 'Review due' ? '◷ Review due' : `✓ ${status}`}
                        </span>
                        <span className="expiry">{expiry}</span>
                      </div>
                    ))
                  ) : (
                    <div className="repo-empty">No illustrative documents match that search.</div>
                  )}
                </div>
                <div className="repo-footer">
                  <span>Showing illustrative repository items</span>
                  <button type="button" onClick={onSignIn} style={{ background: 'none', border: 0, cursor: 'pointer', color: '#a4c5ff' }}>
                    Open document center <span>↗</span>
                  </button>
                </div>
              </div>
            </div>
            <div className="reuse-flow">
              <div><span className="reuse-icon">⌕</span><b>Requirement identified</b><small>RFP asks for evidence</small></div>
              <i>→</i>
              <div><span className="reuse-icon">▤</span><b>Library match</b><small>Find a current version</small></div>
              <i>→</i>
              <div><span className="reuse-icon">✓</span><b>Human validation</b><small>Confirm before reuse</small></div>
              <i>→</i>
              <div><span className="reuse-icon">↗</span><b>Solution &amp; bid doc</b><small>Attach with citation</small></div>
            </div>
          </div>
        </section>

        {/* WHY SECTION */}
        <section className="section why-section" id="about">
          <div className="section-wrap why-layout">
            <div className="why-copy reveal">
              <div className="section-kicker">Built for the realities of ICT sales</div>
              <h2>Built for the complexity of <span className="gradient-text">enterprise solutions.</span></h2>
              <p>One dependable place to coordinate customers, products, stock, compliance checks, and final bid packages.</p>
              <div className="why-list">
                <div><span>01</span><b>Centralized opportunity &amp; customer tracking</b><small>Keep prospects, follow-ups, RFPs, and saved tenders connected in one place.</small></div>
                <div><span>02</span><b>AI-assisted document &amp; compatibility checks</b><small>Checklists retain page references and product checks flag real sizing or lifecycle issues.</small></div>
                <div><span>03</span><b>Reusable company knowledge</b><small>Datasheets and compliance evidence stay searchable and department-scoped.</small></div>
                <div><span>04</span><b>Controlled approvals &amp; audit trail</b><small>Track decisions, user access, and warranty dates with full accountability.</small></div>
              </div>
              <button type="button" className="button button-outline" onClick={onGetStarted}>
                Explore the workspace <span>↗</span>
              </button>
            </div>
            <div className="why-visual reveal">
              <div className="why-orbit orbit-large" />
              <div className="why-orbit orbit-small" />
              <div className="why-center">
                <span className="center-mark large">AC</span>
                <b>Complete sales<br />lifecycle</b>
                <small>One source of truth</small>
              </div>
              <div className="why-satellite sat-one"><span>⌕</span><b>Discover</b></div>
              <div className="why-satellite sat-two"><span>✦</span><b>Analyze</b></div>
              <div className="why-satellite sat-three"><span>◎</span><b>Validate</b></div>
              <div className="why-satellite sat-four"><span>✓</span><b>Deliver</b></div>
              <div className="stats-strip">
                <div><b>6</b><small>Connected<br />departments</small></div>
                <div><b>1</b><small>Unified<br />workspace</small></div>
                <div><b>100%</b><small>Workflow<br />visibility</small></div>
              </div>
              <span className="illustrative-label stats-note">Illustrative product concepts, not customer results</span>
            </div>
          </div>
        </section>

        {/* SECURITY */}
        <section className="section section-wrap security-section" id="security">
          <div className="section-heading reveal">
            <div className="section-kicker">Security and control by design</div>
            <h2>Enterprise collaboration.<br /><span className="gradient-text">Controlled access.</span></h2>
            <p>Give each team the information it needs while keeping sensitive pricing, PII, and drafts governed.</p>
          </div>
          <div className="security-grid reveal">
            <article><span className="security-icon">⌘</span><b>Role-based access</b><small>Match actions to a person&apos;s responsibility.</small></article>
            <article><span className="security-icon">◎</span><b>Department permissions</b><small>Scope catalogs, RFPs, and quotes by team.</small></article>
            <article><span className="security-icon">▤</span><b>Document versions</b><small>Keep source files and working drafts traceable.</small></article>
            <article><span className="security-icon">✓</span><b>Approval records</b><small>Record reviewers, decisions, and draft status.</small></article>
            <article><span className="security-icon">◷</span><b>Activity audit trail</b><small>Log user, group, and configuration changes.</small></article>
            <article><span className="security-icon">◇</span><b>Protected credentials</b><small>Keep server keys and data behind controlled access.</small></article>
          </div>
        </section>

        {/* FINAL CTA */}
        <section className="final-cta section-wrap" id="contact">
          <div className="cta-glow" aria-hidden="true" />
          <div className="cta-content reveal">
            <span className="cta-kicker"><i /> THE WORKFLOW IS READY FOR YOUR TEAM</span>
            <h2>Transform the way your team <span className="gradient-text">prepares solutions.</span></h2>
            <p>Bring your customers, products, documents, and tender workflows together in one intelligent platform.</p>
            <div className="hero-actions">
              <button type="button" className="button button-light" onClick={onGetStarted}>
                Open Sales Intelligence <span aria-hidden="true">↗</span>
              </button>
              <a className="button button-outline" href="#features" onClick={(e) => { e.preventDefault(); scrollToSection('features'); }}>
                Explore features <span aria-hidden="true">↗</span>
              </a>
            </div>
            <small>Access is managed by your workspace administrator.</small>
          </div>
        </section>
      </main>

      <footer className="site-footer section-wrap">
        <div className="footer-main">
          <div className="footer-brand">
            <a className="brand" href="#home" onClick={(e) => { e.preventDefault(); scrollToSection('home'); }}>
              <span className="brand-logo-badge">
                <img src={ALTA_LOGO_SRC} alt="ALTA Computec" />
              </span>
              <span className="brand-copy">
                <strong>Sales <span>Intelligence</span></strong>
                <small>AI commercial &amp; tender platform</small>
              </span>
            </a>
            <p>Intelligent sales, compatibility, and tender lifecycle management for ALTA Computec teams.</p>
          </div>
          <div className="footer-column">
            <b>Platform</b>
            <a href="#platform" onClick={(e) => { e.preventDefault(); scrollToSection('platform'); }}>Overview</a>
            <a href="#features" onClick={(e) => { e.preventDefault(); scrollToSection('features'); }}>Features</a>
            <a href="#workflow" onClick={(e) => { e.preventDefault(); scrollToSection('workflow'); }}>Workflow</a>
            <a href="#solutions" onClick={(e) => { e.preventDefault(); scrollToSection('solutions'); }}>Departments</a>
            <a href="#documents" onClick={(e) => { e.preventDefault(); scrollToSection('documents'); }}>Knowledge Library</a>
          </div>
          <div className="footer-column">
            <b>Company</b>
            <a href="#about" onClick={(e) => { e.preventDefault(); scrollToSection('about'); }}>About the Platform</a>
            <a href="#contact" onClick={(e) => { e.preventDefault(); scrollToSection('contact'); }}>Contact / access</a>
            <a href="#security" onClick={(e) => { e.preventDefault(); scrollToSection('security'); }}>Security</a>
          </div>
          <div className="footer-column">
            <b>Account</b>
            <button type="button" onClick={onSignIn} style={{ background: 'none', border: 0, cursor: 'pointer', padding: 0, width: 'max-content', color: '#8895ae', fontSize: 9 }}>
              Sign in
            </button>
            <button type="button" onClick={onGetStarted} style={{ background: 'none', border: 0, cursor: 'pointer', padding: 0, width: 'max-content', color: '#8895ae', fontSize: 9 }}>
              Get started
            </button>
          </div>
        </div>
        <div className="footer-bottom">
          <span>© 2026 ALTA Computec Sales Intelligence. Illustrative landing preview.</span>
          <div>
            <a href="#security" onClick={(e) => { e.preventDefault(); scrollToSection('security'); }}>Privacy</a>
            <a href="#security" onClick={(e) => { e.preventDefault(); scrollToSection('security'); }}>Terms</a>
            <a href="#top" onClick={(e) => { e.preventDefault(); scrollToSection('home'); }}>Back to top ↑</a>
          </div>
        </div>
      </footer>

      {/* Public Product Guide Widget (offline curated answers; no backend auth required) */}
      <div className="assistant-widget">
        <span className="assistant-tooltip" role="status">Ask about Sales Intelligence</span>
        <button
          className="assistant-launch"
          type="button"
          aria-label="Ask about Sales Intelligence"
          aria-expanded={guideOpen}
          onClick={() => setGuideOpen((v) => !v)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m12 2 2.1 6.3L20 10.5l-5.9 2.2L12 19l-2.1-6.3L4 10.5l5.9-2.2L12 2Z" />
            <path d="m19 15 .9 2.2 2.1.8-2.1.9L19 21l-.9-2.1-2.1-.9 2.1-.8L19 15Z" />
          </svg>
          <span className="assistant-launch-ping" />
        </button>

        <section
          className="assistant-panel"
          role="dialog"
          aria-modal="false"
          aria-label="Product Guide"
          hidden={!guideOpen}
        >
          <header className="assistant-header">
            <span className="assistant-avatar" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="m12 2 2 6 6 2-6 2-2 6-2-6-6-2 6-2 2-6Z" />
                <path d="m19 15 .8 2.2 2.2.8-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z" />
              </svg>
            </span>
            <div className="assistant-heading-copy">
              <b>Product Guide</b>
              <span>Quick platform overview</span>
            </div>
            <span className="assistant-status ready"><i /><span>Ready</span></span>
            <div className="assistant-header-actions">
              <button type="button" aria-label="Clear chat" title="Clear chat" onClick={() => setGuideMessages([])}>↺</button>
              <button type="button" aria-label="Close guide" title="Close" onClick={() => setGuideOpen(false)}>×</button>
            </div>
          </header>

          <div className="assistant-messages" role="log" aria-live="polite">
            <div className="assistant-welcome">
              <span className="welcome-spark">✦</span>
              <p>Hello! I can give you a quick overview of ALTA Sales Intelligence, its workflows, departments, and document tools.</p>
            </div>

            {guideMessages.map((msg) => (
              <div key={msg.id} className={`assistant-message ${msg.role}`}>
                {msg.role === 'assistant' && <span className="assistant-message-mark">✦</span>}
                <div className="assistant-message-body">
                  {msg.text.split(/\n\s*\n/).map((block, bIdx) => {
                    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
                    if (lines.length > 0 && lines.every((l) => l.startsWith('- '))) {
                      return (
                        <ul key={bIdx}>
                          {lines.map((l, lIdx) => <li key={lIdx}>{l.slice(2)}</li>)}
                        </ul>
                      );
                    }
                    return <p key={bIdx}>{block}</p>;
                  })}
                </div>
              </div>
            ))}

            <div className="assistant-suggestions" aria-label="Suggested questions">
              <span>Try asking</span>
              {GUIDE_SUGGESTIONS.map((q) => (
                <button key={q} type="button" onClick={() => askGuide(q)}>
                  {q}
                </button>
              ))}
            </div>
            <div ref={msgEndRef} />
          </div>

          <form
            className="assistant-compose"
            onSubmit={(e) => {
              e.preventDefault();
              askGuide(guideInput);
            }}
          >
            <label className="sr-only" htmlFor="amu-guide-input">Ask about the platform</label>
            <textarea
              id="amu-guide-input"
              rows={1}
              maxLength={400}
              value={guideInput}
              onChange={(e) => setGuideInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  askGuide(guideInput);
                }
              }}
              placeholder="Ask about features..."
            />
            <button className="assistant-send" type="submit" aria-label="Send question">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="m4 4 16 8-16 8 3-8-3-8Z" />
                <path d="M7 12h13" />
              </svg>
            </button>
            <small>Product overview only · No chat history is saved</small>
          </form>
        </section>
      </div>
    </div>
  );
};
