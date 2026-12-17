import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Download, Info, Lock, RefreshCw, Shield } from 'lucide-react';
import { computeEnterpriseMetricsSummary } from '../engines/businessMetrics.ts';
import type { InstalledBaseIntelligence } from '../engines/pricingAndAssets.ts';
import { apiRequestJson } from '../lib/firebase.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import {
  ALL_ROLES,
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type IntegrationDiagnosticsResponse,
  type RolePermissions,
} from '../types/enterprise.ts';
import { exportRowsToCsv, exportRowsToExcel, exportTableToPdf } from '../utils/exportReports.ts';

interface Props {
  mode: 'reports' | 'integrations' | 'admin';
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions?: RolePermissions;
  branchFilter?: string;
  onRefreshData: () => Promise<void>;
}

const REPORT_CATALOG = [
  { id: 'exec', title: 'Executive Business Performance Report', desc: 'Cross-module revenue, inventory health, retention, and asset summary.' },
  { id: 'sales', title: 'Sales Performance Report', desc: 'Historical sales orders by customer, branch, SKU, and revenue.' },
  { id: 'forecast', title: 'Product Demand Forecast Report', desc: 'Server-computed 30-day SKU outlooks, observed trend, reliability, and backtest error.' },
  { id: 'inv_opt', title: 'Inventory Position Report', desc: 'Branch stock positions, recorded policy thresholds, and supported days of cover.' },
  { id: 'reorder', title: 'Stock Review Report', desc: 'Items with observed stock risks against recorded inventory policies.' },
  { id: 'slow', title: 'Slow-Moving & High-Cover Report', desc: 'Inventory positions flagged by observed 90-day sales history or supported high-stock-cover signals.' },
  { id: 'cust_hist', title: 'Customer Purchase History Report', desc: 'Customer lifetime value, average order value, and cadence.' },
  { id: 'cust_replenish', title: 'Customer Replenishment Report', desc: 'Predicted toner/ink reorder dates, confidence, and outreach status.' },
  { id: 'cust_retention', title: 'Customer Retention Report', desc: 'Retention tier segmentation highlighting At-Risk & Inactive accounts.' },
  { id: 'quote_perf', title: 'Quotation Performance Report', desc: 'Quotation pipeline, discounts, totals, and approval statuses.' },
  { id: 'asset_reg', title: 'Installed-Base Register', desc: 'Authorized asset details, provenance, and missing-data indicators.' },
  { id: 'warranty', title: 'Warranty Status Report', desc: 'Recorded warranty status, verified expiry dates, and unknown or invalid fields.' },
  { id: 'service', title: 'Service History Report', desc: 'Chronological service tickets, technicians, parts, and repair costs.' },
  { id: 'refresh', title: 'Installed-Base Follow-Up Report', desc: 'Evidence-backed warranty, lifecycle, and repeat-service follow-ups; no estimated deal values.' },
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
  permissions,
  branchFilter = '',
}) => {
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [diagnostics, setDiagnostics] = useState<IntegrationDiagnosticsResponse | null>(null);
  const [loadingDiag, setLoadingDiag] = useState(false);
  const [diagError, setDiagError] = useState('');
  const [exportingReport, setExportingReport] = useState('');
  const perms = permissions ?? ROLE_PERMISSIONS[role];

  const loadDiagnostics = useCallback(
    async (probe = false) => {
      if (!perms.manageUsersAndIntegrations) return;
      setLoadingDiag(true);
      setDiagError('');
      try {
        const res = await apiRequestJson<IntegrationDiagnosticsResponse>(
          `/api/integrations/health${probe ? '?probe=true' : ''}`,
        );
        setDiagnostics(res);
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
        const installedBase = await loadInstalledBaseReportData();
        const summary =
          data.metricsSummary ??
          computeEnterpriseMetricsSummary(
            {
              provenance: data.provenance,
              products: data.products,
              inventory: data.inventory,
              customers: data.customers,
              quotations: data.quotations,
              salesOrders: data.salesOrders,
              assets: data.assets,
              serviceRecords: data.serviceRecords,
            },
            perms,
          );
        return [
          {
            Domain: 'Sales',
            Metric: 'Realized Revenue',
            Value: `$${summary.sales.revenue.toLocaleString()}`,
            Detail: `${summary.sales.orderCount} orders · AOV ${summary.sales.averageOrderValue !== null ? `$${summary.sales.averageOrderValue.toLocaleString()}` : 'N/A'}`,
          },
          {
            Domain: 'Sales',
            Metric: 'Open Quotations',
            Value: `$${summary.sales.openQuotationsValue.toLocaleString()}`,
            Detail: `${summary.sales.openQuotationsCount} open quotes · Conversion ${summary.sales.quotationConversionPct ?? 0}%`,
          },
          {
            Domain: 'Customers',
            Metric: 'Customer Activity',
            Value: `${summary.customers.activeCustomers} active / ${summary.customers.totalCustomers} total`,
            Detail: `${summary.customers.repeatCustomers} repeat · ${summary.customers.newCustomers} new · ${summary.customers.decliningCustomers} declining`,
          },
          {
            Domain: 'Inventory',
            Metric: 'Stock Health',
            Value: `${summary.inventory.totalNetAvailable} net avail (${summary.inventory.totalStockOnHand} on-hand)`,
            Detail: `${summary.inventory.potentialStockoutCount} stockout risk · ${summary.inventory.reorderRiskCount} recorded reorder alerts · ${summary.inventory.insufficientDataCount} positions with insufficient demand/policy data · Valuation ${summary.inventory.stockValuation !== null ? `$${summary.inventory.stockValuation.toLocaleString()}` : 'Restricted'}`,
          },
          {
            Domain: 'Products',
            Metric: 'Catalog & Best Seller',
            Value: `${summary.products.activeCatalogProducts} active SKUs`,
            Detail: summary.products.bestSellingProducts[0]
              ? `Top SKU: ${summary.products.bestSellingProducts[0].sku} ($${summary.products.bestSellingProducts[0].revenue.toLocaleString()})`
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
        return data.salesOrders.map((o) => ({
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
        return data.customers.map((c) => ({
          Customer: c.name,
          Segment: c.segment,
          City: c.city,
          RetentionTier: c.retentionTier,
          LifetimeValue: c.lifetimeValue,
          FrequencyDays: c.purchaseFrequencyDays,
          LastPurchase: c.lastPurchaseDate || 'N/A',
        }));
      case 'cust_replenish':
        return data.replenishmentOpportunities.map((opportunity) => ({
          Customer: opportunity.customerName,
          ConsumableSKU: opportunity.consumableSku,
          Basis: opportunity.predictionBasis,
          ExpectedDate: opportunity.expectedDate,
          RecommendedQty: opportunity.recommendedQty,
          ConfidencePct: opportunity.confidencePct,
          Status: opportunity.status,
        }));
      case 'quote_perf':
        return data.quotations.map((q) => ({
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
        return data.serviceRecords.map((s) => ({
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
      const branchLabel = branchFilter || 'All Authorized Branches';
      const subtitle = `${data.provenance?.isSynthetic ? 'Synthetic Demo Data · ' : ''}Scope: ${branchLabel} · Exported by ${role}`;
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
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          {mode === 'reports'
            ? 'Enterprise Reports & Analytics'
            : mode === 'integrations'
              ? 'Integration Governance Center (Read-Only)'
              : 'Users, Permissions & Audit Governance'}
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          {mode === 'reports'
            ? 'Download permission-filtered analytical reports in CSV, Excel (.xlsx), or PDF formats.'
            : mode === 'integrations'
              ? 'Read-only status of Odoo 18, Messaging, and telemetry connector definitions.'
              : 'Server-enforced 12-role RBAC permission matrix, read-only user directory, and app activity logs.'}
        </p>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-800">
          {feedback}
        </div>
      )}

      {mode === 'reports' && (
        <div className="space-y-4">
          {!perms.exportReports && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900 flex items-center gap-2">
              <Lock className="w-4 h-4 shrink-0" />
              <span>Report exports are restricted for role {role}.</span>
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {REPORT_CATALOG.map((rep) => (
              <div
                key={rep.id}
                className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">{rep.title}</h3>
                  <p className="text-xs text-slate-500 mt-1">{rep.desc}</p>
                </div>
                <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={!perms.exportReports || exportingReport === rep.id}
                    onClick={() => void handleExport(rep.id, rep.title, 'pdf')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50"
                  >
                    <Download className="w-3 h-3" />
                    {exportingReport === rep.id ? 'Building…' : 'PDF'}
                  </button>
                  <button
                    type="button"
                    disabled={!perms.exportReports || exportingReport === rep.id}
                    onClick={() => void handleExport(rep.id, rep.title, 'xlsx')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md disabled:opacity-50"
                  >
                    <Download className="w-3 h-3" />
                    {exportingReport === rep.id ? 'Building…' : 'Excel (.xlsx)'}
                  </button>
                  <button
                    type="button"
                    disabled={!perms.exportReports || exportingReport === rep.id}
                    onClick={() => void handleExport(rep.id, rep.title, 'csv')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md disabled:opacity-50"
                  >
                    <Download className="w-3 h-3" />
                    {exportingReport === rep.id ? 'Building…' : 'CSV'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {mode === 'integrations' && (
        <div className="space-y-6">
          <div className="px-4 py-2.5 bg-slate-100 border border-slate-200 rounded-md text-xs text-slate-700 flex items-center gap-2">
            <Info className="w-4 h-4 text-slate-500 shrink-0" />
            <span>
              <strong>Read-Only Connector View:</strong> Integration configuration and live Odoo 18 / messaging sync triggers require server-side connectors and cannot be modified or triggered from the browser.
            </span>
          </div>

          {/* Permission-Gated Odoo 18 Integration Diagnostics */}
          {!perms.manageUsersAndIntegrations ? (
            <div className="p-4 bg-white border border-slate-200 rounded-lg text-xs text-slate-600 flex items-center gap-2">
              <Lock className="w-4 h-4 text-slate-400 shrink-0" />
              <span>
                Integration health &amp; Odoo 18 model-mapping diagnostics are restricted to System Administrator and Executive Management roles.
              </span>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <Activity className="w-4 h-4 text-blue-700" />
                    Odoo 18 Integration Health &amp; Mapping Diagnostics
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Server-evaluated readiness, authentication state, and AMU custom model/field contract checks. Credentials and private URLs are never exposed.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={loadingDiag}
                  onClick={() => void loadDiagnostics(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-50 self-start"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingDiag ? 'animate-spin' : ''}`} />
                  Run Connection Check
                </button>
              </div>

              {diagError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                  {diagError}
                </div>
              )}

              {diagnostics && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                      <div className="text-slate-500">Data Source Mode</div>
                      <div className="font-mono font-semibold text-slate-900 mt-1">
                        {diagnostics.mode}
                      </div>
                    </div>
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                      <div className="text-slate-500">Odoo Config Present</div>
                      <div className="font-semibold text-slate-900 mt-1">
                        {diagnostics.configPresent ? 'Configured' : 'Not Configured'}
                      </div>
                    </div>
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                      <div className="text-slate-500">Connection Status</div>
                      <div
                        className={`font-semibold mt-1 ${
                          diagnostics.connectionStatus === 'connected'
                            ? 'text-emerald-700'
                            : diagnostics.connectionStatus === 'standby-synthetic' ||
                                diagnostics.connectionStatus === 'configured-unprobed'
                              ? 'text-amber-700'
                              : 'text-red-700'
                        }`}
                      >
                        {diagnostics.connectionStatus}
                      </div>
                    </div>
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                      <div className="text-slate-500">Authentication Status</div>
                      <div className="font-semibold text-slate-900 mt-1">
                        {diagnostics.authenticationStatus} ({diagnostics.authMethod})
                      </div>
                    </div>
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                      <div className="text-slate-500">API Latency</div>
                      <div className="font-mono text-slate-900 mt-1">
                        {diagnostics.latencyMs !== null ? `${diagnostics.latencyMs} ms` : 'N/A'}
                      </div>
                    </div>
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                      <div className="text-slate-500">Last Health Check</div>
                      <div className="font-mono text-[11px] text-slate-900 mt-1 truncate">
                        {diagnostics.lastSuccessfulHealthCheckAt || 'None yet'}
                      </div>
                    </div>
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                      <div className="text-slate-500">Last Odoo Retrieval</div>
                      <div className="font-mono text-[11px] text-slate-900 mt-1 truncate">
                        {diagnostics.lastRetrievalAt || 'None yet'}
                      </div>
                    </div>
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                      <div className="text-slate-500">Write-Back Mode</div>
                      <div className="font-semibold text-slate-900 mt-1">
                        Read-Only Enforced
                      </div>
                    </div>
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

                  <div className="overflow-x-auto border border-slate-200 rounded-md">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                          <th className="py-2.5 px-3 font-medium">Domain</th>
                          <th className="py-2.5 px-3 font-medium">Odoo Model</th>
                          <th className="py-2.5 px-3 font-medium">Mapping Status</th>
                          <th className="py-2.5 px-3 font-medium">Missing / Unconfirmed Fields</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {diagnostics.mappingStatus.map((m) => (
                          <tr key={m.domain}>
                            <td className="py-2.5 px-3 font-medium text-slate-900">{m.domain}</td>
                            <td className="py-2.5 px-3 font-mono text-slate-700">{m.odooModel}</td>
                            <td className="py-2.5 px-3">
                              <span
                                className={`font-medium ${
                                  m.status === 'mapped-standard'
                                    ? 'text-emerald-700'
                                    : m.status === 'missing-in-odoo'
                                      ? 'text-red-700'
                                      : 'text-amber-700'
                                }`}
                              >
                                {m.status}
                              </span>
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

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="py-3 px-4 font-medium">Connector</th>
                    <th className="py-3 px-3 font-medium">Category</th>
                    <th className="py-3 px-3 font-medium">Schedule</th>
                    <th className="py-3 px-3 font-medium">Last Sync</th>
                    <th className="py-3 px-3 font-medium text-right">Records</th>
                    <th className="py-3 px-3 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium text-right">Execution Mode</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.integrations.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 px-4 text-center text-slate-500">
                        No connector definitions available.
                      </td>
                    </tr>
                  ) : (
                    data.integrations.map((intg) => (
                      <tr key={intg.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{intg.name}</div>
                          <div className="font-mono text-[11px] text-slate-400">
                            {intg.endpointUrl ? 'Configured (hidden from UI)' : 'Endpoint restricted (Admin server-only)'}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-slate-600">{intg.category}</td>
                        <td className="py-3 px-3 text-slate-600">{intg.syncSchedule}</td>
                        <td className="py-3 px-3 font-mono text-slate-500">{intg.lastSyncAt || 'Pending'}</td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">{intg.recordsSynced}</td>
                        <td className="py-3 px-3">
                          <span
                            className={`font-medium ${
                              intg.status === 'Connected'
                                ? 'text-emerald-700'
                                : intg.status === 'Error'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                            }`}
                          >
                            {intg.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right text-slate-500">
                          Read-only (Sync disabled)
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {mode === 'admin' && (
        <div className="space-y-6">
          {/* 12-Role RBAC Matrix */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Shield className="w-4 h-4 text-blue-700" />
              Enterprise 12-Role RBAC Matrix (Server-Enforced)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-4 font-medium">Role</th>
                    <th className="py-2 px-2 font-medium text-center">Costs/Margins</th>
                    <th className="py-2 px-2 font-medium text-center">Customer PII</th>
                    <th className="py-2 px-2 font-medium text-center">Approve Quotes</th>
                    <th className="py-2 px-2 font-medium text-center">Approve POs</th>
                    <th className="py-2 px-2 font-medium text-center">Outreach</th>
                    <th className="py-2 px-2 font-medium text-center">Assets/Service</th>
                    <th className="py-2 pl-2 font-medium text-center">Audit Logs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ALL_ROLES.map((r) => {
                    const p = ROLE_PERMISSIONS[r];
                    return (
                      <tr key={r} className={r === role ? 'bg-blue-50/50' : ''}>
                        <td className="py-2 pr-4 font-medium text-slate-900 whitespace-nowrap">
                          {r} {r === role && <span className="text-blue-700 text-[11px]">· Active</span>}
                        </td>
                        <td className="py-2 px-2 text-center font-mono">{p.viewCostsAndMargins ? 'Allow' : '—'}</td>
                        <td className="py-2 px-2 text-center font-mono">{p.viewCustomerPii ? 'Allow' : '—'}</td>
                        <td className="py-2 px-2 text-center font-mono">{p.approveQuotations ? 'Allow' : '—'}</td>
                        <td className="py-2 px-2 text-center font-mono">{p.approvePurchaseOrders ? 'Allow' : '—'}</td>
                        <td className="py-2 px-2 text-center font-mono">{p.approveOutreach ? 'Allow' : '—'}</td>
                        <td className="py-2 px-2 text-center font-mono">{p.manageAssetsAndService ? 'Allow' : '—'}</td>
                        <td className="py-2 pl-2 text-center font-mono">{p.viewAuditLogs ? 'Allow' : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Read-Only User Directory (System Administrator) */}
          {role === EnterpriseRole.SYSTEM_ADMIN && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900">
                  Server User Directory (Read-Only Governance View)
                </h2>
                <span className="text-xs text-slate-500">
                  Interactive UI role editing unavailable · Browser Firestore mutations disabled
                </span>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700">
                Authoritative roles, branch scopes, and account activation are enforced server-side via <code className="font-mono">/api/auth/me</code> and <code className="font-mono">GET /api/admin/users</code>. Self-promotion is blocked, and role administration UI controls are intentionally unavailable from the browser.
              </div>
              {data.users.length === 0 ? (
                <p className="text-xs text-slate-500">No server user assignments found.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 pr-4 font-medium">User</th>
                        <th className="py-2 px-3 font-medium">Email</th>
                        <th className="py-2 px-3 font-medium">Server Role</th>
                        <th className="py-2 px-3 font-medium">Branch</th>
                        <th className="py-2 px-3 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.users.map((u) => (
                        <tr key={u.uid}>
                          <td className="py-2.5 pr-4 font-medium text-slate-900">{u.displayName}</td>
                          <td className="py-2.5 px-3 font-mono text-slate-600">{u.email}</td>
                          <td className="py-2.5 px-3 text-slate-700">{u.role}</td>
                          <td className="py-2.5 px-3 font-mono text-slate-600">{u.branchId}</td>
                          <td className="py-2.5 px-3 text-slate-600">
                            {u.active ? 'Active' : 'Deactivated'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Server-Authorized Security Audit Trail */}
          {perms.viewAuditLogs ? (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                <h2 className="text-sm font-semibold text-slate-900">
                  Server-Authorized Security Audit Trail (Read-Only)
                </h2>
                <span className="text-xs text-slate-500">
                  Served from persistent server audit store via GET /api/audit-logs · Role &amp; branch scoped
                </span>
              </div>
              {data.auditLogs.length === 0 ? (
                <p className="text-xs text-slate-500">No audit entries recorded yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 pr-4 font-medium">Actor</th>
                        <th className="py-2 px-3 font-medium">Role</th>
                        <th className="py-2 px-3 font-medium">Action</th>
                        <th className="py-2 px-3 font-medium">Entity</th>
                        <th className="py-2 pl-3 font-medium">Summary</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.auditLogs.slice(0, 30).map((log) => (
                        <tr key={log.id}>
                          <td className="py-2 pr-4 font-mono text-slate-600">{log.actorEmail}</td>
                          <td className="py-2 px-3 text-slate-600">{log.actorRole}</td>
                          <td className="py-2 px-3 font-mono text-slate-900">{log.action}</td>
                          <td className="py-2 px-3 text-slate-500">{log.entityType}</td>
                          <td className="py-2 pl-3 text-slate-700">{log.summary}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg p-5 text-xs text-slate-600 flex items-center gap-2">
              <Lock className="w-4 h-4 text-slate-400 shrink-0" />
              <span>
                Audit log visibility is restricted for role {role}. Access requires <code className="font-mono">viewAuditLogs</code> permission.
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
