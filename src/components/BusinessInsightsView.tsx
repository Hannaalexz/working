import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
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

type InsightsTab = 'sales' | 'customers' | 'products' | 'inventory' | 'executive';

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
    section === 'executive'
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
  const [showReports, setShowReports] = useState(section === 'reports');

  useEffect(() => {
    if (section === 'reports') {
      setShowReports(true);
    } else {
      setShowReports(false);
      if (section !== 'overview') {
        setActiveTab(resolveTab(section));
      }
    }
  }, [section]);

  const canExport = Boolean(permissions.exportReports);
  const canSeeFinancials = Boolean(permissions.viewCostsAndMargins);
  const summary = data.metricsSummary;
  const isSynthetic = data.provenance?.isSynthetic !== false;

  if (showReports && canExport) {
    return (
      <div className="space-y-5">
        <PageHeader
          title="Insights & Reports — Exports"
          subtitle="Generate role-authorized operational and executive summaries."
          badge={
            <StatusBadge tone={isSynthetic ? 'warning' : 'info'}>
              {isSynthetic ? 'Demo Data' : 'Live Data'}
            </StatusBadge>
          }
          actions={
            <button
              type="button"
              onClick={() => setShowReports(false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#b4cae6] bg-white px-3 py-2 text-xs font-semibold text-[#173f7d] hover:bg-[#edf4fc]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Insights
            </button>
          }
        />
        <ReportsIntegrationsAdminView
          mode="reports"
          data={data}
          role={role}
          permissions={permissions}
          authContext={authContext}
          branchFilter={branchFilter}
        />
      </div>
    );
  }

  const cust = summary?.customers;
  const topCustomers = summary?.sales.customerContribution ?? [];
  const prod = summary?.products;
  const inv = summary?.inventory;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Insights & Reports"
        subtitle="Unified reporting across sales performance, customers, products, inventory health, and executive KPIs."
        badge={
          <StatusBadge tone={isSynthetic ? 'warning' : 'info'}>
            {isSynthetic ? 'Demo Data' : 'Live Data'}
          </StatusBadge>
        }
        actions={
          canExport ? (
            <button
              type="button"
              onClick={() => setShowReports(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#b4cae6] bg-white px-3 py-2 text-xs font-semibold text-[#173f7d] hover:bg-[#edf4fc]"
            >
              <FileText className="h-3.5 w-3.5" />
              Reports &amp; Exports
            </button>
          ) : undefined
        }
      />

      <ViewTabs
        label="Insights & Reports tabs"
        activeId={activeTab}
        onChange={setActiveTab}
        items={[
          {
            id: 'sales',
            label: (
              <>
                <TrendingUp className="h-3.5 w-3.5" />
                Sales
              </>
            ),
          },
          {
            id: 'customers',
            label: (
              <>
                <Users className="h-3.5 w-3.5" />
                Customers
              </>
            ),
          },
          {
            id: 'products',
            label: (
              <>
                <Package className="h-3.5 w-3.5" />
                Products
              </>
            ),
          },
          {
            id: 'inventory',
            label: (
              <>
                <Boxes className="h-3.5 w-3.5" />
                Inventory
              </>
            ),
          },
          {
            id: 'executive',
            label: (
              <>
                <BarChart3 className="h-3.5 w-3.5" />
                Executive Overview
              </>
            ),
          },
        ]}
      />

      {activeTab === 'sales' && <SalesPerformanceView data={data} permissions={permissions} />}

      {activeTab === 'executive' && (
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

      {activeTab === 'customers' && (
        <div className="space-y-5">
          {!cust ? (
            <EmptyState title="Customer insights unavailable">
              No summary metrics returned for this scope.
            </EmptyState>
          ) : (
            <>
              <div className="flex flex-wrap justify-end">
                {onSelectSection && (
                  <button
                    type="button"
                    onClick={() => onSelectSection('customers-retention')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#b4cae6] bg-white px-3 py-1.5 text-xs font-semibold text-[#173f7d] hover:bg-[#edf4fc]"
                  >
                    Open Customer Activity &amp; Retention
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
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
                <section className="overflow-hidden rounded-xl border border-[#c8d8ee] bg-white">
                  <div className="border-b border-[#e1ebf7] px-5 py-3">
                    <h2 className="text-sm font-bold text-[#0f2544]">Top Contributing Accounts</h2>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#e1ebf7] bg-[#f4f8fd] text-[#0f2544]">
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
                      <tbody className="divide-y divide-[#edf2f9]">
                        {topCustomers.slice(0, 10).map((row) => (
                          <tr key={row.customerId}>
                            <td className="px-4 py-2.5 font-medium text-[#0f2544]">
                              {row.customerName}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums">{row.orderCount}</td>
                            {canSeeFinancials && (
                              <td className="px-4 py-2.5 text-right tabular-nums">
                                {fmtUsd(row.revenue)}
                              </td>
                            )}
                            {canSeeFinancials && (
                              <td className="px-4 py-2.5 text-right tabular-nums">
                                {row.sharePct}%
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}

      {activeTab === 'products' && (
        <div className="space-y-5">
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
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#b4cae6] bg-white px-3 py-1.5 text-xs font-semibold text-[#173f7d] hover:bg-[#edf4fc]"
                  >
                    Open Product Catalogue
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
                <KpiCard label="Catalog SKUs" value={prod.totalCatalogProducts} variant="blue-teal" />
                <KpiCard label="Active SKUs" value={prod.activeCatalogProducts} tone="success" />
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
                <section className="overflow-hidden rounded-xl border border-[#c8d8ee] bg-white">
                  <div className="border-b border-[#e1ebf7] px-5 py-3">
                    <h2 className="text-sm font-bold text-[#0f2544]">Best-Selling Products</h2>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#e1ebf7] bg-[#f4f8fd] text-[#0f2544]">
                        <tr>
                          <th className="px-4 py-2.5 font-semibold">SKU / Product</th>
                          <th className="px-4 py-2.5 font-semibold">Category</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Units Sold</th>
                          {canSeeFinancials && (
                            <th className="px-4 py-2.5 text-right font-semibold">Revenue</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#edf2f9]">
                        {prod.bestSellingProducts.slice(0, 10).map((item) => (
                          <tr key={item.productId}>
                            <td className="px-4 py-2.5">
                              <div className="font-semibold text-[#0f2544]">{item.sku}</div>
                              <div className="text-[11px] text-slate-500">{item.name}</div>
                            </td>
                            <td className="px-4 py-2.5 text-slate-600">{item.category}</td>
                            <td className="px-4 py-2.5 text-right tabular-nums">{item.unitsSold}</td>
                            {canSeeFinancials && (
                              <td className="px-4 py-2.5 text-right tabular-nums">
                                {fmtUsd(item.revenue)}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {prod.categoryPerformance.length > 0 && (
                <section className="overflow-hidden rounded-xl border border-[#c8d8ee] bg-white">
                  <div className="border-b border-[#e1ebf7] px-5 py-3">
                    <h2 className="text-sm font-bold text-[#0f2544]">Category Performance</h2>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#e1ebf7] bg-[#f4f8fd] text-[#0f2544]">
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
                      <tbody className="divide-y divide-[#edf2f9]">
                        {prod.categoryPerformance.map((cat) => (
                          <tr key={cat.category}>
                            <td className="px-4 py-2.5 font-medium text-[#0f2544]">
                              {cat.category}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums">
                              {cat.catalogCount}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums">{cat.unitsSold}</td>
                            <td className="px-4 py-2.5 text-right tabular-nums">
                              {cat.stockOnHand}
                            </td>
                            {canSeeFinancials && (
                              <td className="px-4 py-2.5 text-right tabular-nums">
                                {fmtUsd(cat.revenue)}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}

      {activeTab === 'inventory' && (
        <div className="space-y-5">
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
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#b4cae6] bg-white px-3 py-1.5 text-xs font-semibold text-[#173f7d] hover:bg-[#edf4fc]"
                  >
                    Open Inventory Workspace
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
                <KpiCard label="Tracked positions" value={inv.totalSkusTracked} variant="blue-teal" />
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

              <section className="overflow-hidden rounded-xl border border-[#c8d8ee] bg-white">
                <div className="border-b border-[#e1ebf7] px-5 py-3">
                  <h2 className="text-sm font-bold text-[#0f2544]">Repeat Purchase Opportunities</h2>
                </div>
                {inv.replenishmentPriority.length === 0 ? (
                  <p className="px-5 py-5 text-xs text-slate-500">
                    No urgent replenishment priorities flagged.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#e1ebf7] bg-[#f4f8fd] text-[#0f2544]">
                        <tr>
                          <th className="px-4 py-2.5 font-semibold">SKU / Branch</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Net Available</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Days Cover</th>
                          <th className="px-4 py-2.5 font-semibold">Urgency</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#edf2f9]">
                        {inv.replenishmentPriority.map((item) => (
                          <tr key={`${item.productId}-${item.branchId}`}>
                            <td className="px-4 py-2.5">
                              <div className="font-semibold text-[#0f2544]">{item.sku}</div>
                              <div className="text-[11px] text-slate-500">
                                {data.branches.find((b) => b.id === item.branchId)?.name ??
                                  item.branchId}
                              </div>
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums">
                              {item.netAvailable}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums">
                              {item.daysOfCover === null
                                ? 'Unavailable'
                                : `${Math.round(item.daysOfCover)} days`}
                            </td>
                            <td className="px-4 py-2.5">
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
