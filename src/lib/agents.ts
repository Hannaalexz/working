import { ALL_AGENT_KEYS, type AgentKey } from '../types/enterprise.ts';

export const SPECIALISTS = {
  sales: {
    name: 'Melegna',
    emoji: '🎯',
    title: 'Sales',
    scope: 'Sales orders, quotations and draft pricing',
    intro: "Selam! I'm {name} — I help turn opportunities into wins, track open quotes, and draft pricing for you.",
    example: 'Which quotations are still open?',
    tools: ['propose_quotation_draft'],
    allowedSummary: [
      'Read sales totals and open quotation status',
      'Draft quotation proposals for you to review and approve',
      'Track deals, pricing drafts, and sales opportunities',
    ],
    restrictions: [
      'Cannot approve quotes, send orders, or change prices directly',
      'Cannot look up customer personal details, stock levels, product specs, or warranty records',
      'Redirects non-sales questions straight to the right teammate by name',
    ],
  },
  product: {
    name: 'Qelem',
    emoji: '🖋️',
    title: 'Products',
    scope: 'Product specifications, documents, comparisons and compatibility',
    intro: "Hey! I'm {name} — attach an RFP or RFQ with the paperclip below, or ask me about any product specs, comparisons, and compatibility.",
    example: 'Compare two office printers.',
    tools: ['search_products', 'compare_products', 'validate_solution_compatibility', 'search_knowledge_base'],
    allowedSummary: [
      'Search product catalog details, models, and specifications',
      'Compare products side by side and check compatibility',
      'Search product datasheets, manuals, and reference documents',
    ],
    restrictions: [
      'Cannot create quotations, change pricing, or edit catalog items',
      'Cannot check warehouse stock levels, customer records, warranties, or company revenue totals',
      'Redirects non-product questions straight to the right teammate by name',
    ],
  },
  customer: {
    name: 'Tizita',
    emoji: '💛',
    title: 'Customers',
    scope: 'Customer profiles, retention and repeat purchases',
    intro: "Hi! I'm {name} — I remember your customers, highlight who needs a friendly check-in, and spot repeat orders.",
    example: 'Which customers need follow-up?',
    tools: ['get_customer_profile', 'get_at_risk_customers', 'get_replenishment_opportunities'],
    allowedSummary: [
      'Look up customer profiles and account history',
      'Spot customers who are at risk or overdue for a follow-up',
      'Identify repeat-order opportunities for existing accounts',
    ],
    restrictions: [
      'Cannot edit customer records, create quotes, or approve discounts',
      'Cannot check warehouse inventory, product specs, equipment repairs, or executive totals',
      'Redirects non-customer questions straight to the right teammate by name',
    ],
  },
  inventory: {
    name: 'Gotera',
    emoji: '🧺',
    title: 'Inventory',
    scope: 'Stock levels, shortage risks and demand forecasts',
    intro: "Welcome! I'm {name} — like a trusty storehouse, I track every shelf, flag low stock early, and help plan reorders.",
    example: 'Which products are running low?',
    tools: ['get_inventory_levels', 'get_stockout_risks', 'get_product_demand_forecast'],
    allowedSummary: [
      'Check current stock levels across authorized branches',
      'Flag low-stock items and shortage risks',
      'Estimate upcoming product demand to plan restocking',
    ],
    restrictions: [
      'Cannot adjust stock quantities, place purchase orders, or change supplier records',
      'Cannot access customer details, draft quotes, product manuals, or warranty tickets',
      'Redirects non-inventory questions straight to the right teammate by name',
    ],
  },
  assets: {
    name: 'Kidan',
    emoji: '🛡️',
    title: 'Equipment & service',
    scope: 'Installed equipment, warranties, repairs and replacements',
    intro: "Hey! I'm {name} — I keep every promise on track, watching sold equipment, expiring warranties, service history, and upgrades.",
    example: 'Which warranties expire in the next 90 days?',
    tools: ['search_assets', 'get_warranty_expiries', 'get_service_history', 'identify_hardware_refresh_opportunities'],
    allowedSummary: [
      'Find installed or sold equipment records',
      'Track upcoming warranty expirations',
      'Review repair/service history and spot upgrade candidates',
    ],
    restrictions: [
      'Cannot register new warranties, close tickets, or modify service records directly',
      'Cannot answer sales pricing, customer follow-up, stock forecast, or product datasheet questions',
      'Redirects non-equipment questions straight to the right teammate by name',
    ],
  },
  executive: {
    name: 'Entoto',
    emoji: '⛰️',
    title: 'Business overview',
    scope: 'Company performance and branch summaries using totals only',
    intro: "Hello! I'm {name} — like looking out from the hills, I give you the big-picture view of the whole business and every branch.",
    example: 'Summarize business performance.',
    tools: [],
    allowedSummary: [
      'Summarize overall company performance using totals only',
      'Share high-level branch, order, quote, stock, and equipment counts',
    ],
    restrictions: [
      'Cannot inspect individual customer, quote, product, stock, or repair records',
      'Cannot draft quotations or run any changes inside the system',
      'Redirects detailed questions straight to the right teammate by name',
    ],
  },
} satisfies Record<AgentKey, {
  name: string;
  emoji: string;
  title: string;
  scope: string;
  intro: string;
  example: string;
  tools: string[];
  allowedSummary: string[];
  restrictions: string[];
}>;

export function formatAgentIntro(key: AgentKey, name: string): string {
  const cleanName = name.trim() || SPECIALISTS[key].name;
  return SPECIALISTS[key].intro.replaceAll('{name}', cleanName);
}

export const actionLabels: Record<string, string> = {
  propose_quotation_draft: 'Suggest quotation drafts',
  search_products: 'Find products',
  compare_products: 'Compare products',
  validate_solution_compatibility: 'Check compatibility',
  search_knowledge_base: 'Search product documents',
  get_customer_profile: 'Look up customer profiles',
  get_at_risk_customers: 'Identify customers at risk',
  get_replenishment_opportunities: 'Find repeat purchase opportunities',
  get_inventory_levels: 'Check stock levels',
  get_stockout_risks: 'Check shortage risks',
  get_product_demand_forecast: 'Estimate demand',
  search_assets: 'Find equipment',
  get_warranty_expiries: 'Check warranties',
  get_service_history: 'Review service history',
  identify_hardware_refresh_opportunities: 'Identify replacements',
};

export type AgentProfile = { key: AgentKey; name: string; enabled: boolean; disabledTools?: string[] };
export const defaultProfiles = ALL_AGENT_KEYS.map(key => ({ key, name: SPECIALISTS[key].name, enabled: true }));
export function isAgentKey(value: unknown): value is AgentKey {
  return typeof value === 'string' && ALL_AGENT_KEYS.some(key => key === value);
}

// This routes common questions. Server tool permissions are enforced separately.
export function questionOwner(question: string): AgentKey | undefined {
  const text = question.toLowerCase();
  if (/\b(executive|business performance|business overview|company performance|dashboard|briefing|prioriti[sz]e|kpis?)\b/.test(text)) return 'executive';
  if (/\b(quot\w+|rfq\b|draft an offer|prepare (?:a |an )?(?:quote|quotation)|sales orders?|sales pipeline|pricing|proforma|revenue|opportunit\w+)\b/.test(text)) return 'sales';
  if (/\b(rfps?|request for proposal|technical proposal|bid (?:solution|document|package|submission|checklist)|datasheets?|data\s*sheets?|spec\s*sheets?|product manuals?)\b/.test(text)) return 'product';
  if (/\b(warrant\w+|asset[s]?|repairs?|installed|service history|service tickets?|serial number|hardware refresh)\b/.test(text)) return 'assets';
  if (/\b(stock\w*|inventory|demand|forecast\w*|warehouses?|shortages?|running low|on hand|reorder point|purchase orders?)\b/.test(text)) return 'inventory';
  if (/\b(compatib\w+|specs?|specifications?|catalog\w*|solution design|manuals?|printers?|laptops?|routers?|toner)\b/.test(text)) return 'product';
  if (/\b(customers?|clients?|retention|replenishment|churn|at.risk accounts?|contacts?|intakes?)\b/.test(text)) return 'customer';
  if (/\b(products?|compare|sku|models?|documents?|compatibility|specifications?|requirements?|tenders?)\b/.test(text)) return 'product';
  if (/\b(maintenance|equipment)\b/.test(text)) return 'assets';
  if (/\b(sales|orders?|deals?)\b/.test(text)) return 'sales';
  return undefined;
}

const REFERRAL_HINT_RE = /\b(switch to|ask|reach out to|talk to|speak with|check with|hand(?:\s+this)?\s+off|can help|best(?:\s+person|\s+teammate|\s+suited)?|handle(?:s|d)?|right teammate|outside my|not my lane|my focus is|i(?:'m| am) only|refer you to)\b/i;

/**
 * Detects if a specialist reply suggests switching to another enabled teammate by name.
 */
export function detectRecommendedAgent(
  reply: string,
  currentAgentKey: AgentKey | undefined,
  availableAgents: AgentProfile[],
): AgentProfile | null {
  if (!reply || !REFERRAL_HINT_RE.test(reply)) return null;
  const lower = reply.toLowerCase();
  let bestMatch: { agent: AgentProfile; index: number } | null = null;
  for (const candidate of availableAgents) {
    if (candidate.key === currentAgentKey) continue;
    const names = Array.from(
      new Set([candidate.name.trim(), SPECIALISTS[candidate.key].name].filter(Boolean)),
    );
    for (const rawName of names) {
      const escaped = rawName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const match = new RegExp(`\\b${escaped}\\b`, 'i').exec(lower);
      if (match && (!bestMatch || match.index < bestMatch.index)) {
        bestMatch = { agent: candidate, index: match.index };
      }
    }
  }
  return bestMatch?.agent ?? null;
}

