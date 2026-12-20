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
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span>Period: {periodLabel}</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className={summary.trendStatus === 'sufficient' ? 'text-emerald-800' : 'text-amber-900'}>
              {summary.trendStatus === 'sufficient' ? 'Sufficient history for trend analysis' : 'Limited history for reliable trend'}
            </span>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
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
              variant="blue-teal"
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
              variant="coral"
            />
            <KpiCard
              label="Quote Conversion Rate"
              value={summary.quotationConversionPct === null ? '—' : `${summary.quotationConversionPct}%`}
              subtext="Quotes that became orders"
              tone="success"
            />
          </div>

          <section className="amu-section-band overflow-hidden rounded-xl">
            <div className="border-b border-[#b9cde8] bg-[#e3edfc] px-5 py-3.5">
              <h2 className="text-sm font-bold text-[#0f2544]">Revenue Over Time</h2>
              <p className="mt-0.5 text-xs text-slate-600">Actual recorded revenue — no forecast included.</p>
            </div>
            <div className="p-5">
            {summary.revenueTrend.length > 0 ? (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={summary.revenueTrend} margin={{ top: 8, right: 12, left: 8, bottom: 4 }}>
                    <CartesianGrid stroke="#c8d8ee" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#334e70' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#334e70' }} axisLine={false} tickLine={false} tickFormatter={(value: number) => `$${Number(value).toLocaleString()}`} />
                    <Tooltip
                      contentStyle={{ borderRadius: '8px', border: '1px solid #b6cef0', backgroundColor: '#f4f8fd', boxShadow: '0 4px 12px rgba(15,37,68,0.1)' }}
                      formatter={(value) => [new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(Number(value)), 'Revenue']}
                    />
                    <defs>
                      <linearGradient id="amuSalesPerfBar" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#2563eb" />
                        <stop offset="100%" stopColor="#0aa89e" />
                      </linearGradient>
                    </defs>
                    <Bar dataKey="revenue" name="Revenue" fill="url(#amuSalesPerfBar)" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState title="No revenue data yet" description="No dated orders found for the current scope." />
            )}
            </div>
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
