import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import { PaginationControls } from './ui/WorkspacePrimitives.tsx';
import { ChartNoAxesCombined } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Boxes,
  FileText,
  Package,
  TrendingUp,
  Users,
} from 'lucide-react';
import type { AgentKey, NavigationKey } from '../navigation.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import type {
  AuthContext,
  EnterpriseRole,
  RolePermissions,
} from '../types/enterprise.ts';
import { OverviewView } from './OverviewView.tsx';
import { ReportsIntegrationsAdminView } from './ReportsIntegrationsAdminView.tsx';
import { SalesPerformanceView } from './SalesPerformanceView.tsx';
import {
  EmptyState,
  KpiCard,
  PageHeader,
  StatusBadge,
  ViewTabs,
} from './ui/WorkspacePrimitives.tsx';

export type InsightsSection =
  | 'overview'
  | 'sales'
  | 'customers'
  | 'products'
  | 'inventory'
  | 'executive'
  | 'reports';

type InsightsTab = 'sales' | 'customers' | 'products' | 'inventory' | 'executive' | 'reports';

interface BusinessInsightsViewProps {
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions: RolePermissions;
  allowedAgents?: AgentKey[];
  authContext: AuthContext;
  branchFilter: string;
  section?: InsightsSection;
  onSelectSection?: (navKey: NavigationKey) => void;
  onNavigate: (tab: string) => void;
  onOpenAiWithPrompt: (prompt: string) => void;
}

function fmtUsd(value: number | null | undefined): string {
  if (typeof value !== 'number' || Number.isNaN(value)) return 'Unavailable';
  return `$${Math.round(value).toLocaleString()}`;
}

function resolveTab(section?: InsightsSection): InsightsTab {
  if (
    section === 'sales' ||
    section === 'customers' ||
    section === 'products' ||
    section === 'inventory' ||
    section === 'reports' || section === 'executive'
  ) {
    return section;
  }
  return 'executive';
}

export const BusinessInsightsView: React.FC<BusinessInsightsViewProps> = ({
  data,
  role,
  permissions,
  allowedAgents,
  authContext,
  branchFilter,
  section = 'executive',
  onSelectSection,
  onNavigate,
  onOpenAiWithPrompt,
}) => {
  const [activeTab, setActiveTab] = useState<InsightsTab>(() => resolveTab(section));
  useEffect(() => {
    setActiveTab(resolveTab(section));
  }, [section]);

  const canExport = Boolean(permissions.exportReports);
  const canSeeFinancials = Boolean(permissions.viewCostsAndMargins);
  const summary = data.metricsSummary;
  const isSynthetic = data.provenance?.isSynthetic !== false;
  const cust = summary?.customers;
  const topCustomers = summary?.sales.customerContribution ?? [];
  const prod = summary?.products;
  const inv = summary?.inventory;
  const customerPage = usePaginatedItems(topCustomers, 6);
  const productPage = usePaginatedItems(prod?.bestSellingProducts ?? [], 6);
  const categoryPage = usePaginatedItems(prod?.categoryPerformance ?? [], 6);
  const stockPage = usePaginatedItems(inv?.replenishmentPriority ?? [], 6);
  const selected = activeTab === 'reports' && !canExport ? 'executive' : activeTab;

  return (
    <div className="space-y-3">
      <PageHeader
        icon={<ChartNoAxesCombined />}
        title="Insights & Reports"
        badge={
          <StatusBadge tone={isSynthetic ? 'warning' : 'info'}>
            {isSynthetic ? 'Demo Data' : 'Live Data'}
          </StatusBadge>
        }
      />

      <ViewTabs
        className="insight-tabs"
        label="Insights and reports"
        activeId={selected}
        onChange={setActiveTab}
        items={[
          { id: 'executive', label: <><BarChart3 className="h-4 w-4" />Overview</> },
          { id: 'sales', label: <><TrendingUp className="h-4 w-4" />Sales</> },
          { id: 'customers', label: <><Users className="h-4 w-4" />Customers</> },
          { id: 'products', label: <><Package className="h-4 w-4" />Products</> },
          { id: 'inventory', label: <><Boxes className="h-4 w-4" />Inventory</> },
          ...(canExport ? [{ id: 'reports' as const, label: <><FileText className="h-4 w-4" />Reports</> }] : []),
        ]}
      />

      {selected === 'reports' && canExport && (
        <ReportsIntegrationsAdminView mode="reports" data={data} role={role} permissions={permissions}
          authContext={authContext} branchFilter={branchFilter} />
      )}

      {selected === 'sales' && <SalesPerformanceView data={data} permissions={permissions} />}

      {selected === 'executive' && (
        <OverviewView
          data={data}
          role={role}
          permissions={permissions}
          allowedAgents={allowedAgents}
          branchFilter={branchFilter}
          variant="analytics"
          onNavigate={onNavigate}
          onOpenAiWithPrompt={onOpenAiWithPrompt}
        />
      )}

      {selected === 'customers' && (
        <div className="space-y-3">
          {!cust ? (
            <EmptyState title="Customer insights unavailable">
              No data for this selection.
            </EmptyState>
          ) : (
            <>
              <div className="flex flex-wrap justify-end">
                {onSelectSection && (
                  <button
                    type="button"
                    onClick={() => onSelectSection('customers-retention')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-semibold text-brand-dark hover:bg-mist"
                  >
                    Customer activity
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <div className="grid gap-3 grid-cols-2 xl:grid-cols-4">
                <KpiCard label="Total customers" value={cust.totalCustomers} variant="blue-teal" />
                <KpiCard label="Active customers" value={cust.activeCustomers} tone="success" />
                <KpiCard label="Repeat customers" value={cust.repeatCustomers} tone="info" />
                <KpiCard
                  label="Lower activity"
                  value={cust.decliningCustomers}
                  tone={cust.decliningCustomers > 0 ? 'warning' : 'neutral'}
                  subtext={
                    cust.averagePurchaseFrequencyDays !== null
                      ? `Avg interval: ${cust.averagePurchaseFrequencyDays} days`
                      : undefined
                  }
                />
              </div>

              {topCustomers.length > 0 && (
                <section className="overflow-hidden rounded-xl border border-line bg-surface">
                  <div className="border-b border-line px-5 py-3">
                    <h2 className="text-sm font-bold text-ink">Top customers</h2>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="compact-list w-full text-left text-xs">
                      <thead className="border-b border-line bg-wash text-ink">
                        <tr>
                          <th className="px-4 py-2.5 font-semibold">Customer</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Orders</th>
                          {canSeeFinancials && (
                            <th className="px-4 py-2.5 text-right font-semibold">Revenue</th>
                          )}
                          {canSeeFinancials && (
                            <th className="px-4 py-2.5 text-right font-semibold">Share</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-mist">
                        {customerPage.pageItems.map((row) => (
                          <tr key={row.customerId}>
                            <td className="px-4 py-2.5 font-medium text-ink">
                              {row.customerName}
                            </td>
                            <td data-label="Orders" className="px-4 py-2.5 text-right tabular-nums">{row.orderCount}</td>
                            {canSeeFinancials && (
                              <td data-label="Revenue" className="px-4 py-2.5 text-right tabular-nums">
                                {fmtUsd(row.revenue)}
                              </td>
                            )}
                            {canSeeFinancials && (
                              <td data-label="Share" className="px-4 py-2.5 text-right tabular-nums">
                                {row.sharePct}%
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {customerPage.pageCount > 1 && <PaginationControls {...customerPage} onPageChange={customerPage.setPage} label="customers" />}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}

      {selected === 'products' && (
        <div className="space-y-3">
          {!prod ? (
            <EmptyState title="Product insights unavailable">
              No product performance metrics returned for this scope.
            </EmptyState>
          ) : (
            <>
              <div className="flex flex-wrap justify-end">
                {onSelectSection && (
                  <button
                    type="button"
                    onClick={() => onSelectSection('products-catalogue')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-semibold text-brand-dark hover:bg-mist"
                  >
                    Open Product Catalogue
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <div className="grid gap-3 grid-cols-2 xl:grid-cols-4">
                <KpiCard label="Products" value={prod.totalCatalogProducts} variant="blue-teal" />
                <KpiCard label="Active products" value={prod.activeCatalogProducts} tone="success" />
                <KpiCard
                  label="With verified specs"
                  value={prod.productsWithSpecsCount}
                  tone={prod.productsWithSpecsCount > 0 ? 'info' : 'warning'}
                />
                <KpiCard
                  label="Top sellers tracked"
                  value={prod.bestSellingProducts.length}
                  tone="info"
                />
              </div>

              {prod.bestSellingProducts.length > 0 && (
                <section className="overflow-hidden rounded-xl border border-line bg-surface">
                  <div className="border-b border-line px-5 py-3">
                    <h2 className="text-sm font-bold text-ink">Best-Selling Products</h2>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="compact-list w-full text-left text-xs">
                      <thead className="border-b border-line bg-wash text-ink">
                        <tr>
                          <th className="px-4 py-2.5 font-semibold">SKU / Product</th>
                          <th className="px-4 py-2.5 font-semibold">Category</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Units Sold</th>
                          {canSeeFinancials && (
                            <th className="px-4 py-2.5 text-right font-semibold">Revenue</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-mist">
                        {productPage.pageItems.map((item) => (
                          <tr key={item.productId}>
                            <td className="px-4 py-2.5">
                              <div className="font-semibold text-ink">{item.sku}</div>
                              <div className="text-[11px] text-slate-500">{item.name}</div>
                            </td>
                            <td data-label="Category" className="px-4 py-2.5 text-slate-600">{item.category}</td>
                            <td data-label="Units sold" className="px-4 py-2.5 text-right tabular-nums">{item.unitsSold}</td>
                            {canSeeFinancials && (
                              <td data-label="Revenue" className="px-4 py-2.5 text-right tabular-nums">
                                {fmtUsd(item.revenue)}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {productPage.pageCount > 1 && <PaginationControls {...productPage} onPageChange={productPage.setPage} label="products" />}
                  </div>
                </section>
              )}

              {prod.categoryPerformance.length > 0 && (
                <details className="overflow-hidden rounded-xl border border-line bg-surface"><summary className="cursor-pointer p-4 text-xs font-semibold text-brand">Sales by category</summary>
                  <div className="overflow-x-auto">
                    <table className="compact-list w-full text-left text-xs">
                      <thead className="border-b border-line bg-wash text-ink">
                        <tr>
                          <th className="px-4 py-2.5 font-semibold">Category</th>
                          <th className="px-4 py-2.5 text-right font-semibold">SKUs</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Units Sold</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Stock On Hand</th>
                          {canSeeFinancials && (
                            <th className="px-4 py-2.5 text-right font-semibold">Revenue</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-mist">
                        {categoryPage.pageItems.map((cat) => (
                          <tr key={cat.category}>
                            <td className="px-4 py-2.5 font-medium text-ink">
                              {cat.category}
                            </td>
                            <td data-label="Products" className="px-4 py-2.5 text-right tabular-nums">
                              {cat.catalogCount}
                            </td>
                            <td data-label="Units sold" className="px-4 py-2.5 text-right tabular-nums">{cat.unitsSold}</td>
                            <td data-label="Stock" className="px-4 py-2.5 text-right tabular-nums">
                              {cat.stockOnHand}
                            </td>
                            {canSeeFinancials && (
                              <td data-label="Revenue" className="px-4 py-2.5 text-right tabular-nums">
                                {fmtUsd(cat.revenue)}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {categoryPage.pageCount > 1 && <PaginationControls {...categoryPage} onPageChange={categoryPage.setPage} label="categories" />}
                  </div>
                </details>
              )}
            </>
          )}
        </div>
      )}

      {selected === 'inventory' && (
        <div className="space-y-3">
          {!inv ? (
            <EmptyState title="Inventory insights unavailable">
              No inventory summary metrics returned for this scope.
            </EmptyState>
          ) : (
            <>
              <div className="flex flex-wrap justify-end">
                {onSelectSection && (
                  <button
                    type="button"
                    onClick={() => onSelectSection('inventory-workspace')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-semibold text-brand-dark hover:bg-mist"
                  >
                    Open Inventory Workspace
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <div className="grid gap-3 grid-cols-2 xl:grid-cols-4">
                <KpiCard label="Stock records" value={inv.totalSkusTracked} variant="blue-teal" />
                <KpiCard label="Net available units" value={inv.totalNetAvailable} tone="success" />
                <KpiCard
                  label="Stockout / reorder risks"
                  value={inv.reorderRiskCount + inv.potentialStockoutCount}
                  tone={inv.reorderRiskCount + inv.potentialStockoutCount > 0 ? 'danger' : 'neutral'}
                />
                <KpiCard
                  label="Slow-moving items"
                  value={inv.slowMovingCount}
                  tone={inv.slowMovingCount > 0 ? 'warning' : 'neutral'}
                />
              </div>

              <section className="overflow-hidden rounded-xl border border-line bg-surface">
                <div className="border-b border-line px-5 py-3">
                  <h2 className="text-sm font-bold text-ink">Stock to reorder</h2>
                </div>
                {inv.replenishmentPriority.length === 0 ? (
                  <p className="px-5 py-5 text-xs text-slate-500">
                    No urgent replenishment priorities flagged.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="compact-list w-full text-left text-xs">
                      <thead className="border-b border-line bg-wash text-ink">
                        <tr>
                          <th className="px-4 py-2.5 font-semibold">SKU / Branch</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Net Available</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Days Cover</th>
                          <th className="px-4 py-2.5 font-semibold">Urgency</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-mist">
                        {stockPage.pageItems.map((item) => (
                          <tr key={`${item.productId}-${item.branchId}`}>
                            <td className="px-4 py-2.5">
                              <div className="font-semibold text-ink">{item.sku}</div>
                              <div className="text-[11px] text-slate-500">
                                {data.branches.find((b) => b.id === item.branchId)?.name ??
                                  item.branchId}
                              </div>
                            </td>
                            <td data-label="Available" className="px-4 py-2.5 text-right tabular-nums">
                              {item.netAvailable}
                            </td>
                            <td data-label="Supply" className="px-4 py-2.5 text-right tabular-nums">
                              {item.daysOfCover === null
                                ? 'Unavailable'
                                : `${Math.round(item.daysOfCover)} days`}
                            </td>
                            <td data-label="Urgency" className="px-4 py-2.5">
                              <StatusBadge
                                tone={
                                  item.urgency === 'Stockout Risk'
                                    ? 'danger'
                                    : item.urgency === 'Reorder Now'
                                      ? 'warning'
                                      : 'info'
                                }
                              >
                                {item.urgency}
                              </StatusBadge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {stockPage.pageCount > 1 && <PaginationControls {...stockPage} onPageChange={stockPage.setPage} label="stock records" />}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      )}
    </div>
  );
};
