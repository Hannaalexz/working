import React, { useEffect, useMemo, useState } from 'react';
import { Mail, QrCode, Sparkles, User } from 'lucide-react';
import QRCode from 'qrcode';
import {
  type InstalledAssetIntelligence,
  type InstalledBaseIntelligence,
} from '../engines/pricingAndAssets.ts';
import { apiRequestJson } from '../lib/firebase.ts';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type RolePermissions,
} from '../types/enterprise.ts';
import {
  EmptyState,
  FilterSelect,
  KpiCard,
  PageHeader,
  PaginationControls,
  SearchField,
  StatusBadge,
  SystemNotice,
  ViewTabs,
} from './ui/WorkspacePrimitives.tsx';

import { OutreachDraftModal } from './OutreachDraftModal.tsx';

interface Props {
  mode: 'assets' | 'warranty' | 'service';
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions?: RolePermissions;
  branchFilter: string;
  initialSearch?: string;
  onClearInitialSearch?: () => void;
  onOpenCustomer360?: (customerId: string) => void;
  onRefreshData: () => Promise<void>;
  onOpenAiWithPrompt: (prompt: string) => void;
}

export const AssetsServiceView: React.FC<Props> = ({
  mode,
  data,
  role,
  permissions,
  branchFilter,
  initialSearch,
  onClearInitialSearch,
  onOpenCustomer360,
  onOpenAiWithPrompt,
}) => {
  const [activeMode, setActiveMode] = useState<'assets' | 'warranty' | 'service'>(mode);
  useEffect(() => {
    setActiveMode(mode);
  }, [mode]);
  const [search, setSearch] = useState('');
  const [warrantyTierFilter, setWarrantyTierFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [manufacturerFilter, setManufacturerFilter] = useState<string>('all');
  const [assetStatusFilter, setAssetStatusFilter] = useState<string>('all');
  const [serviceSearch, setServiceSearch] = useState('');
  const [serviceClaimFilter, setServiceClaimFilter] = useState<string>('all');
  const [qrAsset, setQrAsset] = useState<{ asset: InstalledAssetIntelligence; dataUrl: string } | null>(null);
  const [outreachTarget, setOutreachTarget] = useState<{
    customerId: string;
    customerName: string;
    sku?: string;
    expectedDate?: string;
    contextLabel: string;
  } | null>(null);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [installedIntelligence, setInstalledIntelligence] =
    useState<InstalledBaseIntelligence | null>(null);
  const [installedLoading, setInstalledLoading] = useState(false);
  const [installedError, setInstalledError] = useState('');

  const perms = permissions ?? ROLE_PERMISSIONS[role];
  const canDraftOutreach =
    perms.viewCustomerPii && (perms.createQuotations || perms.approveOutreach);

  useEffect(() => {
    if (initialSearch && initialSearch.trim()) {
      setSearch(initialSearch.trim());
      setServiceSearch(initialSearch.trim());
      onClearInitialSearch?.();
    }
  }, [initialSearch, onClearInitialSearch]);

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
    const allBranches = !branchFilter || branchFilter.toLowerCase() === 'all';
    const scopedAssets = installedIntelligence?.assets ?? [];
    return data.serviceRecords.filter((srv) => {
      const matchBranch =
        allBranches ||
        (srv.branchId ? srv.branchId === branchFilter : scopedAssets.some((asset) => asset.assetId === srv.assetId));
      const matchClaim = serviceClaimFilter === 'all' || srv.warrantyClaimStatus === serviceClaimFilter;
      const matchQ =
        !q ||
        `${srv.ticketReference ?? ''} ${srv.serialNumber} ${srv.customerName} ${srv.productModel ?? ''} ${srv.serviceTypeName ?? ''} ${srv.faultDescription} ${srv.technicianName}`
          .toLowerCase()
          .includes(q);
      return matchBranch && matchClaim && matchQ;
    });
  }, [data.serviceRecords, installedIntelligence, serviceSearch, serviceClaimFilter, branchFilter]);

  const evaluatedAssets = useMemo(() => {
    const q = search.toLowerCase();
    return (installedIntelligence?.assets ?? [])
      .filter((asset) => !branchFilter || branchFilter.toLowerCase() === 'all' || asset.branchId === branchFilter)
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
        ? filteredServiceRecords.filter(
            (s) => s.assetId === selectedAsset.assetId,
          )
        : [],
    [selectedAsset, filteredServiceRecords],
  );
  const assetPage = usePaginatedItems(evaluatedAssets, 10);
  const servicePage = usePaginatedItems(filteredServiceRecords, 10);
  const selectedServicePage = usePaginatedItems(selectedAssetServices, 5);
  const assetCategories = useMemo(
    () =>
      Array.from(
        new Set(
          (installedIntelligence?.assets ?? [])
            .map((asset) => asset.category)
            .filter((category): category is string => Boolean(category)),
        ),
      ).sort(),
    [installedIntelligence?.assets],
  );
  const assetManufacturers = useMemo(
    () => Array.from(new Set((installedIntelligence?.assets ?? []).map((asset) => asset.manufacturer).filter(Boolean))).sort(),
    [installedIntelligence?.assets],
  );
  const assetStatuses = useMemo(
    () => Array.from(new Set((installedIntelligence?.assets ?? []).map((asset) => asset.assetStatus))).sort(),
    [installedIntelligence?.assets],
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
      <PageHeader
        title="Service & Warranty"
        subtitle="Installed equipment, recorded warranty dates, lifecycle coverage, and service history."
        badge={<StatusBadge tone="neutral">Read-only · Odoo 18 authoritative</StatusBadge>}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ViewTabs
              label="Service & Warranty views"
              activeId={activeMode}
              onChange={setActiveMode}
              items={[
                { id: 'assets', label: 'Installed Equipment' },
                { id: 'warranty', label: 'Warranty & Lifecycle' },
                { id: 'service', label: 'Service History' },
              ]}
            />
            <button
              type="button"
              onClick={() =>
                onOpenAiWithPrompt(
                  'Which customer assets have warranties expiring within 90 days, repeated service tickets, or qualify for hardware refresh replacement?',
                )
              }
              className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#0ca678] px-3 py-2 text-xs font-semibold text-white hover:bg-[#098c65]"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Ask AMU
            </button>
          </div>
        }
      />
      <SystemNotice tone="info" title="Registered Equipment vs Service Tickets (Read-Only)">
        {data.provenance?.isSynthetic
          ? 'Showing synthetic demonstration assets and service records. Maintenance and repair operations remain in Odoo 18.'
          : `Registered equipment (maintenance.equipment) in Odoo 18: ${data.assets.length}. Helpdesk service tickets (ict.helpdesk.ticket): ${data.serviceRecords.length}. Helpdesk tickets are shown distinctly under Service History and are not labeled as registered physical equipment.`}
      </SystemNotice>

      {installedLoading && (
        <div className="rounded-lg border border-[#bfd1ea] bg-[#e6eef8] p-3 text-xs text-slate-600">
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
              Demo Data – Not Live Business Records. These assets are sample records, not a verified installed-base record.
            </div>
          )}
          {activeMode === 'assets' && <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <KpiCard label="Installed assets" value={installedIntelligence.summary.assetCount} tone="info" />
            <KpiCard label="Customer-linked assets" value={installedIntelligence.summary.customerLinkedAssetCount} tone="success" />
            <KpiCard label="Warranty follow-up" value={installedIntelligence.summary.approachingWarrantyCount + installedIntelligence.summary.expiredWarrantyCount} tone="warning" />
            <KpiCard label="Incomplete records" value={installedIntelligence.summary.incompleteRecordCount} tone="neutral" />
          </div>}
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

      {activeMode === 'warranty' && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <KpiCard label="Expired" value={warrantyTierCounts.expired} tone="danger" />
          <KpiCard label="Approaching (90 days)" value={warrantyTierCounts.approaching} tone="warning" />
          <KpiCard label="Active coverage" value={warrantyTierCounts.active} tone="success" />
          <KpiCard label="Unknown / invalid" value={warrantyTierCounts.unknown} tone="neutral" />
        </div>
      )}

      {mode !== 'service' && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <SearchField
              label="Search hardware assets"
              value={search}
              onChange={setSearch}
              placeholder="Serial, asset tag, customer, model, or location"
              className="sm:col-span-2 xl:col-span-1"
            />
            <FilterSelect
              label="Filter by warranty status"
              value={warrantyTierFilter}
              onChange={setWarrantyTierFilter}
              options={[
                { value: 'all', label: 'All warranty statuses' },
                { value: 'approaching-expiry', label: 'Approaching expiry (90 days)' },
                { value: 'expired', label: 'Expired warranty' },
                { value: 'active', label: 'Active coverage' },
                { value: 'unknown', label: 'Unknown warranty' },
                { value: 'missing', label: 'Missing warranty dates' },
                { value: 'invalid', label: 'Invalid warranty dates' },
              ]}
            />
            <FilterSelect
              label="Filter by product category"
              value={categoryFilter}
              onChange={setCategoryFilter}
              options={[
                { value: 'all', label: 'All categories' },
                ...assetCategories.map((category) => ({ value: category, label: category })),
              ]}
            />
            <FilterSelect
              label="Filter by asset status"
              value={assetStatusFilter}
              onChange={setAssetStatusFilter}
              options={[
                { value: 'all', label: 'All asset statuses' },
                ...assetStatuses.map((status) => ({ value: status, label: status })),
              ]}
            />
            <FilterSelect
              label="Filter by manufacturer"
              value={manufacturerFilter}
              onChange={setManufacturerFilter}
              options={[
                { value: 'all', label: 'All manufacturers' },
                ...assetManufacturers.map((manufacturer) => ({ value: manufacturer, label: manufacturer })),
              ]}
            />
          </div>

          <div className="amu-section-band rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#bfd1ea] bg-[#e6eef8] text-slate-500">
                    <th className="py-3 px-4 font-medium">Serial / Tag</th>
                    <th className="py-3 px-3 font-medium">Hardware Model</th>
                    <th className="py-3 px-3 font-medium">Customer &amp; Location</th>
                    <th className="py-3 px-3 font-medium">Warranty Status</th>
                    <th className="py-3 px-3 font-medium text-right">Services</th>
                    <th className="py-3 px-3 font-medium">Lifecycle &amp; Service</th>
                    <th className="py-3 px-4 font-medium text-right">QR / History</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#cad9ee]">
                  {evaluatedAssets.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-4">
                        <EmptyState title="No assets found">No hardware assets match the current branch and filters.</EmptyState>
                      </td>
                    </tr>
                  ) : (
                    assetPage.pageItems.map((asset) => (
                      <tr key={asset.assetId} className="hover:bg-blue-50">
                        <td className="py-3 px-4">
                          <div className="font-mono font-semibold text-[#0f2544]">{asset.serialNumber ?? 'Serial unavailable'}</div>
                          <div className="font-mono text-[11px] text-slate-400">{asset.assetTag ?? 'Asset ID unavailable'}</div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-medium text-[#0f2544]">{asset.model}</div>
                          <div className="text-slate-500">{asset.manufacturer} · {asset.sku}</div>
                        </td>
                        <td className="py-3 px-3">
                          {asset.customerId && onOpenCustomer360 ? (
                            <button
                              type="button"
                              onClick={() => onOpenCustomer360(asset.customerId!)}
                              className="inline-flex items-center gap-1 font-medium text-[#2563eb] hover:underline text-left"
                            >
                              <User className="h-3 w-3 shrink-0" />
                              {asset.customerName}
                            </button>
                          ) : (
                            <div className="font-medium text-[#0f2544]">{asset.customerName}</div>
                          )}
                          <div className="text-slate-500">{asset.location}</div>
                        </td>
                        <td className="py-3 px-3 tabular-nums">
                          <StatusBadge tone={
                            asset.warrantyStatus === 'expired' || asset.warrantyStatus === 'invalid'
                              ? 'danger'
                              : asset.warrantyStatus === 'approaching-expiry'
                                ? 'warning'
                                : asset.warrantyStatus === 'active'
                                  ? 'success'
                                  : 'neutral'
                          }>{asset.warrantyStatus}</StatusBadge>
                          <div className="font-mono text-[11px] text-slate-500">
                            {asset.warrantyExpiry
                              ? `Exp ${asset.warrantyExpiry} (${asset.daysUntilWarrantyExpiry}d)`
                              : 'Expiry date unavailable'}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            Source: {asset.dataSource === 'synthetic' ? 'Demo Data' : asset.dataSource}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">
                          <div>{asset.serviceCount}</div>
                          <div className="text-[11px] text-slate-400">recorded entries</div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-medium text-slate-800">{asset.lifecycleStatus}</div>
                          <div className="text-[11px] text-slate-400">
                            {asset.dataSource === 'synthetic' ? 'Demo Data' : asset.dataSource}
                          </div>
                          {asset.repeatService && (
                            <div className="text-[11px] text-amber-700">Repeated service recorded</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                          {canDraftOutreach && asset.customerId && (
                            <button
                              type="button"
                              onClick={() =>
                                setOutreachTarget({
                                  customerId: asset.customerId!,
                                  customerName: asset.customerName,
                                  sku: asset.sku || undefined,
                                  expectedDate: asset.warrantyExpiry || undefined,
                                  contextLabel: `Asset ${asset.serialNumber ?? asset.assetId} · Warranty ${asset.warrantyStatus}`,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-md"
                            >
                              <Mail className="w-3.5 h-3.5" />
                              Prepare Customer Message
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openQrModal(asset)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-[#dce8f8] hover:bg-slate-200 rounded-md"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            QR
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedAssetId(asset.assetId)}
                            className="px-2.5 py-1 text-xs font-medium text-[#2563eb] bg-blue-50 hover:bg-slate-200/70 rounded-md"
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
            <PaginationControls
              page={assetPage.page}
              pageCount={assetPage.pageCount}
              pageSize={assetPage.pageSize}
              totalItems={assetPage.totalItems}
              onPageChange={assetPage.setPage}
              label="assets"
            />
          </div>

          {selectedAsset && (
            <div className="amu-section-band rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-[#0f2544]">
                    Chronological Service History · {selectedAsset.serialNumber ?? 'Serial unavailable'} ({selectedAsset.customerName})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Installed {selectedAsset.installationDate ?? 'date unavailable'} · {selectedAsset.location}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedAssetId(null)}
                  className="text-xs text-slate-500 hover:text-[#0f2544]"
                >
                  Close
                </button>
              </div>
              {selectedAssetServices.length === 0 ? (
                <p className="text-xs text-slate-500">No service interventions recorded for this serial number.</p>
              ) : (
                <>
                  <div className="divide-y divide-[#cad9ee] text-xs">
                    {selectedServicePage.pageItems.map((srv) => (
                      <div key={srv.id} className="py-3 flex justify-between gap-4">
                        <div>
                          <div className="font-semibold text-[#0f2544]">{srv.faultDescription}</div>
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
                  <PaginationControls
                    page={selectedServicePage.page}
                    pageCount={selectedServicePage.pageCount}
                    pageSize={selectedServicePage.pageSize}
                    totalItems={selectedServicePage.totalItems}
                    onPageChange={selectedServicePage.setPage}
                    label="service records"
                  />
                </>
              )}
            </div>
          )}
        </div>
      )}

      {activeMode === 'service' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row">
            <SearchField
              label="Search service history"
              value={serviceSearch}
              onChange={setServiceSearch}
              placeholder="Serial, customer, issue, or technician"
              className="flex-1"
            />
            <FilterSelect
              label="Filter by warranty claim status"
              value={serviceClaimFilter}
              onChange={setServiceClaimFilter}
              options={[
                { value: 'all', label: 'All claim statuses' },
                ...['Covered Under Warranty', 'Out of Warranty', 'Claim Pending', 'Resolved'].map((status) => ({ value: status, label: status })),
              ]}
            />
          </div>

          <div className="amu-section-band rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#bfd1ea] bg-[#e6eef8] text-slate-500">
                    <th className="py-3 px-4 font-medium">Dates / Ticket Ref</th>
                    <th className="py-3 px-3 font-medium">Serial #</th>
                    <th className="py-3 px-3 font-medium">Customer</th>
                    <th className="py-3 px-3 font-medium">Product / Issue / Diagnosis</th>
                    <th className="py-3 px-3 font-medium">Contract / Status</th>
                    <th className="py-3 px-3 font-medium">Warranty / Priority</th>
                    <th className="py-3 px-4 font-medium text-right">Total Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#cad9ee]">
                  {filteredServiceRecords.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-4">
                        <EmptyState title="No service records found">No service records match the current branch, search, or claim filter.</EmptyState>
                      </td>
                    </tr>
                  ) : (
                    servicePage.pageItems.map((srv) => (
                      <tr key={srv.id} className="hover:bg-blue-50">
                        <td className="py-3 px-4">
                          <div className="font-mono font-semibold text-[#0f2544]">{srv.ticketReference || srv.id}</div>
                          <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                            {srv.serviceDate}{srv.nextMaintenanceDate ? ` → ${srv.nextMaintenanceDate}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono font-semibold text-[#0f2544]">{srv.serialNumber}</td>
                        <td className="py-3 px-3 font-medium text-slate-800">{srv.customerName}</td>
                        <td className="py-3 px-3 max-w-md">
                          <div className="font-medium text-[#0f2544]">{srv.faultDescription}</div>
                          <div className="text-slate-500">
                            {[srv.vendorName, srv.productModel || srv.serviceTypeName, srv.diagnosis]
                              .filter(Boolean)
                              .join(' · ') || 'No additional detail'}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge tone={srv.resolutionStatus === 'Resolved' ? 'success' : srv.resolutionStatus === 'In Progress' ? 'info' : 'warning'}>
                              {srv.resolutionStatus}
                            </StatusBadge>
                            {srv.escalated && <StatusBadge tone="danger">Escalated</StatusBadge>}
                          </div>
                          <div className="mt-1 text-[11px] text-slate-500">
                            Contract: {srv.contractReference || 'None'}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <StatusBadge
                            tone={
                              srv.warrantyClaimStatus === 'Out of Warranty'
                                ? 'warning'
                                : srv.warrantyClaimStatus === 'Claim Pending'
                                  ? 'info'
                                  : srv.warrantyClaimStatus === 'Resolved'
                                    ? 'neutral'
                                    : 'success'
                            }
                          >
                            {srv.warrantyClaimStatus}
                          </StatusBadge>
                          {srv.priorityLabel && (
                            <div className="mt-1 text-[11px] text-slate-500 uppercase">Priority: {srv.priorityLabel}</div>
                          )}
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
            <PaginationControls
              page={servicePage.page}
              pageCount={servicePage.pageCount}
              pageSize={servicePage.pageSize}
              totalItems={servicePage.totalItems}
              onPageChange={servicePage.setPage}
              label="service records"
            />
          </div>
        </div>
      )}

      {/* QR Code Label Modal */}
      {qrAsset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="asset-qr-title"
            className="w-full max-w-sm space-y-4 amu-section-band rounded-xl p-5 text-center shadow-xl"
          >
            <h3 id="asset-qr-title" className="text-base font-semibold text-[#0f2544]">Asset Tag &amp; Serial QR Code</h3>
            <img
              src={qrAsset.dataUrl}
              alt={`QR code for ${qrAsset.asset.serialNumber}`}
              className="mx-auto border border-[#bfd1ea] rounded-md"
            />
            <div className="text-xs space-y-1">
              <div className="font-mono font-semibold text-[#0f2544]">{qrAsset.asset.serialNumber}</div>
              <div className="text-slate-600">{qrAsset.asset.model} · {qrAsset.asset.assetTag ?? 'Asset ID unavailable'}</div>
              <div className="text-slate-500">{qrAsset.asset.customerName}</div>
            </div>
            <button
              type="button"
              onClick={() => setQrAsset(null)}
              className="w-full px-4 py-2 text-xs font-medium text-white bg-[#2563eb] hover:bg-[#1d4ed8] rounded-md"
            >
              Done
            </button>
          </div>
        </div>
      )}
      {outreachTarget && (
        <OutreachDraftModal
          open={true}
          onClose={() => setOutreachTarget(null)}
          customerId={outreachTarget.customerId}
          customerName={outreachTarget.customerName}
          defaultSku={outreachTarget.sku}
          defaultExpectedDate={outreachTarget.expectedDate}
          contextLabel={outreachTarget.contextLabel}
          onOpenAiWithPrompt={onOpenAiWithPrompt}
        />
      )}
    </div>
  );
};
