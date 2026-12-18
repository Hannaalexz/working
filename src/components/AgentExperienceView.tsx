import {
  Activity,
  ArrowRight,
  BarChart3,
  Boxes,
  Package,
  Sparkles,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import {
  AGENT_KEYS,
  canNavigateTo,
  getVisibleAdminNavigation,
  getVisibleNavigation,
  type AgentKey,
  type NavigationKey,
} from '../navigation.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import { EnterpriseRole, type DomainReadinessEntry, type RolePermissions } from '../types/enterprise.ts';
import {
  KpiCard,
  PageHeader,
  StatusBadge,
  SystemNotice,
} from './ui/WorkspacePrimitives.tsx';

interface AgentExperienceProps {
  agent: AgentKey;
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions: RolePermissions;
  allowedAgents?: AgentKey[];
  branchFilter: string;
  onOpenDetail: (key: NavigationKey) => void;
  onAsk: (prompt: string) => void;
}

interface TaskCard {
  title: string;
  description: string;
  destination: NavigationKey;
}

interface AgentDefinition {
  title: string;
  purpose: string;
  tasks: TaskCard[];
  questions: string[];
}

const AGENTS: Record<AgentKey, AgentDefinition> = {
  sales: {
    title: 'Sales Intelligence Agent',
    purpose: 'Find evidence-backed customer opportunities, understand sales trends, and prepare advisory quotations.',
    tasks: [
      { title: 'Review sales performance', description: 'See observed revenue, order trends, and the period covered.', destination: 'sales-performance' },
      { title: 'Find customer opportunities', description: 'Review purchase-history and replenishment signals with supporting evidence.', destination: 'sales-opportunities' },
      { title: 'Prepare a quotation draft', description: 'Build an advisory draft and run the existing pricing-policy validation.', destination: 'sales-quotations' },
    ],
    questions: [
      'Which customers should I follow up with, and what evidence supports it?',
      'What sales trend should I review in my authorized branch scope?',
      'Help me prepare an advisory quotation for a customer.',
    ],
  },
  product: {
    title: 'Product & Solution Agent',
    purpose: 'Find suitable products, compare options, and check whether a proposed solution fits the customer’s needs.',
    tasks: [
      { title: 'Find or compare products', description: 'Search specifications, alternatives, and related products in the authorized catalog.', destination: 'product-catalog' },
      { title: 'Build a customer solution', description: 'Add products and check what works together and what else may be needed.', destination: 'solution-builder' },
    ],
    questions: [
      'What information do you need to recommend a product?',
      'Compare suitable options for a customer requirement.',
      'What manufacturer documentation supports this recommendation?',
    ],
  },
  customer: {
    title: 'Customer Intelligence Agent',
    purpose: 'Understand customer purchasing behavior and identify evidence-based retention and repeat-purchase follow-ups.',
    tasks: [
      { title: 'Understand a customer', description: 'Review authorized purchase history, relationship details, and buying patterns.', destination: 'customer-360' },
      { title: 'Review retention signals', description: 'See observed activity indicators and missing history that affects confidence.', destination: 'customer-retention' },
      { title: 'Plan repeat purchases', description: 'Review evidence-based replenishment recommendations and their confidence.', destination: 'customer-replenishment' },
    ],
    questions: [
      'Which customers may need a follow-up based on recorded purchase history?',
      'Which repeat-purchase recommendations have the strongest evidence?',
      'What customer information is missing for a useful recommendation?',
    ],
  },
  inventory: {
    title: 'Inventory & Demand Agent',
    purpose: 'Review observed demand, forecast reliability, stock risk, and inventory positions before making a replenishment decision.',
    tasks: [
      { title: 'Review demand forecasts', description: 'Inspect the forecast horizon, trend, reliability, and data gaps.', destination: 'demand-forecast' },
      { title: 'Check stock health', description: 'Review branch-specific availability, shortages, slow-moving items, and stock cover.', destination: 'inventory-health' },
    ],
    questions: [
      'Which items need a stock review, and what evidence supports that?',
      'How reliable is the demand forecast for this product?',
      'Where is data insufficient to make an inventory decision?',
    ],
  },
  assets: {
    title: 'Asset & Service Intelligence Agent',
    purpose: 'Review recorded installed equipment, warranty evidence, lifecycle documentation, and available service history.',
    tasks: [
      { title: 'Review installed equipment', description: 'Find customer-linked asset records and inspect their provenance.', destination: 'hardware-assets' },
      { title: 'Check warranty and lifecycle', description: 'Review recorded dates and documented lifecycle evidence; unknowns stay unknown.', destination: 'warranty-lifecycle' },
      { title: 'Review service history', description: 'Inspect recorded service events without creating or changing repair work.', destination: 'service-history' },
    ],
    questions: [
      'Which recorded warranties need follow-up?',
      'What lifecycle evidence is available for this equipment?',
      'Is there documented repeat service history for this asset?',
    ],
  },
  executive: {
    title: 'Executive Intelligence Agent',
    purpose: 'Review a consolidated, source-aware view of business performance, risks, and management follow-ups.',
    tasks: [
      { title: 'Review business performance', description: 'Open the full cross-business overview, trends, and metric definitions.', destination: 'executive-overview' },
      { title: 'Open reports and analytics', description: 'Export supported reports from your authorized data scope.', destination: 'executive-reports' },
    ],
    questions: [
      'What are the most important evidence-backed priorities in this scope?',
      'Which indicators have missing data or limited reliability?',
      'Summarize observed sales, inventory, customer, and asset signals.',
    ],
  },
};

const ROLE_AGENT_ORDER: Record<EnterpriseRole, AgentKey[]> = {
  [EnterpriseRole.SYSTEM_ADMIN]: ['executive', 'sales', 'inventory', 'assets', 'customer', 'product'],
  [EnterpriseRole.EXECUTIVE]: ['executive', 'sales', 'inventory', 'customer', 'assets', 'product'],
  [EnterpriseRole.SALES_MANAGER]: ['sales', 'customer', 'executive', 'product', 'inventory', 'assets'],
  [EnterpriseRole.SALES_REP]: ['sales', 'product', 'customer', 'executive', 'inventory', 'assets'],
  [EnterpriseRole.INVENTORY_MANAGER]: ['inventory', 'executive', 'sales', 'customer', 'product', 'assets'],
  [EnterpriseRole.WAREHOUSE_OFFICER]: ['inventory', 'executive', 'product', 'customer', 'sales', 'assets'],
  [EnterpriseRole.PROCUREMENT_OFFICER]: ['inventory', 'executive', 'sales', 'product', 'customer', 'assets'],
  [EnterpriseRole.CRM_MANAGER]: ['customer', 'sales', 'product', 'executive', 'inventory', 'assets'],
  [EnterpriseRole.ASSET_MANAGER]: ['assets', 'customer', 'executive', 'product', 'inventory', 'sales'],
  [EnterpriseRole.SERVICE_TECH]: ['assets', 'product', 'customer', 'inventory', 'executive', 'sales'],
  [EnterpriseRole.FINANCE_OFFICER]: ['executive', 'sales', 'inventory', 'customer', 'product', 'assets'],
  [EnterpriseRole.AUDITOR]: ['executive', 'inventory', 'sales', 'customer', 'product', 'assets'],
};

function formatCurrency(value: number): string {
  return new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(value);
}

function insightCards(
  agent: AgentKey,
  data: WorkspaceDataset,
  permissions: RolePermissions,
): Array<{
  label: string;
  value: string | number;
  subtext: string;
  tone?: 'neutral' | 'info' | 'success' | 'warning' | 'danger';
}> {
  const summary = data.metricsSummary;
  switch (agent) {
    case 'sales':
      return summary
        ? [
            {
              label: 'Observed sales',
              value: permissions.viewCostsAndMargins
                ? formatCurrency(summary.sales.revenue)
                : 'Restricted',
              subtext: permissions.viewCostsAndMargins
                ? `${summary.sales.orderCount} recorded orders`
                : `${summary.sales.orderCount} recorded orders · revenue redacted for role`,
            },
            {
              label: 'Quotation conversion',
              value:
                summary.sales.quotationConversionPct === null
                  ? 'Not available'
                  : `${summary.sales.quotationConversionPct}%`,
              subtext: 'Calculated from recorded quotation statuses',
            },
          ]
        : [];
    case 'product':
      return [
        { label: 'Authorized catalog', value: data.products.length, subtext: 'Product records available in this workspace' },
        { label: 'Knowledge documents', value: data.knowledgeDocs.length, subtext: 'Authorized records; retrieval is checked when you ask' },
      ];
    case 'customer':
      return summary
        ? [
            { label: 'Customers in scope', value: summary.customers.totalCustomers, subtext: 'Server-authorized customer records' },
            { label: 'Declining activity signals', value: summary.customers.decliningCustomers, subtext: 'Observed purchase-interval indicators; not a churn prediction', tone: 'warning' },
          ]
        : [];
    case 'inventory':
      return summary
        ? [
            { label: 'Potential shortage signals', value: summary.inventory.potentialStockoutCount, subtext: 'Evidence-based indicators for review', tone: 'warning' },
            { label: 'Positions with insufficient data', value: summary.inventory.insufficientDataCount, subtext: 'Missing history or policy data limits assessment' },
          ]
        : [];
    case 'assets':
      return data.assets.length > 0 || data.serviceRecords.length > 0
        ? [
            { label: 'Asset records in scope', value: data.assets.length, subtext: 'Includes provenance labels; not proof of installation by itself' },
            { label: 'Recorded service history', value: data.serviceRecords.length, subtext: 'Available records only; coverage may be incomplete' },
          ]
        : [];
    case 'executive':
      return summary
        ? [
            {
              label: 'Observed sales',
              value: permissions.viewCostsAndMargins
                ? formatCurrency(summary.sales.revenue)
                : 'Restricted',
              subtext: permissions.viewCostsAndMargins
                ? `${summary.sales.orderCount} recorded orders`
                : `${summary.sales.orderCount} recorded orders · revenue redacted for role`,
            },
            { label: 'Inventory review signals', value: summary.inventory.potentialStockoutCount + summary.inventory.reorderRiskCount, subtext: 'Potential shortage and recorded reorder flags', tone: 'warning' },
          ]
        : [];
  }
}

const AGENT_READINESS_DOMAINS: Record<AgentKey, string[]> = {
  sales: ['salesOrders', 'quotations', 'customers'],
  product: ['products'],
  customer: ['customers', 'salesOrders'],
  inventory: ['inventory', 'purchaseOrders', 'salesOrders'],
  assets: ['assets', 'serviceRecords'],
  executive: ['salesOrders', 'quotations', 'customers', 'inventory', 'assets', 'serviceRecords'],
};

function getAgentReadinessEntries(agent: AgentKey, data: WorkspaceDataset): DomainReadinessEntry[] {
  const relevant = new Set(AGENT_READINESS_DOMAINS[agent]);
  return (data.provenance?.dataReadiness ?? []).filter((entry) => relevant.has(entry.domain));
}

function readinessTone(status: DomainReadinessEntry['status']): 'success' | 'warning' | 'danger' | 'neutral' {
  if (status === 'ready') return 'success';
  if (status === 'sparse') return 'warning';
  if (status === 'restricted' || status === 'missing-model') return 'danger';
  return 'neutral';
}

function sourceDescription(data: WorkspaceDataset, branchFilter: string): string {
  const source = data.provenance?.label ?? 'Authorized workspace data';
  const scope =
    branchFilter && branchFilter.toLowerCase() !== 'all'
      ? `branch ${branchFilter}`
      : 'all branches authorized for your account';
  return `${source}; ${scope}. Recommendations use only evidence returned for this scope.`;
}

export function CommandCenterView({
  role,
  permissions,
  allowedAgents,
  groupNames,
  dataReadiness,
  onOpen,
  onAsk,
}: {
  role: EnterpriseRole;
  permissions: RolePermissions;
  allowedAgents?: AgentKey[];
  groupNames?: string[];
  dataReadiness?: DomainReadinessEntry[];
  onOpen: (key: NavigationKey) => void;
  onAsk: (prompt: string) => void;
}) {
  const visible = getVisibleNavigation(permissions, role, allowedAgents);
  const availableAgents = AGENT_KEYS.filter((key) => visible.some((item) => item.key === key));
  const orderedAgents = ROLE_AGENT_ORDER[role].filter((key) => availableAgents.includes(key));
  const titles = PRIMARY_AGENT_TITLES;
  const incompleteDomains = (dataReadiness ?? []).filter((entry) => entry.status !== 'ready');
  const accessLabel = groupNames && groupNames.length > 0 ? groupNames.join(', ') : role;

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-blue-100 bg-gradient-to-r from-blue-50 to-white p-5 sm:p-7">
        <div className="max-w-3xl">
          <StatusBadge tone="info">AMU business agents</StatusBadge>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">
            Start with the business task
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Choose the team of insights you need, or ask AMU in everyday language. Your role and branch scope remain in force.
          </p>
          <button
            type="button"
            onClick={() => onAsk('Help me find the right AMU business agent for my question, then answer using only authorized evidence.')}
            className="mt-4 inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            <Sparkles className="h-4 w-4" />
            Ask AMU
          </button>
        </div>
      </section>

      <section aria-labelledby="agents-heading">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
              <h2 id="agents-heading" className="text-base font-semibold text-slate-900">Choose an agent</h2>
              <p className="mt-0.5 text-xs text-slate-500">Each agent brings related AMU tasks and information together.</p>
          </div>
          <StatusBadge tone="neutral">{accessLabel}</StatusBadge>
        </div>
        {orderedAgents.length === 0 ? (
          <SystemNotice tone="warning" title="Technical administration / restricted business access">
            Your assigned AMU group ({accessLabel}) does not grant access to confidential business agents. Use Administration to manage AMU users, groups, integrations, and audit logs.
          </SystemNotice>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {orderedAgents.map((key) => {
              const definition = AGENTS[key];
              const Icon = titles[key].icon;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onOpen(key)}
                  className="group flex min-h-36 flex-col rounded-lg border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-blue-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  <span className="mb-3 flex h-9 w-9 items-center justify-center rounded-md bg-blue-50 text-blue-700">
                    <Icon className="h-4.5 w-4.5" />
                  </span>
                  <span className="flex items-center justify-between gap-2 text-sm font-semibold text-slate-900">
                    {definition.title}
                    <ArrowRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-blue-700" />
                  </span>
                  <span className="mt-1 text-xs leading-relaxed text-slate-600">{definition.purpose}</span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {incompleteDomains.length > 0 && (
        <SystemNotice tone="warning" title="Odoo data readiness limits">
          {incompleteDomains.map((d) => `${d.domain} (${d.status}: ${d.recordCount})`).join(' · ')}. Missing or unavailable Odoo models stay empty rather than fabricated.
        </SystemNotice>
      )}

      <section className="rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Not sure where to start?</h2>
            <p className="mt-1 text-xs text-slate-600">Ask one question; the shared assistant uses the current authorized context.</p>
          </div>
          <button
            type="button"
            onClick={() => onAsk('I need help with a business decision. Ask one clarifying question if needed, then use relevant authorized AMU evidence and explain any gaps.')}
            className="inline-flex items-center gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-800 hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Ask AMU
          </button>
        </div>
      </section>
    </div>
  );
}

export function AgentLandingView({
  agent,
  data,
  role,
  permissions,
  allowedAgents,
  branchFilter,
  onOpenDetail,
  onAsk,
}: AgentExperienceProps) {
  const definition = AGENTS[agent];
  const agentIcon = PRIMARY_AGENT_TITLES[agent].icon;
  const Icon = agentIcon;
  const insights = insightCards(agent, data, permissions);
  const readiness = getAgentReadinessEntries(agent, data);
  const limitedReadiness = readiness.filter((entry) => entry.status !== 'ready');
  const tasks = definition.tasks.filter((task) =>
    canNavigateTo(task.destination, permissions, role, allowedAgents),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={definition.title}
        subtitle={definition.purpose}
        badge={<StatusBadge tone={data.provenance?.isSynthetic ? 'warning' : 'info'}>{data.provenance?.label ?? 'Authorized data'}</StatusBadge>}
        actions={
          <button
            type="button"
            onClick={() => onAsk(definition.questions[0])}
            className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Ask AMU
          </button>
        }
      />

      {insights.length > 0 && (
        <section aria-label={`${definition.title} indicators`} className="grid gap-3 sm:grid-cols-2">
          {insights.map((insight) => (
            <KpiCard
              key={insight.label}
              label={insight.label}
              value={insight.value}
              subtext={insight.subtext}
              tone={insight.tone}
            />
          ))}
        </section>
      )}

      <section aria-labelledby="agent-solutions-heading">
        <div className="mb-3 flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-md bg-blue-50 text-blue-700">
            <Icon className="h-4 w-4" />
          </span>
          <div>
            <h2 id="agent-solutions-heading" className="text-sm font-semibold text-slate-900">What I can help with</h2>
            <p className="text-xs text-slate-500">Choose a task to open its existing detailed workflow.</p>
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {tasks.map((task) => (
            <button
              key={task.destination}
              type="button"
              onClick={() => onOpenDetail(task.destination)}
              className="group flex min-h-28 items-start justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-blue-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <span>
                <span className="block text-sm font-semibold text-slate-900">{task.title}</span>
                <span className="mt-1 block text-xs leading-relaxed text-slate-600">{task.description}</span>
              </span>
              <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-blue-700" />
            </button>
          ))}
        </div>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-900">Questions you can ask</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {definition.questions.map((question) => (
            <button
              key={question}
              type="button"
              onClick={() => onAsk(question)}
              className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-left text-xs text-slate-700 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              {question}
            </button>
          ))}
        </div>
      </section>

      <SystemNotice tone="info" title="Evidence and scope">
        {sourceDescription(data, branchFilter)} Responses may identify missing information; synthetic demonstration records are not verified AMU operational data.
      </SystemNotice>

      {readiness.length > 0 && (
        <section aria-label="Domain data readiness" className="rounded-lg border border-slate-200 bg-white p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-700">Odoo data readiness</h2>
            {limitedReadiness.length > 0 ? (
              <StatusBadge tone="warning">{limitedReadiness.length} domain(s) limited</StatusBadge>
            ) : (
              <StatusBadge tone="success">All mapped models ready</StatusBadge>
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {readiness.map((entry) => (
              <div key={entry.domain} className="rounded-md border border-slate-200 bg-slate-50/70 p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-medium text-slate-800">{entry.model}</span>
                  <StatusBadge tone={readinessTone(entry.status)}>{entry.status}</StatusBadge>
                </div>
                <p className="mt-1 text-[11px] text-slate-600">{entry.detail}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export function AdministrationLandingView({
  role,
  permissions,
  onOpen,
}: {
  role: EnterpriseRole;
  permissions: RolePermissions;
  onOpen: (key: NavigationKey) => void;
}) {
  const items = getVisibleAdminNavigation(permissions, role);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Administration"
        subtitle="Manage AMU users, application groups, effective permissions, integrations, and security audit logs."
        badge={<StatusBadge tone="neutral">{role}</StatusBadge>}
      />
      <SystemNotice tone="info" title="AMU server-controlled governance">
        Users, AMU groups, agent access, and permission policies are enforced by the AMU backend. Odoo 18 remains strictly the read-only business data source.
      </SystemNotice>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onOpen(item.key)}
              className="group flex min-h-28 items-start gap-3 rounded-lg border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-blue-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-600">
                <Icon className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2 text-sm font-semibold text-slate-900">
                  {item.title}
                  <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-blue-700" />
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-slate-600">
                  {item.key === 'admin-users' && 'Provision AMU users, assign AMU groups, manage branches, and activate or deactivate accounts.'}
                  {item.key === 'admin-roles' && 'Create AMU groups, configure agent entitlements, and inspect effective group permissions.'}
                  {item.key === 'admin-audit' && 'Review server-generated audit events within your permitted scope.'}
                  {item.key === 'admin-integrations' && 'Inspect supported integration diagnostics without exposing credentials.'}
                  {item.key === 'admin-settings' && 'View available system information; persistent settings are not exposed.'}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

const PRIMARY_AGENT_TITLES: Record<AgentKey, { title: string; icon: LucideIcon }> = {
  sales: { title: 'Sales Intelligence Agent', icon: BarChart3 },
  product: { title: 'Product & Solution Agent', icon: Package },
  customer: { title: 'Customer Intelligence Agent', icon: Users },
  inventory: { title: 'Inventory & Demand Agent', icon: Boxes },
  assets: { title: 'Asset & Service Intelligence Agent', icon: Wrench },
  executive: { title: 'Executive Intelligence Agent', icon: Activity },
};
