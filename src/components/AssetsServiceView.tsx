import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Eye,
  Mail,
  Sparkles,
  User,
  X,
} from 'lucide-react';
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
  PaginationControls,
  SearchField,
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
  onBackToCustomers?: () => void;
  onRefreshData: () => Promise<void>;
  onOpenAiWithPrompt: (prompt: string) => void;
}

function warrantyLabel(status: InstalledAssetIntelligence['warrantyStatus']): string {
  switch (status) {
    case 'active':
      return 'Active';
    case 'approaching-expiry':
      return 'Expiring soon';
    case 'expired':
      return 'Expired';
    case 'invalid':
      return 'Check date';
    case 'missing':
      return 'No date';
    default:
      return 'Unknown';
  }
}

function warrantyTextColor(status: InstalledAssetIntelligence['warrantyStatus']): string {
  switch (status) {
    case 'active':
      return 'text-emerald-700';
    case 'approaching-expiry':
      return 'text-amber-700';
    case 'expired':
    case 'invalid':
      return 'text-red-700';
    default:
      return 'text-[#6b7280]';
  }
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
  onBackToCustomers,
  onOpenAiWithPrompt,
}) => {
  const [activeMode, setActiveMode] = useState<'assets' | 'warranty' | 'service'>(mode);
  useEffect(() => {
    setActiveMode(mode);
  }, [mode]);

  const [search, setSearch] = useState('');
  const [warrantyTierFilter, setWarrantyTierFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [serviceSearch, setServiceSearch] = useState('');
  const [serviceClaimFilter, setServiceClaimFilter] = useState<string>('all');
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
          setInstalledError(error instanceof Error ? error.message : 'Unable to load equipment records.');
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

  const filteredServiceRecords = useMemo(() => {
    const q = serviceSearch.toLowerCase();
    const allBranches = !branchFilter || branchFilter.toLowerCase() === 'all';
    const scopedAssets = installedIntelligence?.assets ?? [];
    return data.serviceRecords.filter((srv) => {
      const matchBranch =
        allBranches ||
        (srv.branchId
          ? srv.branchId === branchFilter
          : scopedAssets.some((asset) => asset.assetId === srv.assetId));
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
          warrantyTierFilter === 'all' || asset.warrantyStatus === warrantyTierFilter;
        const matchCategory = categoryFilter === 'all' || asset.category === categoryFilter;
        return matchQ && matchTier && matchCategory;
      });
  }, [installedIntelligence, branchFilter, search, warrantyTierFilter, categoryFilter]);

  const selectedAsset =
    installedIntelligence?.assets.find((asset) => asset.assetId === selectedAssetId) ?? null;
  const selectedAssetServices = useMemo(
    () =>
      selectedAsset
        ? data.serviceRecords.filter((s) => s.assetId === selectedAsset.assetId)
        : [],
    [selectedAsset, data.serviceRecords],
  );

  const assetPage = usePaginatedItems(evaluatedAssets, 10);
  const servicePage = usePaginatedItems(filteredServiceRecords, 10);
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

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          {onBackToCustomers && (
            <button
              type="button"
              onClick={onBackToCustomers}
              className="mb-1.5 inline-flex items-center gap-1 text-xs font-medium text-[#6b7280] transition-colors hover:text-[#111827]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Customers
            </button>
          )}
          <h2 className="text-xl font-semibold tracking-tight text-[#111827]">
            Equipment &amp; Service
          </h2>
          <p className="mt-0.5 text-sm text-[#6b7280]">
            Track customer devices, warranty dates, and past service visits.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Equipment & Service views"
            className="inline-flex items-center gap-1 rounded-lg bg-[#f3f4f6] p-1"
          >
            {(
              [
                { id: 'assets', label: 'Equipment' },
                { id: 'warranty', label: 'Warranties' },
                { id: 'service', label: 'Service History' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeMode === tab.id}
                onClick={() => {
                  setActiveMode(tab.id);
                  if (tab.id === 'warranty' && warrantyTierFilter === 'all') {
                    setWarrantyTierFilter('approaching-expiry');
                  } else if (tab.id === 'assets') {
                    setWarrantyTierFilter('all');
                  }
                }}
                className={
                  activeMode === tab.id
                    ? 'rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-[#111827] shadow-sm whitespace-nowrap'
                    : 'rounded-md px-3 py-1.5 text-xs font-medium text-[#6b7280] hover:text-[#111827] whitespace-nowrap'
                }
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() =>
              onOpenAiWithPrompt(
                'Which customer equipment has warranties expiring within 90 days, repeated service visits, or may need replacement soon?',
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-[#d1d5db] bg-white px-3 py-1.5 text-xs font-medium text-[#374151] transition-colors hover:bg-[#f3f4f6] whitespace-nowrap"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#0f766e]" />
            Ask AI
          </button>
        </div>
      </div>

      {installedLoading && (
        <div className="rounded-lg border border-[#e5e7eb] bg-white px-4 py-3 text-xs text-[#6b7280]">
          Loading equipment records…
        </div>
      )}
      {installedError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {installedError}
        </div>
      )}

      {activeMode !== 'service' && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SearchField
              label="Search equipment"
              value={search}
              onChange={setSearch}
              placeholder="Model, serial number, or customer"
              className="sm:col-span-2"
            />
            <FilterSelect
              label="Warranty"
              value={warrantyTierFilter}
              onChange={setWarrantyTierFilter}
              options={[
                { value: 'all', label: 'All warranties' },
                { value: 'approaching-expiry', label: 'Expiring soon (90 days)' },
                { value: 'expired', label: 'Expired' },
                { value: 'active', label: 'Active' },
                { value: 'missing', label: 'No date' },
              ]}
            />
            <FilterSelect
              label="Category"
              value={categoryFilter}
              onChange={setCategoryFilter}
              options={[
                { value: 'all', label: 'All categories' },
                ...assetCategories.map((category) => ({ value: category, label: category })),
              ]}
            />
          </div>

          {search.trim() && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[#e5e7eb] bg-[#f9fafb] px-3.5 py-2 text-xs text-[#374151]">
              <span>
                Filtered by <strong className="font-semibold text-[#111827]">{search}</strong>
              </span>
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setServiceSearch('');
                }}
                className="font-medium text-[#0f766e] hover:underline whitespace-nowrap"
              >
                Show all
              </button>
            </div>
          )}

          <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#e5e7eb] bg-[#f9fafb] text-[#6b7280]">
                    <th className="px-4 py-3 font-medium">Equipment</th>
                    <th className="px-3 py-3 font-medium">Customer</th>
                    <th className="px-3 py-3 font-medium">Warranty</th>
                    <th className="px-3 py-3 text-right font-medium">Service Visits</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f3f4f6]">
                  {evaluatedAssets.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-6">
                        <EmptyState title="No equipment found">
                          Try clearing your search or changing the warranty filter.
                        </EmptyState>
                      </td>
                    </tr>
                  ) : (
                    assetPage.pageItems.map((asset) => (
                      <tr key={asset.assetId} className="transition-colors hover:bg-[#f9fafb]">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-[#111827]">{asset.model}</div>
                          <div className="mt-0.5 text-[11px] text-[#6b7280]">
                            {[asset.manufacturer, asset.serialNumber ?? 'No serial']
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          {asset.customerId && onOpenCustomer360 ? (
                            <button
                              type="button"
                              onClick={() => onOpenCustomer360(asset.customerId!)}
                              className="inline-flex items-center gap-1 font-medium text-[#0f766e] hover:underline text-left"
                            >
                              <User className="h-3 w-3 shrink-0" />
                              {asset.customerName}
                            </button>
                          ) : (
                            <div className="font-medium text-[#111827]">{asset.customerName}</div>
                          )}
                          <div className="mt-0.5 text-[11px] text-[#6b7280]">{asset.location}</div>
                        </td>
                        <td className="px-3 py-3 tabular-nums">
                          <div className={`font-medium ${warrantyTextColor(asset.warrantyStatus)}`}>
                            {warrantyLabel(asset.warrantyStatus)}
                          </div>
                          <div className="mt-0.5 text-[11px] text-[#6b7280]">
                            {asset.warrantyExpiry ? `Exp ${asset.warrantyExpiry}` : 'No expiry date'}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          <div className="font-medium text-[#111827]">{asset.serviceCount}</div>
                          {asset.repeatService && (
                            <div className="mt-0.5 text-[11px] text-amber-700">Repeat visits</div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedAssetId(asset.assetId)}
                              title="View details & service history"
                              aria-label={`View details for ${asset.model}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#e5e7eb] bg-white text-[#374151] transition-colors hover:bg-[#f3f4f6] hover:text-[#111827]"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            {canDraftOutreach && asset.customerId && (
                              <button
                                type="button"
                                onClick={() =>
                                  setOutreachTarget({
                                    customerId: asset.customerId!,
                                    customerName: asset.customerName,
                                    sku: asset.sku || undefined,
                                    expectedDate: asset.warrantyExpiry || undefined,
                                    contextLabel: `${asset.model} (${asset.serialNumber ?? asset.assetId})`,
                                  })
                                }
                                title="Draft customer message"
                                aria-label={`Draft message for ${asset.customerName}`}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#e5e7eb] bg-white text-[#374151] transition-colors hover:bg-[#f3f4f6] hover:text-[#0f766e]"
                              >
                                <Mail className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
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
              label="devices"
            />
          </div>
        </div>
      )}

      {activeMode === 'service' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row">
            <SearchField
              label="Search service history"
              value={serviceSearch}
              onChange={setServiceSearch}
              placeholder="Customer, serial number, issue, or technician"
              className="flex-1"
            />
            <FilterSelect
              label="Coverage"
              value={serviceClaimFilter}
              onChange={setServiceClaimFilter}
              options={[
                { value: 'all', label: 'All visits' },
                { value: 'Covered Under Warranty', label: 'Under warranty' },
                { value: 'Out of Warranty', label: 'Out of warranty' },
                { value: 'Claim Pending', label: 'Claim pending' },
                { value: 'Resolved', label: 'Resolved' },
              ]}
            />
          </div>

          <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#e5e7eb] bg-[#f9fafb] text-[#6b7280]">
                    <th className="px-4 py-3 font-medium">Date</th>
                    <th className="px-3 py-3 font-medium">Customer &amp; Device</th>
                    <th className="px-3 py-3 font-medium">Issue</th>
                    <th className="px-3 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f3f4f6]">
                  {filteredServiceRecords.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-6">
                        <EmptyState title="No service visits found">
                          Try clearing your search or changing the filter.
                        </EmptyState>
                      </td>
                    </tr>
                  ) : (
                    servicePage.pageItems.map((srv) => (
                      <tr key={srv.id} className="transition-colors hover:bg-[#f9fafb]">
                        <td className="px-4 py-3 tabular-nums whitespace-nowrap">
                          <div className="font-medium text-[#111827]">{srv.serviceDate}</div>
                          <div className="mt-0.5 text-[11px] text-[#6b7280]">
                            {srv.ticketReference || srv.serialNumber}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-medium text-[#111827]">{srv.customerName}</div>
                          <div className="mt-0.5 text-[11px] text-[#6b7280]">
                            {[srv.productModel || srv.serviceTypeName, srv.serialNumber]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </td>
                        <td className="px-3 py-3 max-w-md">
                          <div className="font-medium text-[#111827]">{srv.faultDescription}</div>
                          {srv.diagnosis && (
                            <div className="mt-0.5 text-[11px] text-[#6b7280]">{srv.diagnosis}</div>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <div
                            className={`font-medium ${
                              srv.escalated
                                ? 'text-red-700'
                                : srv.resolutionStatus === 'Resolved'
                                  ? 'text-emerald-700'
                                  : 'text-[#374151]'
                            }`}
                          >
                            {srv.resolutionStatus}
                            {srv.escalated ? ' · Escalated' : ''}
                          </div>
                          <div className="mt-0.5 text-[11px] text-[#6b7280]">
                            {srv.warrantyClaimStatus}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-medium tabular-nums text-[#111827]">
                          {perms.viewCostsAndMargins &&
                          typeof srv.laborCost === 'number' &&
                          typeof srv.serviceCost === 'number'
                            ? `$${(srv.laborCost + srv.serviceCost).toLocaleString()}`
                            : '—'}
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
              label="service visits"
            />
          </div>
        </div>
      )}

      {/* Equipment Detail Modal */}
      {selectedAsset && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setSelectedAssetId(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="equipment-detail-title"
            className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[#e5e7eb] bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#e5e7eb] px-5 py-4">
              <div>
                <h3 id="equipment-detail-title" className="text-base font-semibold text-[#111827]">
                  {selectedAsset.model}
                </h3>
                <p className="mt-0.5 text-xs text-[#6b7280]">
                  {[
                    selectedAsset.manufacturer,
                    selectedAsset.serialNumber ?? 'No serial',
                    selectedAsset.assetTag,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAssetId(null)}
                aria-label="Close"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#6b7280] hover:bg-[#f3f4f6] hover:text-[#111827]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg bg-[#f9fafb] p-3">
                  <dt className="text-[11px] text-[#6b7280]">Customer</dt>
                  <dd className="mt-0.5 text-xs font-semibold text-[#111827]">
                    {selectedAsset.customerName}
                  </dd>
                </div>
                <div className="rounded-lg bg-[#f9fafb] p-3">
                  <dt className="text-[11px] text-[#6b7280]">Location</dt>
                  <dd className="mt-0.5 text-xs font-semibold text-[#111827]">
                    {selectedAsset.location || '—'}
                  </dd>
                </div>
                <div className="rounded-lg bg-[#f9fafb] p-3">
                  <dt className="text-[11px] text-[#6b7280]">Installed</dt>
                  <dd className="mt-0.5 text-xs font-semibold tabular-nums text-[#111827]">
                    {selectedAsset.installationDate ?? '—'}
                  </dd>
                </div>
                <div className="rounded-lg bg-[#f9fafb] p-3">
                  <dt className="text-[11px] text-[#6b7280]">Warranty</dt>
                  <dd
                    className={`mt-0.5 text-xs font-semibold tabular-nums ${warrantyTextColor(
                      selectedAsset.warrantyStatus,
                    )}`}
                  >
                    {warrantyLabel(selectedAsset.warrantyStatus)}
                    {selectedAsset.warrantyExpiry ? ` · ${selectedAsset.warrantyExpiry}` : ''}
                  </dd>
                </div>
              </dl>

              <div>
                <h4 className="mb-2 text-xs font-semibold text-[#111827]">
                  Service History ({selectedAssetServices.length})
                </h4>
                {selectedAssetServices.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-[#d1d5db] px-4 py-5 text-center text-xs text-[#6b7280]">
                    No service visits recorded for this device.
                  </p>
                ) : (
                  <div className="divide-y divide-[#f3f4f6] rounded-lg border border-[#e5e7eb]">
                    {selectedAssetServices.map((srv) => (
                      <div key={srv.id} className="flex items-start justify-between gap-4 px-4 py-3 text-xs">
                        <div>
                          <div className="font-medium text-[#111827]">{srv.faultDescription}</div>
                          <div className="mt-0.5 text-[11px] text-[#6b7280]">
                            {[
                              srv.diagnosis,
                              srv.partsReplaced ? `Parts: ${srv.partsReplaced}` : '',
                              srv.technicianName,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </div>
                        <div className="shrink-0 text-right tabular-nums">
                          <div className="font-medium text-[#111827]">{srv.serviceDate}</div>
                          <div className="mt-0.5 text-[11px] text-[#6b7280]">
                            {perms.viewCostsAndMargins &&
                            typeof srv.laborCost === 'number' &&
                            typeof srv.serviceCost === 'number'
                              ? `$${(srv.laborCost + srv.serviceCost).toLocaleString()}`
                              : srv.warrantyClaimStatus}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#e5e7eb] bg-[#f9fafb] px-5 py-3">
              {selectedAsset.customerId && onOpenCustomer360 && (
                <button
                  type="button"
                  onClick={() => {
                    const id = selectedAsset.customerId!;
                    setSelectedAssetId(null);
                    onOpenCustomer360(id);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#d1d5db] bg-white px-3 py-1.5 text-xs font-medium text-[#374151] hover:bg-[#f3f4f6]"
                >
                  <User className="h-3.5 w-3.5" />
                  View Customer
                </button>
              )}
              {canDraftOutreach && selectedAsset.customerId && (
                <button
                  type="button"
                  onClick={() => {
                    const asset = selectedAsset;
                    setSelectedAssetId(null);
                    setOutreachTarget({
                      customerId: asset.customerId!,
                      customerName: asset.customerName,
                      sku: asset.sku || undefined,
                      expectedDate: asset.warrantyExpiry || undefined,
                      contextLabel: `${asset.model} (${asset.serialNumber ?? asset.assetId})`,
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0f766e] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0d625b]"
                >
                  <Mail className="h-3.5 w-3.5" />
                  Draft Message
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedAssetId(null)}
                className="rounded-md border border-[#d1d5db] bg-white px-3 py-1.5 text-xs font-medium text-[#374151] hover:bg-[#f3f4f6]"
              >
                Close
              </button>
            </div>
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
