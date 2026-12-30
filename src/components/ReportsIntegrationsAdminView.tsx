import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import { PaginationControls } from './ui/WorkspacePrimitives.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        <StatusBadge tone={tone}>{status}</StatusBadge>
      </div>
      <p className="text-xs leading-relaxed text-slate-600">{detail}</p>
    </section>
  );
}

const REPORT_CATALOG = [
  { id: 'exec', category: 'Executive', title: 'Business overview', desc: 'Sales, stock, customers and equipment.' },
  { id: 'sales', category: 'Sales', title: 'Sales Performance Report', desc: 'Orders and revenue by customer, branch and product.' },
  { id: 'quote_perf', category: 'Sales', title: 'Quotation Performance Report', desc: 'Open quotes, discounts and approvals.' },
  { id: 'forecast', category: 'Demand & inventory', title: 'Product Demand Forecast Report', desc: 'Expected demand over the next 30 days.' },
  { id: 'inv_opt', category: 'Demand & inventory', title: 'Stock by branch', desc: 'Stock levels and days of supply by branch.' },
  { id: 'reorder', category: 'Demand & inventory', title: 'Stock Review Report', desc: 'Products at risk of running out.' },
  { id: 'slow', category: 'Demand & inventory', title: 'Slow sales and excess stock', desc: 'Products selling slowly or with excess stock.' },
  { id: 'cust_hist', category: 'Customers', title: 'Customer Purchase History Report', desc: 'Order frequency and spending by customer.' },
  { id: 'cust_replenish', category: 'Customers', title: 'Customer Replenishment Report', desc: 'When customers may need more toner or ink.' },
  { id: 'cust_retention', category: 'Customers', title: 'Customer Retention Report', desc: 'Customers who may need a follow-up.' },
  { id: 'asset_reg', category: 'Equipment & service', title: 'Equipment register', desc: 'Equipment records and missing details.' },
  { id: 'warranty', category: 'Equipment & service', title: 'Warranty Status Report', desc: 'Warranty coverage and expiry dates.' },
  { id: 'service', category: 'Equipment & service', title: 'Service History Report', desc: 'Repairs, parts, technicians and costs.' },
  { id: 'refresh', category: 'Equipment & service', title: 'Equipment follow-up', desc: 'Equipment due for service or warranty follow-up.' },
] as const;
const REPORT_CATEGORIES = [
  'Executive',
  'Sales',
  'Demand & inventory',
  'Customers',
  'Equipment & service',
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
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [format, setFormat] = useState<'pdf' | 'xlsx' | 'csv'>('pdf');
  const matches = useMemo(() => {
    const query = search.trim().toLowerCase();
    return REPORT_CATALOG.filter(report =>
      (!category || report.category === category) &&
      [report.title, report.category, report.desc].join(' ').toLowerCase().includes(query)
    );
  }, [search, category]);
  const reportPage = usePaginatedItems(matches, 6);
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
          ManufacturerWarrantyExpiry: asset.manufacturerWarrantyExpiry ?? 'Unavailable',
          CompanyWarrantyStatus: asset.companyWarrantyStatus === 'none' ? 'Not included' : asset.companyWarrantyStatus,
          CompanyWarrantyExpiry: asset.companyWarrantyExpiry ?? 'Not included',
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
        setError(`No records found for "${title}".`);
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
    <div className={mode === 'integrations' ? 'amu-admin space-y-4' : 'space-y-6'}>
      {mode === 'integrations' && (
        <PageHeader icon={<Activity />} title="Integrations"
          subtitle="Check connection health, model mappings and data availability."
          badge={<StatusBadge tone="neutral">Read-only</StatusBadge>}
        />
      )}
      {error && <SystemNotice tone="error" title="Unable to prepare report">{error}</SystemNotice>}

      {mode === 'reports' && (
        <div className="space-y-4">
          {!perms.exportReports && (
            <div className="p-3 bg-warning-soft border border-warning/25 rounded-md text-xs text-warning flex items-center gap-2">
              <Lock className="w-4 h-4 shrink-0" />
              <span>Report exports are restricted for role {role}.</span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <input type="search" aria-label="Search reports" placeholder="Search reports" value={search}
              onChange={e => setSearch(e.target.value)}
              className="min-w-40 flex-1 rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink" />
            <select aria-label="Report category" value={category} onChange={e => setCategory(e.target.value)}
              className="rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink">
              <option value="">All categories</option>
              {REPORT_CATEGORIES.map(name => <option key={name}>{name}</option>)}
            </select>
            <label className="flex items-center gap-2 text-xs text-copy">Format
              <select value={format} onChange={e => setFormat(e.target.value as typeof format)}
                className="rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink">
                <option value="pdf">PDF</option>
                <option value="xlsx">Excel</option>
                <option value="csv">CSV</option>
              </select>
            </label>
          </div>
          <section className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
            {reportPage.pageItems.map(rep => (
              <article key={rep.id} className="flex items-center justify-between gap-3 p-4">
                <div>
                  <h2 className="text-xs font-semibold text-ink">{rep.title}</h2>
                  <p className="mt-1 text-xs text-muted">{rep.desc}</p>
                </div>
                <button type="button" aria-label={'Download ' + rep.title + ' as ' + format}
                  disabled={!perms.exportReports || Boolean(exportingReport)}
                  onClick={() => void handleExport(rep.id, rep.title, format)}
                  className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-brand px-3 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50">
                  <Download className="h-4 w-4" />
                  {exportingReport === rep.id ? 'Preparing...' : format === 'xlsx' ? 'Excel' : format.toUpperCase()}
                </button>
              </article>
            ))}
            {!matches.length && <p className="p-6 text-center text-xs text-muted">No matching reports. Try a different search or category.</p>}
            {reportPage.pageCount > 1 && <PaginationControls {...reportPage} onPageChange={reportPage.setPage} label="reports" />}
          </section>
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
            <div className="rounded-xl border border-line bg-surface p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                    <Activity className="w-4 h-4 text-brand" />
                    Odoo 18 ERP · Read-Only
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Server-evaluated readiness, authentication state, and custom model/field contract checks. Credentials and private URLs are never exposed.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={loadingDiag}
                  onClick={() => void loadDiagnostics(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-brand hover:bg-brand-dark rounded-md disabled:opacity-50 self-start"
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
                <div className="p-3 bg-danger-soft border border-danger/25 rounded-md text-xs text-danger">
                  {diagError}
                </div>
              )}

              {diagnostics && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 xl:grid-cols-4">
                    <div className="p-3 bg-line border border-edge rounded-md">
                      <div className="text-slate-500">Data Source Mode</div>
                      <div className="font-mono font-semibold text-ink mt-1">
                        {diagnostics.mode}
                      </div>
                    </div>
                    <div className="p-3 bg-line border border-edge rounded-md">
                      <div className="text-slate-500">Odoo Config Present</div>
                      <div className="font-semibold text-ink mt-1">
                        {diagnostics.configPresent ? 'Configured' : 'Not Configured'}
                      </div>
                    </div>
                    <div className="p-3 bg-line border border-edge rounded-md">
                      <div className="text-slate-500">Connection Status</div>
                      <div className="font-semibold mt-1 text-ink">{diagnostics.connectionStatus}</div>
                    </div>
                    <div className="p-3 bg-line border border-edge rounded-md">
                      <div className="text-slate-500">Authentication Status</div>
                      <div className="font-semibold text-ink mt-1">
                        {diagnostics.authenticationStatus} ({diagnostics.authMethod})
                      </div>
                    </div>
                    <div className="p-3 bg-line border border-edge rounded-md">
                      <div className="text-slate-500">API Latency</div>
                      <div className="font-mono text-ink mt-1">
                        {diagnostics.latencyMs !== null ? `${diagnostics.latencyMs} ms` : 'N/A'}
                      </div>
                    </div>
                    <div className="p-3 bg-line border border-edge rounded-md">
                      <div className="text-slate-500">Last Health Check</div>
                      <div className="font-mono text-[11px] text-ink mt-1 truncate">
                        {diagnostics.lastSuccessfulHealthCheckAt || 'None yet'}
                      </div>
                    </div>
                    <div className="p-3 bg-line border border-edge rounded-md">
                      <div className="text-slate-500">Last Odoo Retrieval</div>
                      <div className="font-mono text-[11px] text-ink mt-1 truncate">
                        {diagnostics.lastRetrievalAt || 'None yet'}
                      </div>
                    </div>
                    <div className="p-3 bg-line border border-edge rounded-md">
                      <div className="text-slate-500">Write-Back Mode</div>
                      <div className="font-semibold text-ink mt-1">
                        Read-Only Enforced
                      </div>
                    </div>
                    {diagnostics.dataSourceLabel && (
                      <div className="p-3 bg-line border border-edge rounded-md sm:col-span-2">
                        <div className="text-slate-500">Source Provenance Label</div>
                        <div className="font-semibold text-ink mt-1">
                          {diagnostics.dataSourceLabel}
                        </div>
                      </div>
                    )}
                    {diagnostics.availableModels && diagnostics.availableModels.length > 0 && (
                      <div className="p-3 bg-line border border-edge rounded-md sm:col-span-2">
                        <div className="text-slate-500">Verified Accessible Models ({diagnostics.availableModels.length})</div>
                        <div className="font-mono text-[11px] text-ink mt-1">
                          {diagnostics.availableModels.join(', ')}
                        </div>
                      </div>
                    )}
                  </div>

                  {diagnostics.missingEnvVars.length > 0 && (
                    <div className="p-3 bg-warning-soft border border-warning/25 rounded-md text-xs text-warning">
                      Missing server environment variable(s):{' '}
                      <span className="font-mono">{diagnostics.missingEnvVars.join(', ')}</span>
                    </div>
                  )}

                  {diagnostics.errorSummary && (
                    <div className="p-3 bg-danger-soft border border-danger/25 rounded-md text-xs text-danger">
                      Diagnostic error{diagnostics.errorCode ? ` (${diagnostics.errorCode})` : ''}: {diagnostics.errorSummary}
                    </div>
                  )}

                  {diagnostics.partialDataset && diagnostics.truncatedDomains && diagnostics.truncatedDomains.length > 0 && (
                    <div className="p-3 bg-warning-soft border border-warning/25 rounded-md text-xs text-warning">
                      Partial dataset retrieved — pagination cap reached on:{' '}
                      <span className="font-mono">{diagnostics.truncatedDomains.join(', ')}</span>
                    </div>
                  )}

                  {diagnostics.warnings && diagnostics.warnings.length > 0 && (
                    <div className="p-3 bg-warning-soft border border-warning/25 rounded-md text-xs text-warning space-y-1">
                      {diagnostics.warnings.map((w, idx) => (
                        <div key={idx}>{w}</div>
                      ))}
                    </div>
                  )}

                  {diagnostics.missingRequiredModels.length > 0 && (
                    <div className="p-3 bg-warning-soft border border-warning/25 rounded-md text-xs text-warning">
                      Missing Odoo model(s):{' '}
                      <span className="font-mono">{diagnostics.missingRequiredModels.join(', ')}</span>
                    </div>
                  )}

                  <div className="overflow-x-auto border border-edge rounded-md">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-edge bg-line text-slate-500">
                          <th className="py-2.5 px-3 font-medium">Domain</th>
                          <th className="py-2.5 px-3 font-medium">Odoo Model</th>
                          <th className="py-2.5 px-3 font-medium">Mapping Status</th>
                          <th className="py-2.5 px-3 font-medium">Missing / Unconfirmed Fields</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {diagnostics.mappingStatus.map((m) => (
                          <tr key={m.domain}>
                            <td className="py-2.5 px-3 font-medium text-ink">{m.domain}</td>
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
            <section className="rounded-xl border border-line bg-surface p-4 sm:p-5 space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-ink">Workspace Domain Data Readiness</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {data.provenance?.isSynthetic === false
                    ? 'Actual availability retrieved from Odoo 18 via the dedicated read-only integration account. Missing or empty models stay empty without synthetic substitution.'
                    : 'Currently running in synthetic demonstration mode (not live Odoo 18). Domain rows show the demonstration dataset structure and will reflect live Odoo 18 availability once connected.'}
                </p>
              </div>
              <div className="overflow-x-auto border border-edge rounded-md">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-edge bg-line text-slate-500">
                      <th className="py-2 px-3 font-medium">Domain</th>
                      <th className="py-2 px-3 font-medium">Odoo Model</th>
                      <th className="py-2 px-3 font-medium">Readiness</th>
                      <th className="py-2 px-3 font-medium">Records</th>
                      <th className="py-2 px-3 font-medium">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.provenance.dataReadiness.map((item) => (
                      <tr key={item.domain}>
                        <td className="py-2 px-3 font-medium text-ink">{item.domain}</td>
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
              title="Workspace Authentication (Firebase Demo)"
              status={authContext.emailVerified ? 'Verified session' : 'Identity not verified'}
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
