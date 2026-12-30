import { Blocks } from 'lucide-react';
import {
  Activity,
  ShieldCheck,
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
      { title: 'Opportunities & Tenders', description: 'Discover public tenders, evaluate fit with AI, and track saved opportunities alongside account signals.', destination: 'sales-opportunities' },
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
      { title: 'Intake & Leads', description: 'Create new customer intakes, check for duplicates, capture requirements, and queue Odoo 18 handoff.', destination: 'customer-intakes' },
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

export interface ServerAiStatus {
  dataSourceMode: string;
  aiConfigured: boolean;
  aiModel: string;
}

export function CommandCenterView({
  role,
  permissions,
  allowedAgents,
  groupNames,
  data,
  dataReadiness,
  aiStatus,
  onOpen,
  onAsk,
}: {
  role: EnterpriseRole;
  permissions: RolePermissions;
  allowedAgents?: AgentKey[];
  groupNames?: string[];
  data?: WorkspaceDataset;
  dataReadiness?: DomainReadinessEntry[];
  aiStatus?: ServerAiStatus | null;
  onOpen: (key: NavigationKey) => void;
  onAsk: (prompt: string) => void;
}) {
  const visible = getVisibleNavigation(permissions, role, allowedAgents);
  const availableAgentSet = new Set(AGENT_KEYS.filter((key) => visible.some((item) => item.key === key)));
  const orderedAllAgents = ROLE_AGENT_ORDER[role];
  const assignedCount = orderedAllAgents.filter((key) => availableAgentSet.has(key)).length;
  const titles = PRIMARY_AGENT_TITLES;
  const incompleteDomains = (dataReadiness ?? []).filter((entry) => entry.status !== 'ready');
  const accessLabel = groupNames && groupNames.length > 0 ? groupNames.join(', ') : role;
  const isSynthetic = data?.provenance?.isSynthetic !== false;
  const canManageAccess = Boolean(permissions.manageUsersAndIntegrations);
  const summary = data?.metricsSummary;
  const hasSalesAccess = availableAgentSet.has('sales') || availableAgentSet.has('executive');
  const hasInventoryAccess = availableAgentSet.has('inventory') || availableAgentSet.has('executive');

  const dataSourceValue = isSynthetic ? 'Synthetic Demo' : 'Odoo 18 (RO)';
  const aiModeValue = aiStatus?.aiConfigured
    ? aiStatus.aiModel || 'Gemini'
    : aiStatus
      ? 'Deterministic'
      : 'Checking…';

  return (
    <div className="space-y-5">
      <PageHeader
        icon={<Blocks />}
        title="Sales Intelligence Workspace"
        subtitle="Select a specialist assistant or open Ask AI to analyze records within your department."
        badge={<StatusBadge tone="neutral">{accessLabel}</StatusBadge>}
        actions={
          <button
            type="button"
            onClick={() => onAsk('Help me find the right specialist assistant for my question, then answer using only authorized department data.')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-success px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-success-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-success focus-visible:ring-offset-2"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Ask AI
          </button>
        }
      />

      <section aria-label="Workspace overview" className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Assigned agents"
          value={`${assignedCount} / ${AGENT_KEYS.length}`}
          subtext={assignedCount === 0 ? 'Platform admin only' : 'Available in your group'}
          variant="blue-teal"
        />
        <KpiCard
          label="Observed sales"
          value={
            !hasSalesAccess
              ? 'Restricted'
              : !permissions.viewCostsAndMargins
                ? 'Restricted'
                : summary
                  ? formatCurrency(summary.sales.revenue)
                  : 'Not available'
          }
          subtext={
            !hasSalesAccess
              ? 'Requires Sales or Executive agent'
              : !permissions.viewCostsAndMargins
                ? 'Redacted for role'
                : summary
                  ? `${summary.sales.orderCount} recorded orders`
                  : 'No summary loaded'
          }
          variant="coral"
        />
        <KpiCard
          label="Stock review signals"
          value={
            !hasInventoryAccess
              ? 'Restricted'
              : summary
                ? summary.inventory.potentialStockoutCount + summary.inventory.reorderRiskCount
                : 'Not available'
          }
          subtext={
            !hasInventoryAccess
              ? 'Requires Inventory or Executive agent'
              : summary
                ? 'Shortage and reorder flags'
                : 'No summary loaded'
          }
          tone={
            hasInventoryAccess && summary && (summary.inventory.potentialStockoutCount + summary.inventory.reorderRiskCount > 0)
              ? 'warning'
              : 'info'
          }
        />
        <KpiCard
          label="Source & AI mode"
          value={dataSourceValue}
          subtext={`AI: ${aiModeValue}`}
          tone={isSynthetic ? 'warning' : 'success'}
        />
      </section>

      {assignedCount === 0 && (
        <SystemNotice tone="warning" title="Platform administrator scope — business agents are unassigned">
          Your assigned access group ({accessLabel}) grants platform administration only and does not include confidential business agent data.
          {canManageAccess && (
            <>
              {' '}Manage group entitlements in{' '}
              <button
                type="button"
                onClick={() => onOpen('admin-roles')}
                className="font-semibold underline hover:text-amber-950"
              >
                Roles &amp; Permissions
              </button>{' '}
              or review user assignments in{' '}
              <button
                type="button"
                onClick={() => onOpen('admin-users')}
                className="font-semibold underline hover:text-amber-950"
              >
                Users &amp; Access
              </button>
              . Note: self-edits are blocked server-side and require another administrator or a separate business account.
            </>
          )}
        </SystemNotice>
      )}

      <section aria-labelledby="agents-heading" className="amu-section-band overflow-hidden rounded-xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge bg-brand-soft px-5 py-3.5">
          <div>
            <h2 id="agents-heading" className="text-sm font-bold text-ink">
              Business agents
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              All six modules are listed below. Access is controlled strictly by server-enforced group memberships.
            </p>
          </div>
          {canManageAccess && (
            <button
              type="button"
              onClick={() => onOpen('administration')}
              className="rounded-lg border border-edge bg-wash px-3 py-1.5 text-xs font-semibold text-brand-dark transition hover:bg-surface"
            >
              Open Administration →
            </button>
          )}
        </div>
        <div className="grid gap-3.5 p-5 md:grid-cols-2 xl:grid-cols-3">
          {orderedAllAgents.map((key) => {
            const definition = AGENTS[key];
            const Icon = titles[key].icon;
            const isAllowed = availableAgentSet.has(key);

            if (!isAllowed) {
              return (
                <div
                  key={key}
                  className="flex min-h-32 flex-col rounded-xl border border-dashed border-edge bg-brand-soft p-4 text-left"
                >
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-soft text-slate-500">
                      <Icon className="h-4 w-4" />
                    </span>
                    <StatusBadge tone="neutral">Restricted</StatusBadge>
                  </div>
                  <span className="text-sm font-semibold text-copy">{definition.title}</span>
                  <span className="mt-1 text-xs leading-relaxed text-slate-600">
                    Not assigned to {accessLabel}.
                  </span>
                  {canManageAccess && (
                    <button
                      type="button"
                      onClick={() => onOpen('admin-roles')}
                      className="mt-auto pt-3 text-left text-[11px] font-semibold text-success-dark hover:underline"
                    >
                      Configure group access →
                    </button>
                  )}
                </div>
              );
            }

            const accent = AGENT_ACCENT_STYLES[key];
            return (
              <button
                key={key}
                type="button"
                onClick={() => onOpen(key)}
                className={`group flex min-h-32 flex-col rounded-xl p-4 text-left transition hover:-translate-y-0.5 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${accent.card}`}
              >
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <span className={`flex h-9 w-9 items-center justify-center rounded-lg ${accent.iconBg}`}>
                    <Icon className="h-4 w-4" />
                  </span>
                  <ArrowRight className={`h-4 w-4 text-slate-500 transition group-hover:translate-x-0.5 ${accent.arrow}`} />
                </div>
                <span className="text-sm font-bold text-ink">{definition.title}</span>
                <span className="mt-1 text-xs leading-relaxed text-slate-700">{definition.purpose}</span>
              </button>
            );
          })}
        </div>
      </section>

      {incompleteDomains.length > 0 && (
        <SystemNotice
          tone="warning"
          title={isSynthetic ? 'Synthetic dataset coverage limits' : 'Odoo 18 data readiness limits'}
        >
          {incompleteDomains.map((d) => `${d.domain} (${d.status}: ${d.recordCount})`).join(' · ')}.{' '}
          {isSynthetic
            ? 'Active workspace is running in synthetic demonstration mode, not live Odoo 18.'
            : 'Missing or unavailable Odoo models remain empty rather than fabricated.'}
        </SystemNotice>
      )}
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
  const isSynthetic = data.provenance?.isSynthetic !== false;
  const tasks = definition.tasks.filter((task) =>
    canNavigateTo(task.destination, permissions, role, allowedAgents),
  );

  return (
    <div className="space-y-5">
      <PageHeader
        icon={<Blocks />}
        title={definition.title}
        subtitle={definition.purpose}
        badge={<StatusBadge tone={isSynthetic ? 'warning' : 'success'}>{data.provenance?.label ?? 'Authorized data'}</StatusBadge>}
        actions={
          <button
            type="button"
            onClick={() => onAsk(definition.questions[0])}
            className="inline-flex items-center gap-1.5 rounded-lg bg-success px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-success-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-success focus-visible:ring-offset-2"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Ask AI
          </button>
        }
      />

      {insights.length > 0 && (
        <section aria-label={`${definition.title} indicators`} className="grid gap-3.5 sm:grid-cols-2">
          {insights.map((insight, idx) => (
            <KpiCard
              key={insight.label}
              label={insight.label}
              value={insight.value}
              subtext={insight.subtext}
              tone={insight.tone}
              variant={idx === 0 ? 'blue-teal' : insight.tone === 'warning' ? 'coral' : undefined}
            />
          ))}
        </section>
      )}

      <section aria-labelledby="agent-solutions-heading" className="amu-section-band overflow-hidden rounded-xl">
        <div className={`flex items-center gap-2.5 border-b border-edge px-5 py-3.5 ${AGENT_ACCENT_STYLES[agent].header}`}>
          <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${AGENT_ACCENT_STYLES[agent].iconBg}`}>
            <Icon className="h-4 w-4" />
          </span>
          <div>
            <h2 id="agent-solutions-heading" className="text-sm font-bold text-ink">Workflows</h2>
            <p className="text-xs text-slate-600">Choose a task to open its detailed view.</p>
          </div>
        </div>
        <div className="grid gap-3.5 p-5 md:grid-cols-2 xl:grid-cols-3">
          {tasks.map((task, idx) => {
            const tileClasses = ['amu-card-sky', 'amu-card-teal', 'amu-card-coral', 'amu-card-amber'];
            const tile = tileClasses[idx % tileClasses.length];
            return (
              <button
                key={task.destination}
                type="button"
                onClick={() => onOpenDetail(task.destination)}
                className={`group flex min-h-24 items-start justify-between gap-3 rounded-xl p-4 text-left transition hover:-translate-y-0.5 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${tile}`}
              >
                <span>
                  <span className="block text-sm font-bold text-ink">{task.title}</span>
                  <span className="mt-1 block text-xs leading-relaxed text-slate-700">{task.description}</span>
                </span>
                <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-500 transition group-hover:translate-x-0.5 group-hover:text-ink" />
              </button>
            );
          })}
        </div>
      </section>

      <section className="amu-section-band overflow-hidden rounded-xl">
        <div className="border-b border-edge bg-success-soft px-5 py-3">
          <h2 className="text-sm font-bold text-success-dark">Suggested questions</h2>
          <p className="text-xs text-success-dark">Click any prompt to ask the assistant with your authorized data scope.</p>
        </div>
        <div className="flex flex-wrap gap-2.5 p-4">
          {definition.questions.map((question, idx) => {
            const pillStyles = [
              'border-edge bg-brand-soft text-brand-dark hover:bg-brand-soft',
              'border-edge bg-success-soft text-success-dark hover:bg-success-soft',
              'border-edge bg-success-soft text-success-dark hover:bg-success-soft',
            ];
            return (
              <button
                key={question}
                type="button"
                onClick={() => onAsk(question)}
                className={`rounded-lg border px-3.5 py-2 text-left text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${pillStyles[idx % pillStyles.length]}`}
              >
                {question}
              </button>
            );
          })}
        </div>
      </section>

      <SystemNotice tone="info" title="Evidence and scope">
        {sourceDescription(data, branchFilter)}{' '}
        {isSynthetic
          ? 'These are synthetic demonstration records, not live Odoo 18 operational data.'
          : 'Records reflect read-only live Odoo 18 data within your authorized scope.'}
      </SystemNotice>

      {readiness.length > 0 && (
        <section aria-label="Domain data readiness" className="amu-section-band overflow-hidden rounded-xl">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge bg-success-soft px-5 py-3">
            <h2 className="text-xs font-bold uppercase tracking-wide text-success-dark">
              {isSynthetic ? 'Domain data readiness (synthetic)' : 'Odoo 18 data readiness'}
            </h2>
            {limitedReadiness.length > 0 ? (
              <StatusBadge tone="warning">{limitedReadiness.length} limited</StatusBadge>
            ) : (
              <StatusBadge tone="success">All ready</StatusBadge>
            )}
          </div>
          <div className="grid gap-2.5 p-4 sm:grid-cols-2 lg:grid-cols-3">
            {readiness.map((entry) => (
              <div key={entry.domain} className="amu-card-slate rounded-xl p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-ink">{entry.model}</span>
                  <StatusBadge tone={readinessTone(entry.status)}>{entry.status}</StatusBadge>
                </div>
                <p className="mt-1 text-[11px] text-slate-700">{entry.detail}</p>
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
  isSynthetic = true,
  onOpen,
}: {
  role: EnterpriseRole;
  permissions: RolePermissions;
  isSynthetic?: boolean;
  onOpen: (key: NavigationKey) => void;
}) {
  const items = getVisibleAdminNavigation(permissions, role);
  return (
    <div className="amu-admin space-y-4">
      <PageHeader
        icon={<ShieldCheck />}
        title="Administration"
        subtitle="Manage users, departments, access groups, effective permissions, integrations, and security audit logs."
        badge={<StatusBadge tone="neutral">{role}</StatusBadge>}
      />
      <SystemNotice tone="info" title="Business access">
        Business data requires a separate group assignment. Manage membership in{' '}
        <button
          type="button"
          onClick={() => onOpen('admin-users')}
          className="font-semibold underline hover:text-brand-dark"
        >
          Users &amp; Access
        </button>{' '}
        or configure groups in{' '}
        <button
          type="button"
          onClick={() => onOpen('admin-roles')}
          className="font-semibold underline hover:text-brand-dark"
        >
          Roles &amp; Permissions
        </button>
        .{' '}
        {isSynthetic
          ? 'Current data source: synthetic demonstration mode (Odoo 18 is the read-only target connector).'
          : 'Current data source: live read-only Odoo 18.'}
      </SystemNotice>
      <section className="amu-section-band overflow-hidden rounded-xl">
        <div className="border-b border-edge bg-brand-soft px-5 py-3.5">
          <h2 className="text-sm font-bold text-ink">Administration modules</h2>
          <p className="text-xs text-slate-600">Select a control panel to manage access, audits, or diagnostics.</p>
        </div>
        <div className="amu-admin-modules grid gap-4 p-4 md:grid-cols-2">
          {items.map((item) => {
            const Icon = item.icon;
            const accent = ADMIN_ACCENT_STYLES[item.key] ?? ADMIN_ACCENT_STYLES['admin-settings'];
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onOpen(item.key)}
                className={`group flex min-h-28 items-start gap-3 rounded-xl p-4 text-left transition hover:-translate-y-0.5 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${accent.card}`}
              >
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${accent.iconBg}`}>
                  <Icon className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2 text-sm font-bold text-ink">
                    {item.title}
                    <ArrowRight className={`h-4 w-4 shrink-0 text-slate-500 transition group-hover:translate-x-0.5 ${accent.arrow}`} />
                  </span>
                  <span className="mt-1 block text-xs leading-relaxed text-slate-700">
                    {item.key === 'admin-users' && 'Provision users, assign departments and access groups, and activate or deactivate accounts.'}
                    {item.key === 'admin-roles' && 'Create access groups, configure assistant entitlements, and inspect effective permissions.'}
                    {item.key === 'admin-audit' && 'Review server-generated audit events within your permitted scope.'}
                    {item.key === 'admin-integrations' && 'Inspect supported integration diagnostics without exposing credentials.'}
                    {item.key === 'admin-settings' && 'Manage workspace defaults, draft retention and archiving, and review system health.'}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}

const AGENT_ACCENT_STYLES: Record<AgentKey, { card: string; header: string; iconBg: string; arrow: string }> = {
  sales: { card: 'amu-card-sky', header: 'bg-brand-soft', iconBg: 'bg-brand text-white', arrow: 'group-hover:text-brand-dark' },
  customer: { card: 'amu-card-teal', header: 'bg-success-soft', iconBg: 'bg-success text-white', arrow: 'group-hover:text-success-dark' },
  product: { card: 'amu-card-coral', header: 'bg-success-soft', iconBg: 'bg-success text-white', arrow: 'group-hover:text-success-dark' },
  inventory: { card: 'amu-card-amber', header: 'bg-warning-soft', iconBg: 'bg-warning text-white', arrow: 'group-hover:text-warning' },
  assets: { card: 'amu-card-teal', header: 'bg-success-soft', iconBg: 'bg-success text-white', arrow: 'group-hover:text-brand' },
  executive: { card: 'amu-card-slate', header: 'bg-line', iconBg: 'bg-ink text-white', arrow: 'group-hover:text-ink' },
};

const ADMIN_ACCENT_STYLES: Record<string, { card: string; iconBg: string; arrow: string }> = {
  'admin-users': { card: 'amu-card-sky', iconBg: 'bg-brand text-white', arrow: 'group-hover:text-brand-dark' },
  'admin-roles': { card: 'amu-card-coral', iconBg: 'bg-success text-white', arrow: 'group-hover:text-success-dark' },
  'admin-audit': { card: 'amu-card-amber', iconBg: 'bg-warning text-white', arrow: 'group-hover:text-warning' },
  'admin-integrations': { card: 'amu-card-teal', iconBg: 'bg-success text-white', arrow: 'group-hover:text-success-dark' },
  'admin-settings': { card: 'amu-card-slate', iconBg: 'bg-ink text-white', arrow: 'group-hover:text-ink' },
};

const PRIMARY_AGENT_TITLES: Record<AgentKey, { title: string; icon: LucideIcon }> = {
  sales: { title: 'Sales Intelligence Agent', icon: BarChart3 },
  product: { title: 'Product & Solution Agent', icon: Package },
  customer: { title: 'Customer Intelligence Agent', icon: Users },
  inventory: { title: 'Inventory & Demand Agent', icon: Boxes },
  assets: { title: 'Asset & Service Intelligence Agent', icon: Wrench },
  executive: { title: 'Executive Intelligence Agent', icon: Activity },
};
