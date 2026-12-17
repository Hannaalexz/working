import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowUpRight, RefreshCw, Sparkles } from 'lucide-react';
import { analyzeInventoryItem } from '../engines/forecasting.ts';
import { evaluateAssetLifecycle } from '../engines/pricingAndAssets.ts';
import { apiRequestJson } from '../lib/firebase.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import { EnterpriseRole, ROLE_PERMISSIONS, type RolePermissions } from '../types/enterprise.ts';

interface BriefingData {
  headline: string;
  actualPerformanceSummary: string;
  forecastAndRiskOutlook: string;
  prioritizedActions: Array<{
    module: string;
    priority: string;
    action: string;
    impact: string;
  }>;
}

interface Props {
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions?: RolePermissions;
  branchFilter: string;
  onNavigate: (tab: string) => void;
  onOpenAiWithPrompt: (prompt: string) => void;
}

export const OverviewView: React.FC<Props> = ({
  data,
  role,
  permissions,
  branchFilter,
  onNavigate,
  onOpenAiWithPrompt,
}) => {
  const perms = permissions ?? ROLE_PERMISSIONS[role];
  const [briefing, setBriefing] = useState<BriefingData | null>(null);
  const [briefingLoading, setBriefingLoading] = useState(false);
  const [briefingError, setBriefingError] = useState('');

  const filteredOrders = useMemo(
    () => data.salesOrders.filter((o) => !branchFilter || o.branchId === branchFilter),
    [data.salesOrders, branchFilter],
  );
  const filteredInventory = useMemo(
    () => data.inventory.filter((i) => !branchFilter || i.branchId === branchFilter),
    [data.inventory, branchFilter],
  );
  const filteredAssets = useMemo(
    () => data.assets.filter((a) => !branchFilter || a.branchId === branchFilter),
    [data.assets, branchFilter],
  );
  const filteredQuotes = useMemo(
    () => data.quotations.filter((q) => !branchFilter || q.branchId === branchFilter),
    [data.quotations, branchFilter],
  );

  const metrics = useMemo(() => {
    const totalRevenue = filteredOrders.reduce((s, o) => s + o.totalAmount, 0);
    const avgOrderValue = filteredOrders.length ? totalRevenue / filteredOrders.length : 0;
    const convertedQuotes = filteredQuotes.filter((q) =>
      ['Accepted', 'Converted'].includes(q.status),
    ).length;
    const conversionRate = filteredQuotes.length
      ? Math.round((convertedQuotes / filteredQuotes.length) * 100)
      : 0;

    const invAnalyses = filteredInventory.map((i) =>
      analyzeInventoryItem(i, data.products.find((p) => p.id === i.productId)),
    );
    const hasInventoryValuation =
      perms.viewCostsAndMargins &&
      invAnalyses.every((a) => typeof a.stockValue === 'number');
    const totalInventoryValue = hasInventoryValuation
      ? invAnalyses.reduce((s, a) => s + (a.stockValue ?? 0), 0)
      : undefined;
    const totalInventoryUnits = invAnalyses.reduce((s, a) => s + a.availableQty, 0);
    const stockoutRiskCount = invAnalyses.filter(
      (a) => a.healthStatus === 'Critical Stockout Risk' || a.healthStatus === 'Reorder Now',
    ).length;
    const excessValue = hasInventoryValuation
      ? invAnalyses.reduce((s, a) => s + (a.excessStockValue ?? 0), 0)
      : undefined;

    const activeCustomers = data.customers.filter((c) => c.retentionTier !== 'Inactive').length;
    const atRiskCount = data.customers.filter(
      (c) => c.retentionTier === 'At-Risk' || c.retentionTier === 'Inactive',
    ).length;
    const dueReplenishment = data.replenishmentOpportunities.filter((r) =>
      ['Identified', 'Queued for Approval'].includes(r.status),
    ).length;

    const assetEvals = filteredAssets.map((a) => evaluateAssetLifecycle(a, data.serviceRecords));
    const underWarranty = assetEvals.filter((e) => e.daysUntilExpiry >= 0).length;
    const expiringSoon = assetEvals.filter(
      (e) => e.daysUntilExpiry >= 0 && e.daysUntilExpiry <= 90,
    ).length;
    const refreshOpps = assetEvals.filter(
      (e) => e.refreshPriority === 'Urgent Refresh' || e.refreshPriority === 'Plan Upgrade',
    ).length;

    return {
      totalRevenue,
      avgOrderValue,
      quotesCount: filteredQuotes.length,
      conversionRate,
      totalInventoryValue,
      totalInventoryUnits,
      stockoutRiskCount,
      excessValue,
      activeCustomers,
      atRiskCount,
      dueReplenishment,
      totalAssets: filteredAssets.length,
      underWarranty,
      expiringSoon,
      refreshOpps,
    };
  }, [filteredOrders, filteredQuotes, filteredInventory, filteredAssets, data.products, data.customers, data.replenishmentOpportunities, data.serviceRecords, perms.viewCostsAndMargins]);

  const branchSalesChart = useMemo(() => {
    return data.branches.map((b) => {
      const rev = data.salesOrders
        .filter((o) => o.branchId === b.id)
        .reduce((s, o) => s + o.totalAmount, 0);
      return { branch: b.city, revenue: Math.round(rev) };
    });
  }, [data.branches, data.salesOrders]);

  const categoryChart = useMemo(() => {
    const map = new Map<string, number>();
    for (const order of filteredOrders) {
      const prod = data.products.find((p) => p.id === order.productId);
      const cat = prod?.category ?? 'Other';
      map.set(cat, (map.get(cat) ?? 0) + order.totalAmount);
    }
    return Array.from(map.entries()).map(([category, revenue]) => ({
      category: category.replace('Multifunction Printer', 'MFP').replace('Toner Cartridge', 'Toner'),
      revenue: Math.round(revenue),
    }));
  }, [filteredOrders, data.products]);

  const retentionChart = useMemo(() => {
    const tiers = ['High-Value', 'Loyal', 'At-Risk', 'Inactive'] as const;
    return tiers.map((tier) => ({
      tier,
      count: data.customers.filter((c) => c.retentionTier === tier).length,
    }));
  }, [data.customers]);

  async function handleGenerateBriefing() {
    setBriefingLoading(true);
    setBriefingError('');
    try {
      const json = await apiRequestJson<{ briefing: BriefingData }>('/api/ai/briefing', {
        method: 'POST',
        body: JSON.stringify(branchFilter ? { branchFilter } : {}),
      });
      setBriefing(json.briefing);
    } catch (err) {
      setBriefingError(err instanceof Error ? err.message : 'Unable to generate briefing.');
    } finally {
      setBriefingLoading(false);
    }
  }

  return (
    <div className="space-y-8">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Executive Operations Overview
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Consolidated telemetry across demand forecasting, sales quoting, customer retention, and hardware assets.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() =>
              onOpenAiWithPrompt(
                'Analyze our business performance, identify inventory risks, highlight sales opportunities, identify customers due for replenishment, and show hardware assets approaching warranty expiry. Provide prioritized recommendations.',
              )
            }
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap"
          >
            <Sparkles className="w-4 h-4" />
            Ask Executive Copilot
          </button>
        </div>
      </div>

      {/* 4-Module KPI Strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('sales')}
          className="text-left bg-white border border-slate-200 rounded-lg p-5 hover:border-slate-300 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Sales &amp; Quotations</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            ${metrics.totalRevenue.toLocaleString()}
          </div>
          <div className="mt-2 text-xs text-slate-500 tabular-nums">
            {metrics.quotesCount} quotes · {metrics.conversionRate}% win rate · Avg ${Math.round(metrics.avgOrderValue).toLocaleString()}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('inventory')}
          className="text-left bg-white border border-slate-200 rounded-lg p-5 hover:border-slate-300 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Inventory Health</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {metrics.totalInventoryValue !== undefined
              ? `$${Math.round(metrics.totalInventoryValue).toLocaleString()}`
              : `${metrics.totalInventoryUnits.toLocaleString()} Units`}
          </div>
          <div className="mt-2 text-xs tabular-nums">
            <span className={metrics.stockoutRiskCount > 0 ? 'text-red-700 font-medium' : 'text-emerald-700 font-medium'}>
              {metrics.stockoutRiskCount} reorder alerts
            </span>
            <span className="text-slate-400"> · </span>
            <span className="text-slate-500">
              {metrics.excessValue !== undefined
                ? `Excess $${Math.round(metrics.excessValue).toLocaleString()}`
                : 'Cost valuation restricted'}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('replenishment')}
          className="text-left bg-white border border-slate-200 rounded-lg p-5 hover:border-slate-300 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Customer Retention</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {metrics.dueReplenishment} Due
          </div>
          <div className="mt-2 text-xs tabular-nums">
            <span className="text-slate-600">{metrics.activeCustomers} active accounts</span>
            <span className="text-slate-400"> · </span>
            <span className={metrics.atRiskCount > 0 ? 'text-amber-700 font-medium' : 'text-emerald-700'}>
              {metrics.atRiskCount} at-risk/inactive
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('assets')}
          className="text-left bg-white border border-slate-200 rounded-lg p-5 hover:border-slate-300 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Hardware &amp; Assets</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {metrics.totalAssets} Units
          </div>
          <div className="mt-2 text-xs tabular-nums">
            <span className="text-slate-600">{metrics.underWarranty} under warranty</span>
            <span className="text-slate-400"> · </span>
            <span className={metrics.refreshOpps > 0 ? 'text-amber-700 font-medium' : 'text-slate-500'}>
              {metrics.refreshOpps} refresh candidates
            </span>
          </div>
        </button>
      </div>

      {/* AI Business Intelligence Briefing */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              AI Business Intelligence Briefing
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Synthesized server-side from persisted orders, ROP calculations, replenishment predictions, and asset lifecycles.
            </p>
          </div>
          <button
            type="button"
            onClick={handleGenerateBriefing}
            disabled={briefingLoading}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${briefingLoading ? 'animate-spin' : ''}`} />
            {briefingLoading ? 'Synthesizing Briefing...' : 'Generate Executive Briefing'}
          </button>
        </div>

        {briefingError && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
            {briefingError}
          </div>
        )}

        {!briefing && !briefingLoading && !briefingError && (
          <p className="text-sm text-slate-500">
            Click &ldquo;Generate Executive Briefing&rdquo; to produce a live, evidence-grounded management summary distinguishing verified actuals from forecasts and recommended actions.
          </p>
        )}

        {briefing && (
          <div className="space-y-5">
            <div className="text-base font-semibold text-slate-900">{briefing.headline}</div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div>
                <div className="text-xs font-semibold text-slate-500 mb-1">Verified Actual Performance</div>
                <p className="text-sm text-slate-700 leading-relaxed">{briefing.actualPerformanceSummary}</p>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-500 mb-1">Statistical Forecasts &amp; Risk Outlook</div>
                <p className="text-sm text-slate-700 leading-relaxed">{briefing.forecastAndRiskOutlook}</p>
              </div>
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 mb-2">Prioritized Management Actions</div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500">
                      <th className="py-2 pr-4 font-medium">Module</th>
                      <th className="py-2 pr-4 font-medium">Priority</th>
                      <th className="py-2 pr-4 font-medium">Recommended Action</th>
                      <th className="py-2 font-medium">Expected Impact</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {briefing.prioritizedActions.map((act, i) => (
                      <tr key={i} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-4 font-medium text-slate-800 whitespace-nowrap">{act.module}</td>
                        <td className="py-2.5 pr-4 whitespace-nowrap">
                          <span
                            className={`text-xs font-medium ${
                              act.priority.toLowerCase().includes('high') || act.priority.toLowerCase().includes('critical')
                                ? 'text-red-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {act.priority}
                          </span>
                        </td>
                        <td className="py-2.5 pr-4 text-slate-700">{act.action}</td>
                        <td className="py-2.5 text-slate-500">{act.impact}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Visualizations */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">Revenue by Branch</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={branchSalesChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="branch" tick={{ fontSize: 12, fill: '#64748b' }} />
                <YAxis tick={{ fontSize: 12, fill: '#64748b' }} />
                <Tooltip formatter={(val) => `$${Number(val ?? 0).toLocaleString()}`} />
                <Bar dataKey="revenue" fill="#1d4ed8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">Sales by Product Category</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={categoryChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="category" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis tick={{ fontSize: 12, fill: '#64748b' }} />
                <Tooltip formatter={(val) => `$${Number(val ?? 0).toLocaleString()}`} />
                <Bar dataKey="revenue" fill="#0f172a" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">Customer Retention Segments</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={retentionChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="tier" tick={{ fontSize: 12, fill: '#64748b' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} />
                <Tooltip />
                <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                  {retentionChart.map((entry, idx) => (
                    <Cell
                      key={idx}
                      fill={
                        entry.tier === 'At-Risk'
                          ? '#d97706'
                          : entry.tier === 'Inactive'
                            ? '#dc2626'
                            : entry.tier === 'High-Value'
                              ? '#1d4ed8'
                              : '#16a34a'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
};
