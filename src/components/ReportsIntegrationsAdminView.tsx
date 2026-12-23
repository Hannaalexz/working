import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Download, Lock, RefreshCw } from 'lucide-react';
import type { InstalledBaseIntelligence } from '../engines/pricingAndAssets.ts';
import { apiRequestJson } from '../lib/firebase.ts';
import { ACTIONS, TERMS } from '../lib/terminology.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type AuthContext,
  type EnterpriseMetricsSummary,
  type IntegrationDiagnosticsResponse,
  type RolePermissions,
} from '../types/enterprise.ts';
import { exportRowsToCsv, exportRowsToExcel, exportTableToPdf } from '../utils/exportReports.ts';
import { PageHeader, StatusBadge, SystemNotice } from './ui/WorkspacePrimitives.tsx';

interface Props {
  mode: 'reports' | 'integrations';
  data: WorkspaceDataset;
  role: EnterpriseRole;
  authContext: AuthContext;
  permissions?: RolePermissions;
  branchFilter?: string;
}

function odooReadiness(
  status: IntegrationDiagnosticsResponse['connectionStatus'] | undefined,
  loading: boolean,
  error: string,
): { label: string; tone: 'neutral' | 'warning' | 'success' | 'danger' } {
  if (status === 'connected') return { label: 'Connected and verified', tone: 'success' };
  if (status === 'standby-synthetic') return { label: TERMS.demoDataNotice, tone: 'warning' };
  if (status === 'configured-unprobed') return { label: 'Configured but unverified', tone: 'warning' };
  if (status === 'not-configured') return { label: 'Not configured', tone: 'neutral' };
  if (status === 'auth-failed' || status === 'access-denied') {
    return { label: 'Integration error', tone: 'danger' };
  }
  if (status === 'timeout' || status === 'network-error' || status === 'unavailable') {
    return { label: 'Temporarily unavailable', tone: 'warning' };
  }
  if (loading) return { label: 'Checking server diagnostics…', tone: 'neutral' };
  if (error) return { label: 'Unable to verify', tone: 'danger' };
  return { label: 'Not yet checked', tone: 'neutral' };
}

function IntegrationStatusCard({
  title,
  status,
  tone,
  detail,
}: {
  title: string;
  status: string;
  tone: 'neutral' | 'warning' | 'success' | 'danger' | 'info';
  detail: string;
}) {
  return (
    <section className="space-y-2 amu-section-band rounded-xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-[#0f2544]">{title}</h3>
        <StatusBadge tone={tone}>{status}</StatusBadge>
      </div>
      <p className="text-xs leading-relaxed text-slate-600">{detail}</p>
    </section>
  );
}

const REPORT_CATALOG = [
  { id: 'exec', category: 'Executive', title: 'Executive Business Performance Report', desc: 'Cross-module revenue, inventory health, retention, and asset summary.' },
  { id: 'sales', category: 'Sales', title: 'Sales Performance Report', desc: 'Historical sales orders by customer, branch, SKU, and revenue.' },
  { id: 'quote_perf', category: 'Sales', title: 'Quotation Performance Report', desc: 'Quotation pipeline, discounts, totals, and approval statuses.' },
  { id: 'forecast', category: 'Demand & inventory', title: 'Product Demand Forecast Report', desc: 'Server-computed 30-day SKU outlooks, observed trend, reliability, and backtest error.' },
  { id: 'inv_opt', category: 'Demand & inventory', title: 'Inventory Position Report', desc: 'Branch stock positions, recorded policy thresholds, and supported days of cover.' },
  { id: 'reorder', category: 'Demand & inventory', title: 'Stock Review Report', desc: 'Items with observed stock risks against recorded inventory policies.' },
  { id: 'slow', category: 'Demand & inventory', title: 'Slow-Moving & High-Cover Report', desc: 'Inventory positions flagged by observed 90-day sales history or supported high-stock-cover signals.' },
  { id: 'cust_hist', category: 'Customer intelligence', title: 'Customer Purchase History Report', desc: 'Customer lifetime value, average order value, and cadence.' },
  { id: 'cust_replenish', category: 'Customer intelligence', title: 'Customer Replenishment Report', desc: 'Predicted toner/ink reorder dates, confidence, and outreach status.' },
  { id: 'cust_retention', category: 'Customer intelligence', title: 'Customer Retention Report', desc: 'Retention tier segmentation highlighting At-Risk & Inactive accounts.' },
  { id: 'asset_reg', category: 'Installed base & service', title: 'Installed-Base Register', desc: 'Authorized asset details, provenance, and missing-data indicators.' },
  { id: 'warranty', category: 'Installed base & service', title: 'Warranty Status Report', desc: 'Recorded warranty status, verified expiry dates, and unknown or invalid fields.' },
  { id: 'service', category: 'Installed base & service', title: 'Service History Report', desc: 'Chronological service tickets, technicians, parts, and repair costs.' },
  { id: 'refresh', category: 'Installed base & service', title: 'Installed-Base Follow-Up Report', desc: 'Evidence-backed warranty, lifecycle, and repeat-service follow-ups; no estimated deal values.' },
] as const;
const REPORT_CATEGORIES = [
  'Executive',
  'Sales',
  'Demand & inventory',
  'Customer intelligence',
  'Installed base & service',
] as const;

interface DemandInventoryReportData {
  products: Array<{
    sku: string;
    productName: string;
    forecastMethod: string | null;
    trendDirection: string;
    predictedTotalUnits: number | null;
    predictedDailyRate: number | null;
    reliability: string;
    backtest: { weightedAbsolutePercentageError: number | null } | null;
    missingPeriods: string[];
  }>;
  inventoryPositions: Array<{
    sku: string;
    productName: string;
    category: string | null;
    branchId: string;
    availableQty: number;
    netAvailableQty: number;
    onOrderQty: number;
    dailySalesVelocity: number | null;
    daysOfCover: number | null;
    daysSinceLastSale: number | null;
    maxStockLevel: number | null;
    excessUnits: number | null;
    status: string;
    reliability: string;
    reason: string;
    evidence: string[];
    missingInformation: string[];
  }>;
}

export const ReportsIntegrationsAdminView: React.FC<Props> = ({
  mode,
  data,
  role,
  authContext,
  permissions,
  branchFilter = '',
}) => {
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [diagnostics, setDiagnostics] = useState<IntegrationDiagnosticsResponse | null>(null);
  const [serverHealth, setServerHealth] = useState<{
    status?: string;
    service?: string;
    port?: number;
    dataSourceMode?: string;
    aiConfigured?: boolean;
    aiModel?: string;
    authBackend?: string;
    authDurable?: boolean;
    authReadinessError?: string | null;
    nodeEnv?: string;
    serverTime?: string;
  } | null>(null);
  const [loadingDiag, setLoadingDiag] = useState(false);
  const [diagError, setDiagError] = useState('');
  const [exportingReport, setExportingReport] = useState('');
  const perms = permissions ?? ROLE_PERMISSIONS[role];
  const allBranches = !branchFilter || branchFilter.trim().toLowerCase() === 'all';

  const loadDiagnostics = useCallback(
    async (probe = false) => {
      if (!perms.manageUsersAndIntegrations) return;
      setLoadingDiag(true);
      setDiagError('');
      try {
        const [diagRes, healthRes] = await Promise.all([
          apiRequestJson<IntegrationDiagnosticsResponse>(
            `/api/integrations/health${probe ? '?probe=true' : ''}`,
          ),
          apiRequestJson<typeof serverHealth>('/api/health', { method: 'GET' }).catch(() => null),
        ]);
        setDiagnostics(diagRes);
        if (healthRes) setServerHealth(healthRes);
      } catch (err) {
        setDiagError(err instanceof Error ? err.message : 'Unable to inspect integration diagnostics.');
      } finally {
        setLoadingDiag(false);
      }
    },
    [perms.manageUsersAndIntegrations],
  );

  useEffect(() => {
    if (mode === 'integrations' && perms.manageUsersAndIntegrations) {
      void loadDiagnostics(false);
    }
  }, [mode, perms.manageUsersAndIntegrations, loadDiagnostics]);

  async function loadDemandInventoryReportData(): Promise<DemandInventoryReportData> {
    const query = new URLSearchParams({ horizonDays: '30' });
    if (branchFilter && branchFilter.trim().toLowerCase() !== 'all') {
      query.set('branchId', branchFilter);
    }
    return apiRequestJson<DemandInventoryReportData>(
      `/api/analytics/demand-inventory?${query.toString()}`,
      { method: 'GET' },
    );
  }

  async function loadInstalledBaseReportData(): Promise<InstalledBaseIntelligence> {
    const query = new URLSearchParams({ attentionDays: '90' });
    if (branchFilter && branchFilter.trim().toLowerCase() !== 'all') {
      query.set('branchId', branchFilter);
    }
    return apiRequestJson<InstalledBaseIntelligence>(
      `/api/installed-base/intelligence?${query.toString()}`,
      { method: 'GET' },
    );
  }

  async function buildReportRows(reportId: string): Promise<Array<Record<string, unknown>>> {
    switch (reportId) {
      case 'exec': {
        const query = new URLSearchParams();
        if (branchFilter && branchFilter.trim().toLowerCase() !== 'all') {
          query.set('branchId', branchFilter);
        }
        const [installedBase, scopedSummary] = await Promise.all([
          loadInstalledBaseReportData(),
          data.metricsSummary
            ? Promise.resolve(data.metricsSummary)
            : apiRequestJson<{ summary?: EnterpriseMetricsSummary }>(
                `/api/analytics/summary${query.toString() ? `?${query.toString()}` : ''}`,
                { method: 'GET' },
              ).then((payload) => {
                if (!payload?.summary) {
                  throw new Error('Server analytics summary response did not include a summary payload.');
                }
                return payload.summary;
              }),
        ]);
        return [
          {
            Domain: 'Sales',
            Metric: 'Realized Revenue',
            Value: `$${scopedSummary.sales.revenue.toLocaleString()}`,
            Detail: `${scopedSummary.sales.orderCount} orders · AOV ${scopedSummary.sales.averageOrderValue !== null ? `$${scopedSummary.sales.averageOrderValue.toLocaleString()}` : 'N/A'}`,
          },
          {
            Domain: 'Sales',
            Metric: 'Open Quotations',
            Value: `$${scopedSummary.sales.openQuotationsValue.toLocaleString()}`,
            Detail: `${scopedSummary.sales.openQuotationsCount} open quotes · Conversion ${scopedSummary.sales.quotationConversionPct === null ? 'unavailable' : `${scopedSummary.sales.quotationConversionPct}%`}`,
          },
          {
            Domain: 'Customers',
            Metric: 'Customer Activity',
            Value: `${scopedSummary.customers.activeCustomers} active / ${scopedSummary.customers.totalCustomers} total`,
            Detail: `${scopedSummary.customers.repeatCustomers} repeat · ${scopedSummary.customers.newCustomers} new · ${scopedSummary.customers.decliningCustomers} declining`,
          },
          {
            Domain: 'Inventory',
            Metric: 'Stock Health',
            Value: `${scopedSummary.inventory.totalNetAvailable} available (${scopedSummary.inventory.totalStockOnHand} on-hand)`,
            Detail: `${scopedSummary.inventory.potentialStockoutCount} stockout risk · ${scopedSummary.inventory.reorderRiskCount} recorded reorder alerts · ${scopedSummary.inventory.insufficientDataCount} positions with insufficient demand/policy data · Valuation ${scopedSummary.inventory.stockValuation !== null ? `$${scopedSummary.inventory.stockValuation.toLocaleString()}` : 'unavailable or restricted'}`,
          },
          {
            Domain: 'Products',
            Metric: 'Catalog & Best Seller',
            Value: `${scopedSummary.products.activeCatalogProducts} active SKUs`,
            Detail: scopedSummary.products.bestSellingProducts[0]
              ? `Top SKU: ${scopedSummary.products.bestSellingProducts[0].sku} ($${scopedSummary.products.bestSellingProducts[0].revenue.toLocaleString()})`
              : 'No recorded SKU sales',
          },
          {
            Domain: 'Assets & Service',
            Metric: 'Installed Base',
            Value: `${installedBase.summary.assetCount} assets (${installedBase.summary.customerLinkedAssetCount} customer-linked)`,
            Detail: `${installedBase.summary.approachingWarrantyCount} approaching expiry · ${installedBase.summary.expiredWarrantyCount} expired · ${installedBase.summary.unknownWarrantyCount} unknown/invalid warranty · ${installedBase.summary.incompleteRecordCount} incomplete records`,
          },
        ];
      }
      case 'sales':
        return data.salesOrders
          .filter((order) => allBranches || order.branchId === branchFilter)
          .map((o) => ({
          OrderNumber: o.orderNumber,
          Date: o.orderDate,
          Customer: o.customerName,
          Branch: o.branchId,
          SKU: o.sku,
          Quantity: o.quantity,
          TotalAmount: o.totalAmount,
          }));
      case 'forecast':
        {
          const intelligence = await loadDemandInventoryReportData();
          return intelligence.products.map((f) => ({
            SKU: f.sku,
            Product: f.productName,
            Method: f.forecastMethod ?? 'Unavailable',
            Trend: f.trendDirection,
            Forecast30dUnits: f.predictedTotalUnits ?? 'Insufficient history',
            DailyRate: f.predictedDailyRate,
            Reliability: f.reliability,
            WAPE_Pct: f.backtest?.weightedAbsolutePercentageError ?? 'Unavailable',
            MissingMonths: f.missingPeriods.join(', '),
          }));
        }
      case 'inv_opt': {
        const { inventoryPositions } = await loadDemandInventoryReportData();
        return inventoryPositions.map((position) => ({
          SKU: position.sku,
          Product: position.productName,
          Category: position.category ?? 'Unknown',
          Branch: position.branchId,
          AvailableQty: position.availableQty,
          NetAvailable: position.netAvailableQty,
          OnOrder: position.onOrderQty,
          DailySalesVelocity: position.dailySalesVelocity ?? 'Insufficient history',
          DaysOfCover: position.daysOfCover ?? 'Unavailable',
          Status: position.status,
          Reliability: position.reliability,
          MissingInformation: position.missingInformation.join('; '),
        }));
      }
      case 'reorder': {
        const { inventoryPositions } = await loadDemandInventoryReportData();
        return inventoryPositions
          .filter((position) => position.status === 'potential-shortage')
          .map((position) => ({
            SKU: position.sku,
            Product: position.productName,
            Branch: position.branchId,
            AvailableQty: position.availableQty,
            NetAvailable: position.netAvailableQty,
            OnOrder: position.onOrderQty,
            Reason: position.reason,
            Evidence: position.evidence.join('; '),
            Action: 'Review recorded stock policy and supplier information',
            Reliability: position.reliability,
            MissingInformation: position.missingInformation.join('; '),
          }));
      }
      case 'slow': {
        const { inventoryPositions } = await loadDemandInventoryReportData();
        return inventoryPositions
          .filter((position) => position.status === 'slow-moving' || position.status === 'high-stock-cover')
          .map((position) => ({
            SKU: position.sku,
            Product: position.productName,
            Branch: position.branchId,
            AvailableQty: position.availableQty,
            DaysSinceLastSale: position.daysSinceLastSale ?? 'No observed sale',
            ExcessUnits: position.excessUnits ?? 'Not established',
            Classification: position.status,
            Reason: position.reason,
            Evidence: position.evidence.join('; '),
            Reliability: position.reliability,
          }));
      }
      case 'cust_hist':
      case 'cust_retention':
        return data.customers
          .filter((customer) => allBranches || customer.branchId === branchFilter)
          .map((c) => ({
          Customer: c.name,
          Segment: c.segment,
          City: c.city,
          RetentionTier: c.retentionTier,
          LifetimeValue: c.lifetimeValue,
          FrequencyDays: c.purchaseFrequencyDays,
          LastPurchase: c.lastPurchaseDate || 'N/A',
          }));
      case 'cust_replenish': {
        const customerBranchById = new Map(data.customers.map((customer) => [customer.id, customer.branchId]));
        return data.replenishmentOpportunities
          .filter((opportunity) => allBranches || customerBranchById.get(opportunity.customerId) === branchFilter)
          .map((opportunity) => ({
          Customer: opportunity.customerName,
          ConsumableSKU: opportunity.consumableSku,
          Basis: opportunity.predictionBasis,
          ExpectedDate: opportunity.expectedDate,
          RecommendedQty: opportunity.recommendedQty,
          ConfidencePct: opportunity.confidencePct,
          Status: opportunity.status,
          }));
      }
      case 'quote_perf':
        return data.quotations
          .filter((quote) => allBranches || quote.branchId === branchFilter)
          .map((q) => ({
          QuoteNumber: q.quoteNumber,
          Version: q.version,
          Customer: q.customerName,
          Status: q.status,
          DiscountPct: q.discountPct,
          TotalAmount: q.totalAmount,
          }));
      case 'asset_reg':
        {
          const installedBase = await loadInstalledBaseReportData();
          return installedBase.assets.map((asset) => ({
            AssetId: asset.assetId,
            AssetTag: asset.assetTag ?? 'Unavailable',
            SerialNumber: asset.serialNumber ?? 'Unavailable',
            Model: asset.model,
            Customer: asset.customerName,
            Location: asset.location,
            Branch: asset.branchId,
            DataSource: asset.dataSource,
            MissingInformation: asset.missingInformation.join('; '),
          }));
        }
      case 'warranty': {
        const installedBase = await loadInstalledBaseReportData();
        return installedBase.assets.map((asset) => ({
          AssetId: asset.assetId,
          SerialNumber: asset.serialNumber ?? 'Unavailable',
          Customer: asset.customerName,
          WarrantyStatus: asset.warrantyStatus,
          WarrantyExpiry: asset.warrantyExpiry ?? 'Unavailable',
          DaysToExpiry: asset.daysUntilWarrantyExpiry ?? 'Unavailable',
          Branch: asset.branchId,
          DataSource: asset.dataSource,
          MissingInformation: asset.missingInformation.join('; '),
        }));
      }
      case 'refresh': {
        const installedBase = await loadInstalledBaseReportData();
        return installedBase.opportunities.map((opportunity) => ({
          Customer: opportunity.customerName,
          AssetId: opportunity.assetId,
          SerialNumber: opportunity.serialNumber ?? 'Unavailable',
          Branch: opportunity.branchId,
          OpportunityType: opportunity.opportunityType,
          Evidence: opportunity.evidence.join('; '),
          RecommendedNextAction: opportunity.recommendedNextAction,
          EvidenceQuality: opportunity.evidenceQuality,
          MissingInformation: opportunity.missingInformation.join('; '),
        }));
      }
      case 'service':
        {
          const scopedAssetIds = new Set(
            data.assets
              .filter((asset) => allBranches || asset.branchId === branchFilter)
              .map((asset) => asset.id),
          );
        return data.serviceRecords
          .filter((record) => allBranches || scopedAssetIds.has(record.assetId))
          .map((s) => ({
          Date: s.serviceDate,
          SerialNumber: s.serialNumber,
          Customer: s.customerName,
          Fault: s.faultDescription,
          Technician: s.technicianName,
          WarrantyClaim: s.warrantyClaimStatus,
          TotalCost:
            perms.viewCostsAndMargins &&
            typeof s.laborCost === 'number' &&
            typeof s.serviceCost === 'number'
              ? s.laborCost + s.serviceCost
              : 'Restricted',
          }));
        }
      default:
        return [];
    }
  }

  async function handleExport(reportId: string, title: string, format: 'csv' | 'xlsx' | 'pdf') {
    if (!perms.exportReports) {
      setError(`Role ${role} is not permitted to export enterprise reports.`);
      return;
    }
    setError('');
    setFeedback('');
    setExportingReport(reportId);
    try {
      const rows = await buildReportRows(reportId);
      if (rows.length === 0) {
        setError(`No records are available in the current scope to export "${title}".`);
        return;
      }
      const slug = `amu_${reportId}_${new Date().toISOString().slice(0, 10)}`;
      const branchLabel = allBranches ? 'All Authorized Branches' : branchFilter;
      const subtitle = `${data.provenance?.isSynthetic ? `${TERMS.demoDataNotice} · ` : ''}${TERMS.selectedBranch}: ${branchLabel} · Exported by ${role}`;
      if (format === 'csv') exportRowsToCsv(slug, rows);
      else if (format === 'xlsx') exportRowsToExcel(slug, title, rows);
      else exportTableToPdf(slug, title, subtitle, rows);
      setFeedback(`Exported "${title}" (${rows.length} rows, ${format.toUpperCase()}).`);
    } catch (exportError) {
      setError(
        exportError instanceof Error
          ? exportError.message
          : `Unable to build authorized "${title}".`,
      );
    } finally {
      setExportingReport('');
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={mode === 'reports' ? 'Reports Center' : 'Integrations'}
        subtitle={
          mode === 'reports'
            ? 'Export reports from the currently authorized data scope.'
            : 'Server-reported integration status. Unreported states remain explicitly unverified.'
        }
        badge={
          mode === 'integrations'
            ? <StatusBadge tone="neutral">Read-only</StatusBadge>
            : <StatusBadge tone={data.provenance?.isSynthetic ? 'warning' : 'info'}>
                {data.provenance?.isSynthetic ? TERMS.demoDataNotice : 'Authorized workspace data'}
              </StatusBadge>
        }
      />

      {error && <SystemNotice tone="error" title="Unable to prepare report">{error}</SystemNotice>}
      {feedback && <SystemNotice tone="success">{feedback}</SystemNotice>}

      {mode === 'reports' && (
        <div className="space-y-4">
          {!perms.exportReports && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900 flex items-center gap-2">
              <Lock className="w-4 h-4 shrink-0" />
              <span>Report exports are restricted for role {role}.</span>
            </div>
          )}
          <div className="text-xs text-slate-500">{REPORT_CATALOG.length} generated report types · Exports use the current authorized scope.</div>
          {REPORT_CATEGORIES.map((category) => {
            const reports = REPORT_CATALOG.filter((report) => report.category === category);
            return (
              <section key={category} className="space-y-3">
                <div className="flex items-center justify-between border-b border-[#bfd1ea] pb-2">
                  <h2 className="text-sm font-semibold text-[#0f2544]">{category}</h2>
                  <StatusBadge tone="neutral">{reports.length} reports</StatusBadge>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {reports.map((rep) => (
                    <article
                      key={rep.id}
                      className="flex min-w-0 flex-col justify-between gap-3 rounded-lg border border-[#bfd1ea] bg-[#e6eef8] p-4"
                    >
                      <div>
                        <h3 className="text-sm font-semibold text-[#0f2544]">{rep.title}</h3>
                        <p className="mt-1 text-xs leading-relaxed text-slate-600">{rep.desc}</p>
                      </div>
                      <div className="flex flex-wrap gap-2 border-t border-[#cad9ee] pt-3">
                        {(['pdf', 'xlsx', 'csv'] as const).map((format) => (
                          <button
                            key={format}
                            type="button"
                            disabled={!perms.exportReports || exportingReport === rep.id}
                            onClick={() => void handleExport(rep.id, rep.title, format)}
                            className={`inline-flex items-center justify-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium disabled:opacity-50 ${
                              format === 'pdf'
                                ? 'bg-[#2563eb] text-white hover:bg-[#1d4ed8]'
                                : 'bg-[#dce8f8] text-slate-700 hover:bg-slate-200'
                            }`}
                          >
                            <Download className="h-3 w-3" />
                            {exportingReport === rep.id ? 'Building…' : format === 'xlsx' ? 'Excel' : format.toUpperCase()}
                          </button>
                        ))}
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {mode === 'integrations' && (
        <div className="space-y-6">
          <SystemNotice tone="info" title="Runtime diagnostics from server endpoints">
            Status cards below combine <code>/api/integrations/health</code> (Odoo 18 readiness) and{' '}
            <code>/api/health</code> (authentication persistence, data source mode, and Gemini configuration).
          </SystemNotice>

          {/* Permission-Gated Odoo 18 Integration Diagnostics */}
          {!perms.manageUsersAndIntegrations ? (
            <div className="p-4 amu-section-band rounded-xl text-xs text-slate-600 flex items-center gap-2">
              <Lock className="w-4 h-4 text-slate-400 shrink-0" />
              <span>
                Integration health &amp; Odoo 18 model-mapping diagnostics are restricted to System Administrator and Executive Management roles.
              </span>
            </div>
          ) : (
            <div className="rounded-lg border border-[#bfd1ea] bg-[#e6eef8] p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-[#0f2544] flex items-center gap-2">
                    <Activity className="w-4 h-4 text-[#2563eb]" />
                    Odoo 18 ERP · Read-Only
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Server-evaluated readiness, authentication state, and AMU custom model/field contract checks. Credentials and private URLs are never exposed.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={loadingDiag}
                  onClick={() => void loadDiagnostics(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#2563eb] hover:bg-[#1d4ed8] rounded-md disabled:opacity-50 self-start"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingDiag ? 'animate-spin' : ''}`} />
                  {ACTIONS.testConnections}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge tone={odooReadiness(diagnostics?.connectionStatus, loadingDiag, diagError).tone}>
                  {odooReadiness(diagnostics?.connectionStatus, loadingDiag, diagError).label}
                </StatusBadge>
                <span className="text-xs text-slate-500">
                  {diagnostics?.readOnlyEnforced ? 'Mutations disabled by server' : 'Waiting for server diagnostics'}
                </span>
              </div>

              {diagError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                  {diagError}
                </div>
              )}

              {diagnostics && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 xl:grid-cols-4">
                    <div className="p-3 bg-[#e6eef8] border border-[#bfd1ea] rounded-md">
                      <div className="text-slate-500">Data Source Mode</div>
                      <div className="font-mono font-semibold text-[#0f2544] mt-1">
                        {diagnostics.mode}
                      </div>
                    </div>
                    <div className="p-3 bg-[#e6eef8] border border-[#bfd1ea] rounded-md">
                      <div className="text-slate-500">Odoo Config Present</div>
                      <div className="font-semibold text-[#0f2544] mt-1">
                        {diagnostics.configPresent ? 'Configured' : 'Not Configured'}
                      </div>
                    </div>
                    <div className="p-3 bg-[#e6eef8] border border-[#bfd1ea] rounded-md">
                      <div className="text-slate-500">Connection Status</div>
                      <div className="font-semibold mt-1 text-[#0f2544]">{diagnostics.connectionStatus}</div>
                    </div>
                    <div className="p-3 bg-[#e6eef8] border border-[#bfd1ea] rounded-md">
                      <div className="text-slate-500">Authentication Status</div>
                      <div className="font-semibold text-[#0f2544] mt-1">
                        {diagnostics.authenticationStatus} ({diagnostics.authMethod})
                      </div>
                    </div>
                    <div className="p-3 bg-[#e6eef8] border border-[#bfd1ea] rounded-md">
                      <div className="text-slate-500">API Latency</div>
                      <div className="font-mono text-[#0f2544] mt-1">
                        {diagnostics.latencyMs !== null ? `${diagnostics.latencyMs} ms` : 'N/A'}
                      </div>
                    </div>
                    <div className="p-3 bg-[#e6eef8] border border-[#bfd1ea] rounded-md">
                      <div className="text-slate-500">Last Health Check</div>
                      <div className="font-mono text-[11px] text-[#0f2544] mt-1 truncate">
                        {diagnostics.lastSuccessfulHealthCheckAt || 'None yet'}
                      </div>
                    </div>
                    <div className="p-3 bg-[#e6eef8] border border-[#bfd1ea] rounded-md">
                      <div className="text-slate-500">Last Odoo Retrieval</div>
                      <div className="font-mono text-[11px] text-[#0f2544] mt-1 truncate">
                        {diagnostics.lastRetrievalAt || 'None yet'}
                      </div>
                    </div>
                    <div className="p-3 bg-[#e6eef8] border border-[#bfd1ea] rounded-md">
                      <div className="text-slate-500">Write-Back Mode</div>
                      <div className="font-semibold text-[#0f2544] mt-1">
                        Read-Only Enforced
                      </div>
                    </div>
                    {diagnostics.dataSourceLabel && (
                      <div className="p-3 bg-[#e6eef8] border border-[#bfd1ea] rounded-md sm:col-span-2">
                        <div className="text-slate-500">Source Provenance Label</div>
                        <div className="font-semibold text-[#0f2544] mt-1">
                          {diagnostics.dataSourceLabel}
                        </div>
                      </div>
                    )}
                    {diagnostics.availableModels && diagnostics.availableModels.length > 0 && (
                      <div className="p-3 bg-[#e6eef8] border border-[#bfd1ea] rounded-md sm:col-span-2">
                        <div className="text-slate-500">Verified Accessible Models ({diagnostics.availableModels.length})</div>
                        <div className="font-mono text-[11px] text-[#0f2544] mt-1">
                          {diagnostics.availableModels.join(', ')}
                        </div>
                      </div>
                    )}
                  </div>

                  {diagnostics.missingEnvVars.length > 0 && (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900">
                      Missing server environment variable(s):{' '}
                      <span className="font-mono">{diagnostics.missingEnvVars.join(', ')}</span>
                    </div>
                  )}

                  {diagnostics.errorSummary && (
                    <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                      Diagnostic error{diagnostics.errorCode ? ` (${diagnostics.errorCode})` : ''}: {diagnostics.errorSummary}
                    </div>
                  )}

                  {diagnostics.partialDataset && diagnostics.truncatedDomains && diagnostics.truncatedDomains.length > 0 && (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900">
                      Partial dataset retrieved — pagination cap reached on:{' '}
                      <span className="font-mono">{diagnostics.truncatedDomains.join(', ')}</span>
                    </div>
                  )}

                  {diagnostics.warnings && diagnostics.warnings.length > 0 && (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900 space-y-1">
                      {diagnostics.warnings.map((w, idx) => (
                        <div key={idx}>{w}</div>
                      ))}
                    </div>
                  )}

                  {diagnostics.missingRequiredModels.length > 0 && (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900">
                      Missing Odoo model(s):{' '}
                      <span className="font-mono">{diagnostics.missingRequiredModels.join(', ')}</span>
                    </div>
                  )}

                  <div className="overflow-x-auto border border-[#bfd1ea] rounded-md">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#bfd1ea] bg-[#e6eef8] text-slate-500">
                          <th className="py-2.5 px-3 font-medium">Domain</th>
                          <th className="py-2.5 px-3 font-medium">Odoo Model</th>
                          <th className="py-2.5 px-3 font-medium">Mapping Status</th>
                          <th className="py-2.5 px-3 font-medium">Missing / Unconfirmed Fields</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#cad9ee]">
                        {diagnostics.mappingStatus.map((m) => (
                          <tr key={m.domain}>
                            <td className="py-2.5 px-3 font-medium text-[#0f2544]">{m.domain}</td>
                            <td className="py-2.5 px-3 font-mono text-slate-700">{m.odooModel}</td>
                            <td className="py-2.5 px-3">
                              <StatusBadge
                                tone={
                                  m.status === 'mapped-standard'
                                    ? 'success'
                                    : m.status === 'missing-in-odoo'
                                      ? 'danger'
                                      : 'warning'
                                }
                              >
                                {m.status}
                              </StatusBadge>
                            </td>
                            <td className="py-2.5 px-3 text-slate-600">
                              {m.missingOrUnconfirmedFields.length > 0
                                ? m.missingOrUnconfirmedFields.join(', ')
                                : 'All mapped'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {data.provenance?.dataReadiness && data.provenance.dataReadiness.length > 0 && (
            <section className="rounded-lg border border-[#bfd1ea] bg-[#e6eef8] p-4 sm:p-5 space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-[#0f2544]">Workspace Domain Data Readiness</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {data.provenance?.isSynthetic === false
                    ? 'Actual availability retrieved from Odoo 18 via the dedicated read-only integration account. Missing or empty models stay empty without synthetic substitution.'
                    : 'Currently running in synthetic demonstration mode (not live Odoo 18). Domain rows show the demonstration dataset structure and will reflect live Odoo 18 availability once connected.'}
                </p>
              </div>
              <div className="overflow-x-auto border border-[#bfd1ea] rounded-md">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#bfd1ea] bg-[#e6eef8] text-slate-500">
                      <th className="py-2 px-3 font-medium">Domain</th>
                      <th className="py-2 px-3 font-medium">Odoo Model</th>
                      <th className="py-2 px-3 font-medium">Readiness</th>
                      <th className="py-2 px-3 font-medium">Records</th>
                      <th className="py-2 px-3 font-medium">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#cad9ee]">
                    {data.provenance.dataReadiness.map((item) => (
                      <tr key={item.domain}>
                        <td className="py-2 px-3 font-medium text-[#0f2544]">{item.domain}</td>
                        <td className="py-2 px-3 font-mono text-slate-700">{item.model}</td>
                        <td className="py-2 px-3">
                          <StatusBadge
                            tone={
                              item.status === 'ready'
                                ? 'success'
                                : item.status === 'sparse'
                                  ? 'warning'
                                  : item.status === 'restricted' || item.status === 'missing-model'
                                    ? 'danger'
                                    : 'neutral'
                            }
                          >
                            {item.status}
                          </StatusBadge>
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-700">{item.recordCount}</td>
                        <td className="py-2 px-3 text-slate-600">{item.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <IntegrationStatusCard
              title="AMU Authentication (Firebase Demo)"
              status={authContext.emailVerified ? 'Verified AMU session' : 'Identity not verified'}
              tone={authContext.emailVerified ? 'success' : 'warning'}
              detail={`Signed in as ${authContext.email}${authContext.groupNames?.length ? ` · Groups: ${authContext.groupNames.join(', ')}` : ` · Role: ${authContext.role}`}.`}
            />
            <IntegrationStatusCard
              title="Auth & Persistence Backend (/api/health)"
              status={
                serverHealth?.authBackend
                  ? `${serverHealth.authBackend} · ${serverHealth.authDurable ? 'Durable' : 'Non-durable'}`
                  : 'Checking…'
              }
              tone={
                serverHealth?.authReadinessError
                  ? 'danger'
                  : serverHealth?.authDurable
                    ? 'success'
                    : serverHealth
                      ? 'warning'
                      : 'neutral'
              }
              detail={
                serverHealth
                  ? `Data mode: ${serverHealth.dataSourceMode ?? 'unknown'} · Environment: ${serverHealth.nodeEnv ?? 'unknown'}${serverHealth.authReadinessError ? ` · Error: ${serverHealth.authReadinessError}` : ''}.`
                  : `Click ${ACTIONS.testConnections} to retrieve live system status values.`
              }
            />
            <IntegrationStatusCard
              title="Gemini AI (/api/health)"
              status={
                serverHealth
                  ? serverHealth.aiConfigured
                    ? `Configured (${serverHealth.aiModel ?? 'default'})`
                    : 'Not configured · deterministic mode'
                  : 'Checking…'
              }
              tone={
                serverHealth?.aiConfigured
                  ? 'success'
                  : serverHealth
                    ? 'warning'
                    : 'neutral'
              }
              detail={
                serverHealth
                  ? serverHealth.aiConfigured
                    ? `Server reports GEMINI_API_KEY configured with model ${serverHealth.aiModel ?? 'default'}.`
                    : 'GEMINI_API_KEY is not set on the server. AI Unavailable – Basic Analysis Active (responses use verified rules and records without fabricating AI text).'
                  : `Click ${ACTIONS.testConnections} to inspect AI provider configuration.`
              }
            />
            <IntegrationStatusCard
              title={TERMS.referenceDocumentSearch}
              status={`${data.knowledgeDocs.length} authorized document records`}
              tone={data.knowledgeDocs.length > 0 ? 'info' : 'neutral'}
              detail="Count reflects authorized documents returned to your selected branch. Use Products & References to test document search or update the search index (admins only)."
            />
          </div>
        </div>
      )}
    </div>
  );
};
