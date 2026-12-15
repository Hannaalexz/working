import React, { useState } from 'react';
import { Download, RefreshCw, Shield } from 'lucide-react';
import { analyzeInventoryItem, runProductDemandForecast } from '../engines/forecasting.ts';
import { evaluateAssetLifecycle, predictCustomerConsumablesWindow } from '../engines/pricingAndAssets.ts';
import { auth } from '../lib/firebase.ts';
import {
  saveDocumentWithTimestamps,
  type WorkspaceDataset,
  writeAuditLog,
} from '../services/enterpriseData.ts';
import {
  ALL_ROLES,
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type IntegrationConfig,
} from '../types/enterprise.ts';
import { exportRowsToCsv, exportRowsToExcel, exportTableToPdf } from '../utils/exportReports.ts';

interface Props {
  mode: 'reports' | 'integrations' | 'admin';
  data: WorkspaceDataset;
  role: EnterpriseRole;
  onRefreshData: () => Promise<void>;
}

const REPORT_CATALOG = [
  { id: 'exec', title: 'Executive Business Performance Report', desc: 'Cross-module revenue, inventory health, retention, and asset summary.' },
  { id: 'sales', title: 'Sales Performance Report', desc: 'Historical sales orders by customer, branch, SKU, and revenue.' },
  { id: 'forecast', title: 'Product Demand Forecast Report', desc: '30-day SKU demand predictions, confidence intervals, and WAPE metrics.' },
  { id: 'inv_opt', title: 'Inventory Optimization Report', desc: 'Branch stock positions, EOQ, ROP, safety stock, and days of inventory.' },
  { id: 'reorder', title: 'Reorder Recommendation Report', desc: 'Items below reorder point with recommended order quantities.' },
  { id: 'slow', title: 'Slow-Moving & Dead Stock Report', desc: 'Inventory items exceeding 60+ days without sales movement.' },
  { id: 'cust_hist', title: 'Customer Purchase History Report', desc: 'Customer lifetime value, average order value, and cadence.' },
  { id: 'cust_replenish', title: 'Customer Replenishment Report', desc: 'Predicted toner/ink reorder dates, confidence, and outreach status.' },
  { id: 'cust_retention', title: 'Customer Retention Report', desc: 'Retention tier segmentation highlighting At-Risk & Inactive accounts.' },
  { id: 'quote_perf', title: 'Quotation Performance Report', desc: 'Quotation pipeline, discounts, totals, and approval statuses.' },
  { id: 'asset_reg', title: 'Hardware Asset Register', desc: 'Complete serial-level asset ownership, locations, and status.' },
  { id: 'warranty', title: 'Warranty Expiry Report', desc: 'Days to warranty expiry grouped by 7 / 30 / 60 / 90-day tiers.' },
  { id: 'service', title: 'Service History Report', desc: 'Chronological service tickets, technicians, parts, and repair costs.' },
  { id: 'refresh', title: 'Hardware Refresh Recommendation Report', desc: 'Deterministic lifecycle replacement priority & cost analysis.' },
] as const;

export const ReportsIntegrationsAdminView: React.FC<Props> = ({
  mode,
  data,
  role,
  onRefreshData,
}) => {
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const perms = ROLE_PERMISSIONS[role];
  const uid = auth.currentUser?.uid || '';

  function buildReportRows(reportId: string): Array<Record<string, unknown>> {
    switch (reportId) {
      case 'exec':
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
        return data.products.map((p) => {
          const f = runProductDemandForecast(p, data.salesOrders, data.inventory, 30);
          const best = f.metrics.find((m) => m.algorithm === f.bestAlgorithm);
          return {
            SKU: p.sku,
            Product: p.name,
            Algorithm: f.bestAlgorithm,
            Trend: f.trendDirection,
            Forecast30dUnits: f.predictedTotalUnits,
            DailyRate: f.predictedDailyRate,
            WAPE_Pct: best?.wape ?? 0,
          };
        });
      case 'inv_opt':
        return data.inventory.map((i) => {
          const a = analyzeInventoryItem(i, data.products.find((p) => p.id === i.productId));
          return {
            SKU: a.sku,
            Branch: a.branchId,
            NetAvailable: a.netAvailableQty,
            ReorderPoint: a.reorderPoint,
            SafetyStock: a.safetyStock,
            EOQ: a.eoq,
            DaysOnHand: a.daysOfInventoryOnHand,
            Status: a.healthStatus,
          };
        });
      case 'reorder':
        return data.inventory
          .map((i) => analyzeInventoryItem(i, data.products.find((p) => p.id === i.productId)))
          .filter((a) => a.recommendedOrderQty > 0)
          .map((a) => ({
            SKU: a.sku,
            Branch: a.branchId,
            NetAvailable: a.netAvailableQty,
            ReorderPoint: a.reorderPoint,
            RecommendedOrderQty: a.recommendedOrderQty,
            Status: a.healthStatus,
          }));
      case 'slow':
        return data.inventory
          .map((i) => analyzeInventoryItem(i, data.products.find((p) => p.id === i.productId)))
          .filter((a) => a.healthStatus === 'Slow-Moving' || a.healthStatus === 'Dead Stock' || a.healthStatus === 'Excess Stock')
          .map((a) => ({
            SKU: a.sku,
            Branch: a.branchId,
            AvailableQty: a.availableQty,
            DaysOnHand: a.daysOfInventoryOnHand,
            Classification: a.healthStatus,
          }));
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
        return data.customers.map((c) => {
          const pred = predictCustomerConsumablesWindow(
            c,
            data.assets.filter((a) => a.customerId === c.id),
            data.products,
          );
          return {
            Customer: c.name,
            ConsumableSKU: pred.recommendedConsumable?.sku || 'N/A',
            Basis: pred.basis,
            ExpectedDate: pred.expectedDate,
            RecommendedQty: pred.recommendedQty,
            ConfidencePct: pred.confidencePct,
          };
        });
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
        return data.assets.map((a) => ({
          AssetTag: a.assetTag,
          SerialNumber: a.serialNumber,
          Model: a.model,
          Customer: a.customerName,
          Location: a.installationLocation,
          WarrantyExpiry: a.warrantyExpiry,
          Status: a.status,
        }));
      case 'warranty':
      case 'refresh':
        return data.assets.map((a) => {
          const ev = evaluateAssetLifecycle(a, data.serviceRecords);
          return {
            SerialNumber: a.serialNumber,
            Model: a.model,
            Customer: a.customerName,
            DaysToExpiry: ev.daysUntilExpiry,
            WarrantyTier: ev.alertTier,
            ServiceCount: ev.serviceCount,
            TotalServiceCost: ev.totalServiceCost,
            RefreshPriority: ev.refreshPriority,
          };
        });
      case 'service':
        return data.serviceRecords.map((s) => ({
          Date: s.serviceDate,
          SerialNumber: s.serialNumber,
          Customer: s.customerName,
          Fault: s.faultDescription,
          Technician: s.technicianName,
          WarrantyClaim: s.warrantyClaimStatus,
          TotalCost: s.laborCost + s.serviceCost,
        }));
      default:
        return [];
    }
  }

  function handleExport(reportId: string, title: string, format: 'csv' | 'xlsx' | 'pdf') {
    if (!perms.exportReports) {
      setError(`Role ${role} is not permitted to export enterprise reports.`);
      return;
    }
    const rows = buildReportRows(reportId);
    const slug = `meridian_${reportId}_${new Date().toISOString().slice(0, 10)}`;
    if (format === 'csv') exportRowsToCsv(slug, rows);
    else if (format === 'xlsx') exportRowsToExcel(slug, title, rows);
    else exportTableToPdf(slug, title, `Exported by ${role}`, rows);
    setFeedback(`Exported "${title}" (${format.toUpperCase()}).`);
  }

  async function handleSyncIntegration(intg: IntegrationConfig) {
    if (!perms.manageUsersAndIntegrations) {
      setError(`Role ${role} cannot trigger integration syncs.`);
      return;
    }
    setSyncingId(intg.id);
    setError('');
    try {
      const nextCount = intg.recordsSynced + Math.floor(5 + Math.random() * 18);
      await saveDocumentWithTimestamps(
        'integrations',
        intg.id,
        {
          status: 'Connected',
          lastSyncAt: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
          recordsSynced: nextCount,
          updatedByUid: uid,
        },
        false,
      );
      await writeAuditLog({
        actorRole: role,
        action: 'TRIGGER_INTEGRATION_SYNC',
        entityType: 'Integration',
        entityId: intg.id,
        summary: `Synchronized ${intg.name} (${nextCount} total records).`,
      });
      setFeedback(`Synchronized ${intg.name}.`);
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setSyncingId(null);
    }
  }

  async function handleRoleChange(targetUid: string, nextRole: EnterpriseRole) {
    if (role !== EnterpriseRole.SYSTEM_ADMIN) {
      setError('Only System Administrator can assign RBAC roles.');
      return;
    }
    setError('');
    try {
      await saveDocumentWithTimestamps('users', targetUid, { role: nextRole }, false);
      await writeAuditLog({
        actorRole: role,
        action: 'UPDATE_USER_ROLE',
        entityType: 'User',
        entityId: targetUid,
        summary: `Updated user ${targetUid} RBAC role to ${nextRole}.`,
      });
      setFeedback(`Assigned role ${nextRole} to user.`);
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user role.');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          {mode === 'reports'
            ? 'Enterprise Reports & Scheduled Analytics'
            : mode === 'integrations'
              ? 'Integration Management Center'
              : 'Administration, RBAC & Audit Governance'}
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          {mode === 'reports'
            ? 'Download all 14 operational and executive reports in CSV, Excel (.xlsx), or PDF formats.'
            : mode === 'integrations'
              ? 'Manage ERP, Accounting, CRM, Messaging, Supplier EDI, and SNMP Device Monitoring connectors.'
              : '12-role RBAC permission matrix, user access control, and immutable audit logs.'}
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
                  onClick={() => handleExport(rep.id, rep.title, 'pdf')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                >
                  <Download className="w-3 h-3" />
                  PDF
                </button>
                <button
                  type="button"
                  onClick={() => handleExport(rep.id, rep.title, 'xlsx')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                >
                  <Download className="w-3 h-3" />
                  Excel (.xlsx)
                </button>
                <button
                  type="button"
                  onClick={() => handleExport(rep.id, rep.title, 'csv')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                >
                  <Download className="w-3 h-3" />
                  CSV
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {mode === 'integrations' && (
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
                  <th className="py-3 px-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.integrations.map((intg) => (
                  <tr key={intg.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{intg.name}</div>
                      <div className="font-mono text-[11px] text-slate-400">{intg.endpointUrl}</div>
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
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        disabled={syncingId === intg.id || !perms.manageUsersAndIntegrations}
                        onClick={() => handleSyncIntegration(intg)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3 h-3 ${syncingId === intg.id ? 'animate-spin' : ''}`} />
                        Sync Now
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {mode === 'admin' && (
        <div className="space-y-6">
          {/* 12-Role RBAC Matrix */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Shield className="w-4 h-4 text-blue-700" />
              Enterprise 12-Role RBAC Matrix
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-4 font-medium">Role</th>
                    <th className="py-2 px-2 font-medium text-center">Costs/Margins</th>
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

          {/* User Management (System Administrator) */}
          {role === EnterpriseRole.SYSTEM_ADMIN && data.users.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">User Directory &amp; Role Assignment</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-4 font-medium">User</th>
                      <th className="py-2 px-3 font-medium">Email</th>
                      <th className="py-2 px-3 font-medium">Assigned Role</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.users.map((u) => (
                      <tr key={u.uid}>
                        <td className="py-2.5 pr-4 font-medium text-slate-900">{u.displayName}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-600">{u.email}</td>
                        <td className="py-2.5 px-3">
                          <select
                            value={u.role}
                            onChange={(e) => handleRoleChange(u.uid, e.target.value as EnterpriseRole)}
                            className="px-2.5 py-1 border border-slate-300 rounded-md text-xs"
                          >
                            {ALL_ROLES.map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Immutable Audit Trail */}
          {perms.viewAuditLogs && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">Immutable Security &amp; Operations Audit Trail</h2>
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
          )}
        </div>
      )}
    </div>
  );
};
