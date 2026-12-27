import { ALL_AGENT_KEYS, type AgentKey } from '../types/enterprise.ts';

export const SPECIALISTS = {
  sales: { name: 'Selam', title: 'Sales', scope: 'Sales orders, quotations and draft pricing',
    example: 'Which quotations are still open?', tools: ['propose_quotation_draft'] },
  product: { name: 'Dawit', title: 'Products', scope: 'Product specifications, documents, comparisons and compatibility',
    example: 'Compare two office printers.', tools: ['search_products', 'compare_products', 'validate_solution_compatibility', 'search_knowledge_base'] },
  customer: { name: 'Hana', title: 'Customers', scope: 'Customer profiles, retention and repeat purchases',
    example: 'Which customers need follow-up?', tools: ['get_customer_profile', 'get_at_risk_customers', 'get_replenishment_opportunities'] },
  inventory: { name: 'Abel', title: 'Inventory', scope: 'Stock levels, shortage risks and demand forecasts',
    example: 'Which products are running low?', tools: ['get_inventory_levels', 'get_stockout_risks', 'get_product_demand_forecast'] },
  assets: { name: 'Sara', title: 'Equipment & service', scope: 'Installed equipment, warranties, repairs and replacements',
    example: 'Which warranties expire in the next 90 days?', tools: ['search_assets', 'get_warranty_expiries', 'get_service_history', 'identify_hardware_refresh_opportunities'] },
  executive: { name: 'Yonas', title: 'Business overview', scope: 'Company performance and branch summaries using totals only',
    example: 'Summarize business performance.', tools: [] },
} satisfies Record<AgentKey, {name: string; title: string; scope: string; example: string; tools: string[]}>;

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
  if (/\b(warrant\w+|asset[s]?|repairs?|installed|service history|service tickets?|maintenance|equipment|serial number|hardware refresh)\b/.test(text)) return 'assets';
  if (/\b(quot\w+|discounts?|draft an offer|sales orders?|sales pipeline|pricing|revenue|opportunit\w+|tenders?)\b/.test(text)) return 'sales';
  if (/\b(stock\w*|inventory|demand|forecast\w*|warehouses?|shortages?|running low|on hand|reorder point|purchase orders?)\b/.test(text)) return 'inventory';
  if (/\b(compatib\w+|specs?|specifications?|datasheets?|catalog\w*|solution design|manuals?|printers?|laptops?|routers?|toner)\b/.test(text)) return 'product';
  if (/\b(customers?|clients?|retention|replenishment|churn|at.risk accounts?|contacts?|intakes?)\b/.test(text)) return 'customer';
  if (/\b(products?|compare|sku|models?|documents?|compatibility|specifications?|rfps?|requirements?)\b/.test(text)) return 'product';
  if (/\b(sales|orders?|deals?)\b/.test(text)) return 'sales';
  return undefined;
}
