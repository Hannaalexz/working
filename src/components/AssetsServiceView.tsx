import React, { useEffect, useMemo, useState } from 'react';
import { Info, QrCode, Search, Sparkles } from 'lucide-react';
import QRCode from 'qrcode';
import {
  type InstalledAssetIntelligence,
  type InstalledBaseIntelligence,
} from '../engines/pricingAndAssets.ts';
import { apiRequestJson } from '../lib/firebase.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type RolePermissions,
} from '../types/enterprise.ts';
import { KpiCard, StatusBadge } from './ui/WorkspacePrimitives.tsx';

interface Props {
  mode: 'assets' | 'warranty' | 'service';
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions?: RolePermissions;
  branchFilter: string;
  onRefreshData: () => Promise<void>;
  onOpenAiWithPrompt: (prompt: string) => void;
}

export const AssetsServiceView: React.FC<Props> = ({
  mode,
  data,
  role,
  permissions,
  branchFilter,
  onOpenAiWithPrompt,
}) => {
  const [search, setSearch] = useState('');
  const [warrantyTierFilter, setWarrantyTierFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [manufacturerFilter, setManufacturerFilter] = useState<string>('all');
  const [assetStatusFilter, setAssetStatusFilter] = useState<string>('all');
  const [serviceSearch, setServiceSearch] = useState('');
  const [serviceClaimFilter, setServiceClaimFilter] = useState<string>('all');
  const [qrAsset, setQrAsset] = useState<{ asset: InstalledAssetIntelligence; dataUrl: string } | null>(null);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [installedIntelligence, setInstalledIntelligence] =
    useState<InstalledBaseIntelligence | null>(null);
  const [installedLoading, setInstalledLoading] = useState(false);
  const [installedError, setInstalledError] = useState('');

  const perms = permissions ?? ROLE_PERMISSIONS[role];

  useEffect(() => {
    let active = true;
    setInstalledLoading(true);
    setInstalledError('');
    setInstalledIntelligence(null);
    const query = new URLSearchParams({ attentionDays: '90' });
    if (branchFilter && branchFilter !== 'ALL' && branchFilter !== 'all') {
      query.set('branchId', branchFilter);
    }
    apiRequestJson<InstalledBaseIntelligence>(
      `/api/installed-base/intelligence?${query.toString()}`,
      { method: 'GET' },
    )
      .then((response) => {
        if (active) setInstalledIntelligence(response);
      })
      .catch((error: unknown) => {
        if (active) {
          setInstalledError(error instanceof Error ? error.message : 'Unable to load installed-base intelligence.');
          setInstalledIntelligence(null);
        }
      })
      .finally(() => {
        if (active) setInstalledLoading(false);
      });
    return () => {
      active = false;
    };
  }, [branchFilter]);

  const warrantyTierCounts = useMemo(() => {
    return {
      expired: installedIntelligence?.summary.expiredWarrantyCount ?? 0,
      approaching: installedIntelligence?.summary.approachingWarrantyCount ?? 0,
      active: installedIntelligence?.summary.activeWarrantyCount ?? 0,
      unknown: installedIntelligence?.summary.unknownWarrantyCount ?? 0,
    };
  }, [installedIntelligence]);

  const filteredServiceRecords = useMemo(() => {
    const q = serviceSearch.toLowerCase();
    return data.serviceRecords.filter((srv) => {
      const matchClaim = serviceClaimFilter === 'all' || srv.warrantyClaimStatus === serviceClaimFilter;
      const matchQ =
        !q ||
        `${srv.serialNumber} ${srv.customerName} ${srv.faultDescription} ${srv.technicianName}`
          .toLowerCase()
          .includes(q);
      return matchClaim && matchQ;
    });
  }, [data.serviceRecords, serviceSearch, serviceClaimFilter]);

  const evaluatedAssets = useMemo(() => {
    const q = search.toLowerCase();
    return (installedIntelligence?.assets ?? [])
      .filter((asset) => !branchFilter || branchFilter === 'ALL' || asset.branchId === branchFilter)
      .filter((asset) => {
        const matchQ =
          !q ||
          `${asset.serialNumber ?? ''} ${asset.assetTag ?? ''} ${asset.model} ${asset.customerName} ${asset.location}`
            .toLowerCase()
            .includes(q);
        const matchTier =
          warrantyTierFilter === 'all' ||
          (warrantyTierFilter === 'approaching-expiry'
            ? asset.warrantyStatus === 'approaching-expiry'
            : asset.warrantyStatus === warrantyTierFilter);
        const matchCategory = categoryFilter === 'all' || asset.category === categoryFilter;
        const matchManufacturer =
          manufacturerFilter === 'all' ||
          asset.manufacturer.toLowerCase().includes(manufacturerFilter.toLowerCase());
        const matchStatus = assetStatusFilter === 'all' || asset.assetStatus === assetStatusFilter;
        return matchQ && matchTier && matchCategory && matchManufacturer && matchStatus;
      });
  }, [installedIntelligence, branchFilter, search, warrantyTierFilter, categoryFilter, manufacturerFilter, assetStatusFilter]);

  const selectedAsset = installedIntelligence?.assets.find((asset) => asset.assetId === selectedAssetId) ?? null;
  const selectedAssetServices = useMemo(
    () =>
      selectedAsset
        ? data.serviceRecords.filter(
            (s) => s.assetId === selectedAsset.assetId || (selectedAsset.serialNumber !== null && s.serialNumber === selectedAsset.serialNumber),
          )
        : [],
    [selectedAsset, data.serviceRecords],
  );

  async function openQrModal(asset: InstalledAssetIntelligence) {
    const payload = JSON.stringify({
      assetTag: asset.assetTag,
      serialNumber: asset.serialNumber,
      model: asset.model,
      customer: asset.customerName,
    });
    const dataUrl = await QRCode.toDataURL(payload, { width: 220, margin: 2 });
    setQrAsset({ asset, dataUrl });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {mode === 'assets'
              ? 'Installed-Base & Lifecycle Intelligence'
              : mode === 'warranty'
                ? 'Warranty Lifecycle & Expiry Intelligence'
                : 'Service & Maintenance History'}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {mode === 'assets'
              ? 'Authorized installed-equipment records, lifecycle evidence, service history, and provenance.'
              : mode === 'warranty'
                ? 'Server-assessed recorded warranty dates, approaching expirations, expired coverage, and unknown status.'
                : 'Chronological repair logs, recorded issue details, and role-filtered service costs.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <StatusBadge tone="neutral">Records Managed in Odoo 18</StatusBadge>
          <button
            type="button"
            onClick={() =>
              onOpenAiWithPrompt(
                'Which customer assets have warranties expiring within 90 days, repeated service tickets, or qualify for hardware refresh replacement?',
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Asset AI Assistant
          </button>
        </div>
      </div>

      <div className="px-4 py-2.5 bg-slate-100 border border-slate-200 rounded-md text-xs text-slate-700 flex items-center gap-2">
        <Info className="w-4 h-4 text-slate-500 shrink-0" />
        <span>
          <strong>Read-Only Intelligence View:</strong> Asset and service records are read-only here. Live Odoo asset/service connectivity is not verified; operational maintenance remains in Odoo 18.
        </span>
      </div>

      {installedLoading && (
        <div className="rounded-md border border-slate-200 bg-white p-3 text-xs text-slate-600">
          Loading server-computed installed-base intelligence…
        </div>
      )}
      {installedError && (
        <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800">
          {installedError}
        </div>
      )}
      {installedIntelligence && (
        <div className="space-y-3">
          {installedIntelligence.provenance.isSynthetic && (
            <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              Synthetic demonstration assets — this is not a verified AMU installed-base record.
            </div>
          )}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <KpiCard label="Installed assets" value={installedIntelligence.summary.assetCount} tone="info" />
            <KpiCard label="Customer-linked assets" value={installedIntelligence.summary.customerLinkedAssetCount} tone="success" />
            <KpiCard label="Warranty follow-up" value={installedIntelligence.summary.approachingWarrantyCount + installedIntelligence.summary.expiredWarrantyCount} tone="warning" />
            <KpiCard label="Incomplete records" value={installedIntelligence.summary.incompleteRecordCount} tone="neutral" />
          </div>
          <p className="text-[11px] text-slate-500">
            Source: {installedIntelligence.provenance.label} · Assessment date: {installedIntelligence.referenceDate}
          </p>
          {installedIntelligence.missingDataWarnings.length > 0 && (
            <details className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <summary className="cursor-pointer font-medium">Installed-base data quality warnings</summary>
              <ul className="mt-2 list-disc pl-5 space-y-1">
                {installedIntelligence.missingDataWarnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      {mode === 'warranty' && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <KpiCard label="Expired" value={warrantyTierCounts.expired} tone="danger" />
          <KpiCard label="Approaching (90 days)" value={warrantyTierCounts.approaching} tone="warning" />
          <KpiCard label="Active Coverage" value={warrantyTierCounts.active} tone="success" />
          <KpiCard label="Unknown / Invalid" value={warrantyTierCounts.unknown} tone="neutral" />
        </div>
      )}

      {mode !== 'service' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Lookup by Serial Number, Asset Tag, Customer, Model, or Location..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
              />
            </div>
            <select
              value={warrantyTierFilter}
              onChange={(e) => setWarrantyTierFilter(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
            >
              <option value="all">All Warranty Tiers</option>
              <option value="approaching-expiry">Approaching Expiry (90 days)</option>
              <option value="expired">Expired Warranty</option>
              <option value="active">Active Coverage</option>
              <option value="unknown">Unknown Warranty</option>
              <option value="missing">Missing Warranty Dates</option>
              <option value="invalid">Invalid Warranty Dates</option>
            </select>
            <select
              value={categoryFilter}
              onChange={(event) => setCategoryFilter(event.target.value)}
              className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
            >
              <option value="all">All Categories</option>
              {Array.from(new Set(data.products.map((product) => product.category))).sort().map((category) => (
                <option key={category} value={category}>{category}</option>
              ))}
            </select>
            <select
              value={assetStatusFilter}
              onChange={(event) => setAssetStatusFilter(event.target.value)}
              className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
            >
              <option value="all">All Asset Statuses</option>
              <option value="Active">Active</option>
              <option value="Service Required">Service Required</option>
              <option value="Decommissioned">Decommissioned</option>
              <option value="Pending Refresh">Pending Refresh</option>
            </select>
            <input
              type="search"
              value={manufacturerFilter === 'all' ? '' : manufacturerFilter}
              onChange={(event) => setManufacturerFilter(event.target.value.trim() || 'all')}
              placeholder="Manufacturer"
              className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="py-3 px-4 font-medium">Serial / Tag</th>
                    <th className="py-3 px-3 font-medium">Hardware Model</th>
                    <th className="py-3 px-3 font-medium">Customer &amp; Location</th>
                    <th className="py-3 px-3 font-medium">Warranty Status</th>
                    <th className="py-3 px-3 font-medium text-right">Services</th>
                    <th className="py-3 px-3 font-medium">Lifecycle &amp; Service</th>
                    <th className="py-3 px-4 font-medium text-right">QR / History</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {evaluatedAssets.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 px-4 text-center text-slate-500">
                        No hardware assets match the selected branch or filter.
                      </td>
                    </tr>
                  ) : (
                    evaluatedAssets.map((asset) => (
                      <tr key={asset.assetId} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <div className="font-mono font-semibold text-slate-900">{asset.serialNumber ?? 'Serial unavailable'}</div>
                          <div className="font-mono text-[11px] text-slate-400">{asset.assetTag ?? 'Asset ID unavailable'}</div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-medium text-slate-900">{asset.model}</div>
                          <div className="text-slate-500">{asset.manufacturer} · {asset.sku}</div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-medium text-slate-900">{asset.customerName}</div>
                          <div className="text-slate-500">{asset.location}</div>
                        </td>
                        <td className="py-3 px-3 tabular-nums">
                          <div
                            className={`font-medium ${
                              asset.warrantyStatus === 'expired' || asset.warrantyStatus === 'invalid'
                                ? 'text-red-700'
                                : asset.warrantyStatus === 'approaching-expiry'
                                  ? 'text-amber-700'
                                  : asset.warrantyStatus === 'active'
                                    ? 'text-emerald-700'
                                    : 'text-slate-600'
                            }`}
                          >
                            {asset.warrantyStatus}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500">
                            {asset.warrantyExpiry
                              ? `Exp ${asset.warrantyExpiry} (${asset.daysUntilWarrantyExpiry}d)`
                              : 'Expiry date unavailable'}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            Source: {asset.dataSource === 'synthetic' ? 'Synthetic demo' : asset.dataSource}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">
                          <div>{asset.serviceCount}</div>
                          <div className="text-[11px] text-slate-400">recorded entries</div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-medium text-slate-800">{asset.lifecycleStatus}</div>
                          <div className="text-[11px] text-slate-400">
                            {asset.dataSource === 'synthetic' ? 'Synthetic demo' : asset.dataSource}
                          </div>
                          {asset.repeatService && (
                            <div className="text-[11px] text-amber-700">Repeated service recorded</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openQrModal(asset)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            QR
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedAssetId(asset.assetId)}
                            className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md"
                          >
                            Timeline
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {selectedAsset && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Chronological Service History · {selectedAsset.serialNumber ?? 'Serial unavailable'} ({selectedAsset.customerName})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Installed {selectedAsset.installationDate ?? 'date unavailable'} · {selectedAsset.location}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedAssetId(null)}
                  className="text-xs text-slate-500 hover:text-slate-900"
                >
                  Close
                </button>
              </div>
              {selectedAssetServices.length === 0 ? (
                <p className="text-xs text-slate-500">No service interventions recorded for this serial number.</p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {selectedAssetServices.map((srv) => (
                    <div key={srv.id} className="py-3 flex justify-between gap-4">
                      <div>
                        <div className="font-semibold text-slate-900">{srv.faultDescription}</div>
                        <div className="text-slate-600 mt-0.5">
                          Diagnosis: {srv.diagnosis || 'N/A'} · Parts: {srv.partsReplaced || 'None'}
                        </div>
                        <div className="text-slate-400 mt-0.5">
                          Tech: {srv.technicianName} · {srv.warrantyClaimStatus}
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <div>{srv.serviceDate}</div>
                        <div className="text-slate-600">
                          {perms.viewCostsAndMargins &&
                          typeof srv.laborCost === 'number' &&
                          typeof srv.serviceCost === 'number'
                            ? `$${(srv.laborCost + srv.serviceCost).toLocaleString()}`
                            : 'Cost restricted'}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {mode === 'service' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={serviceSearch}
                onChange={(e) => setServiceSearch(e.target.value)}
                placeholder="Search service records by serial number, customer, fault, or technician..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
              />
            </div>
            <select
              value={serviceClaimFilter}
              onChange={(e) => setServiceClaimFilter(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
            >
              <option value="all">All Claim Statuses</option>
              <option value="Covered Under Warranty">Covered Under Warranty</option>
              <option value="Out of Warranty">Out of Warranty</option>
              <option value="Claim Pending">Claim Pending</option>
              <option value="Resolved">Resolved</option>
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="py-3 px-4 font-medium">Date</th>
                    <th className="py-3 px-3 font-medium">Serial #</th>
                    <th className="py-3 px-3 font-medium">Customer</th>
                    <th className="py-3 px-3 font-medium">Fault &amp; Diagnosis</th>
                    <th className="py-3 px-3 font-medium">Technician</th>
                    <th className="py-3 px-3 font-medium">Warranty Claim</th>
                    <th className="py-3 px-4 font-medium text-right">Total Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredServiceRecords.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 px-4 text-center text-slate-500">
                        No service records match the selected branch, search, or claim filter.
                      </td>
                    </tr>
                  ) : (
                    filteredServiceRecords.map((srv) => (
                      <tr key={srv.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono tabular-nums">{srv.serviceDate}</td>
                        <td className="py-3 px-3 font-mono font-semibold text-slate-900">{srv.serialNumber}</td>
                        <td className="py-3 px-3 font-medium text-slate-800">{srv.customerName}</td>
                        <td className="py-3 px-3 max-w-md">
                          <div className="font-medium text-slate-900">{srv.faultDescription}</div>
                          <div className="text-slate-500">{srv.diagnosis} · Parts: {srv.partsReplaced}</div>
                        </td>
                        <td className="py-3 px-3 text-slate-600">{srv.technicianName}</td>
                        <td className="py-3 px-3">
                          <span
                            className={`font-medium ${
                              srv.warrantyClaimStatus === 'Out of Warranty' ? 'text-amber-700' : 'text-emerald-700'
                            }`}
                          >
                            {srv.warrantyClaimStatus}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                          {perms.viewCostsAndMargins &&
                          typeof srv.laborCost === 'number' &&
                          typeof srv.serviceCost === 'number'
                            ? `$${(srv.laborCost + srv.serviceCost).toLocaleString()}`
                            : 'Restricted'}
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

      {/* QR Code Label Modal */}
      {qrAsset && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-sm w-full p-6 text-center space-y-4">
            <h3 className="text-base font-semibold text-slate-900">Asset Tag &amp; Serial QR Code</h3>
            <img
              src={qrAsset.dataUrl}
              alt={`QR code for ${qrAsset.asset.serialNumber}`}
              className="mx-auto border border-slate-200 rounded-md"
            />
            <div className="text-xs space-y-1">
              <div className="font-mono font-semibold text-slate-900">{qrAsset.asset.serialNumber}</div>
              <div className="text-slate-600">{qrAsset.asset.model} · {qrAsset.asset.assetTag ?? 'Asset ID unavailable'}</div>
              <div className="text-slate-500">{qrAsset.asset.customerName}</div>
            </div>
            <button
              type="button"
              onClick={() => setQrAsset(null)}
              className="w-full px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
