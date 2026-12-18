import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import type { RolePermissions } from '../types/enterprise.ts';
import { EmptyState, KpiCard, PageHeader, StatusBadge, SystemNotice } from './ui/WorkspacePrimitives.tsx';

export function SalesPerformanceView({
  data,
  permissions,
}: {
  data: WorkspaceDataset;
  permissions?: RolePermissions;
}) {
  const summary = data.metricsSummary?.sales;
  const financialsAllowed = permissions ? permissions.viewCostsAndMargins : true;
  const periodLabel = summary
    ? `${summary.periodRange.start ?? 'Start unavailable'} to ${summary.periodRange.end ?? 'End unavailable'}`
    : 'Observed period unavailable';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sales Performance"
        subtitle="A look at your recorded orders and revenue over time."
        badge={
          <StatusBadge tone={data.provenance?.isSynthetic ? 'warning' : 'info'}>
            {data.provenance?.isSynthetic ? 'Demo Data' : 'Live Data'}
          </StatusBadge>
        }
      />

      {summary ? (
        <>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-slate-400" />
              Period: {periodLabel}
            </span>
            <span className="flex items-center gap-1.5">
              <span className={`inline-block h-1.5 w-1.5 rounded-full ${summary.trendStatus === 'sufficient' ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              {summary.trendStatus === 'sufficient' ? 'Sufficient data for trend analysis' : 'Not enough history for reliable trend'}
            </span>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <KpiCard
              label="Total Revenue"
              value={
                !financialsAllowed
                  ? 'Restricted'
                  : summary.orderCount > 0
                    ? new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(summary.revenue)
                    : 'No sales yet'
              }
              subtext={`${summary.orderCount} orders in this period`}
              tone="info"
            />
            <KpiCard
              label="Average Order Value"
              value={
                !financialsAllowed
                  ? 'Restricted'
                  : summary.averageOrderValue === null
                    ? '—'
                    : new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(summary.averageOrderValue)
              }
              subtext={financialsAllowed ? 'Per confirmed order' : 'Not available for your role'}
            />
            <KpiCard
              label="Quote Conversion Rate"
              value={summary.quotationConversionPct === null ? '—' : `${summary.quotationConversionPct}%`}
              subtext="Quotes that became orders"
            />
          </div>

          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-1 text-sm font-semibold text-slate-900">Revenue Over Time</h2>
            <p className="mb-5 text-xs text-slate-400">Actual recorded revenue — no forecast included.</p>
            {summary.revenueTrend.length > 0 ? (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={summary.revenueTrend} margin={{ top: 8, right: 12, left: 8, bottom: 4 }}>
                    <CartesianGrid stroke="#f1f5f9" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} tickFormatter={(value: number) => `$${Number(value).toLocaleString()}`} />
                    <Tooltip
                      contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0', boxShadow: '0 2px 8px rgba(0,0,0,0.08)' }}
                      formatter={(value) => [new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(Number(value)), 'Revenue']}
                    />
                    <Bar dataKey="revenue" name="Revenue" fill="#3b82f6" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState title="No revenue data yet" description="No dated orders found for the current scope." />
            )}
          </section>

          {data.metricsSummary?.provenance.missingDataWarnings.length ? (
            <SystemNotice tone="warning">
              {data.metricsSummary.provenance.missingDataWarnings.join(' · ')}
            </SystemNotice>
          ) : null}
        </>
      ) : (
        <EmptyState title="Sales data unavailable" description="No sales summary could be loaded for the current scope." />
      )}
    </div>
  );
}
