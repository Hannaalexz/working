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
    <div className="space-y-5">
      <PageHeader
        title="Sales performance"
        subtitle="Review observed order and revenue trends. This view does not estimate future revenue or rank salespeople."
        badge={
          <StatusBadge tone={data.provenance?.isSynthetic ? 'warning' : 'info'}>
            {data.provenance?.label ?? 'Authorized workspace data'}
          </StatusBadge>
        }
      />

      {summary ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>Recorded sales period: {periodLabel}</span>
            <span>Trend reliability: {summary.trendStatus === 'sufficient' ? 'Sufficient history' : 'Insufficient history'}</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <KpiCard
              label="Observed revenue"
              value={
                !financialsAllowed
                  ? 'Restricted'
                  : summary.orderCount > 0
                    ? new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(summary.revenue)
                    : 'No recorded sales'
              }
              subtext={
                financialsAllowed
                  ? `${summary.orderCount} recorded orders`
                  : `${summary.orderCount} recorded orders · financials redacted by group policy`
              }
              tone="info"
            />
            <KpiCard
              label="Average order value"
              value={
                !financialsAllowed
                  ? 'Restricted'
                  : summary.averageOrderValue === null
                    ? 'Not available'
                    : new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(summary.averageOrderValue)
              }
              subtext={financialsAllowed ? 'Calculated from recorded orders' : 'Redacted for current AMU group'}
            />
            <KpiCard
              label="Quotation conversion"
              value={summary.quotationConversionPct === null ? 'Not available' : `${summary.quotationConversionPct}%`}
              subtext="Based on recorded quotation statuses"
            />
          </div>
          <section className="rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
            <div className="mb-4">
              <h2 className="text-sm font-semibold text-slate-900">Recorded revenue by period</h2>
              <p className="mt-1 text-xs text-slate-500">Historical totals only; no forecast is included in this chart.</p>
            </div>
            {summary.revenueTrend.length > 0 ? (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={summary.revenueTrend} margin={{ top: 8, right: 12, left: 8, bottom: 4 }}>
                    <CartesianGrid stroke="#e2e8f0" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} tickFormatter={(value: number) => `$${Number(value).toLocaleString()}`} />
                    <Tooltip formatter={(value) => [new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(Number(value)), 'Recorded revenue']} />
                    <Bar dataKey="revenue" name="Recorded revenue" fill="#2875d2" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState title="No revenue trend available" description="No dated order history was returned for the current authorized scope." />
            )}
          </section>
          {data.metricsSummary?.provenance.missingDataWarnings.length ? (
            <SystemNotice tone="warning" title="Interpret with care">
              {data.metricsSummary.provenance.missingDataWarnings.join(' · ')}
            </SystemNotice>
          ) : null}
        </>
      ) : (
        <EmptyState title="Sales summary unavailable" description="The current workspace response does not include a server-computed sales summary." />
      )}
    </div>
  );
}
