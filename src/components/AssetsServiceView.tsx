import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Eye,
  Mail,
  Plus,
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
import { DemoInvoicesPanel } from './DemoInvoicesPanel.tsx';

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

function warrantyLabel(status: InstalledAssetIntelligence['companyWarrantyStatus']): string {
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
    case 'pending-invoice':
      return 'Pending Invoice';
    case 'none':
      return 'Not included';
    default:
      return 'Unknown';
  }
}

function warrantyTextColor(status: InstalledAssetIntelligence['companyWarrantyStatus']): string {
  switch (status) {
    case 'active':
      return 'text-success-dark';
    case 'approaching-expiry':
    case 'pending-invoice':
      return 'text-warning';
    case 'expired':
    case 'invalid':
      return 'text-danger';
    default:
      return 'text-muted';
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
  onRefreshData,
  onOpenAiWithPrompt,
}) => {
  const [activeMode, setActiveMode] = useState<'assets' | 'warranty' | 'service' | 'invoices'>(mode);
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
  const [reloadKey, setReloadKey] = useState(0);

  // Record Warranty modal state
  const [showAddWarranty, setShowAddWarranty] = useState(false);
  const [formProductId, setFormProductId] = useState('');
  const [formCustomModel, setFormCustomModel] = useState('');
  const [formCustomerId, setFormCustomerId] = useState('');
  const [formCustomCustomer, setFormCustomCustomer] = useState('');
  const [formSerial, setFormSerial] = useState('');
  const [formPurchaseDate, setFormPurchaseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [formWarrantyMonths, setFormWarrantyMonths] = useState('12');
  const [formIncludeCompanyWarranty, setFormIncludeCompanyWarranty] = useState(false);
  const [formCompanyWarrantyMonths, setFormCompanyWarrantyMonths] = useState('12');
  const [formBranchId, setFormBranchId] = useState('');
  const [formLocation, setFormLocation] = useState('');
  const [formSaving, setFormSaving] = useState(false);
  const [formError, setFormError] = useState('');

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
  }, [branchFilter, reloadKey]);

  const computeExpiry = (baseDate: string, rawMonths: string) => {
    const months = Number(rawMonths);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(baseDate) || !Number.isInteger(months) || months < 0 || months > 600) {
      return '';
    }
    const d = new Date(`${baseDate}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return '';
    d.setUTCMonth(d.getUTCMonth() + months);
    return d.toISOString().slice(0, 10);
  };

  const computedExpiryPreview = useMemo(
    () => computeExpiry(formPurchaseDate, formWarrantyMonths),
    [formPurchaseDate, formWarrantyMonths],
  );
  const computedCompanyExpiryPreview = useMemo(
    () => (formIncludeCompanyWarranty ? computeExpiry(formPurchaseDate, formCompanyWarrantyMonths) : ''),
    [formIncludeCompanyWarranty, formPurchaseDate, formCompanyWarrantyMonths],
  );

  const openAddWarrantyModal = () => {
    const defaultBranch =
      branchFilter && branchFilter !== 'all' && branchFilter !== 'ALL'
        ? branchFilter
        : data.branches[0]?.id || '';
    const firstProduct = data.products[0];
    setFormProductId(firstProduct?.id || '');
    setFormCustomModel('');
    setFormCustomerId(data.customers[0]?.id || '');
    setFormCustomCustomer('');
    setFormSerial('');
    setFormPurchaseDate(new Date().toISOString().slice(0, 10));
    const mfrDefault = firstProduct?.manufacturerWarrantyMonths ?? firstProduct?.warrantyMonths;
    setFormWarrantyMonths(typeof mfrDefault === 'number' ? String(mfrDefault) : '12');
    const coDefault = firstProduct?.companyWarrantyMonths;
    setFormIncludeCompanyWarranty(Boolean(coDefault && coDefault > 0));
    setFormCompanyWarrantyMonths(coDefault && coDefault > 0 ? String(coDefault) : '12');
    setFormBranchId(defaultBranch);
    setFormLocation('');
    setFormError('');
    setShowAddWarranty(true);
  };

  const handleProductChange = (productId: string) => {
    setFormProductId(productId);
    const matched = data.products.find((p) => p.id === productId);
    if (matched) {
      const mfrDefault = matched.manufacturerWarrantyMonths ?? matched.warrantyMonths;
      if (typeof mfrDefault === 'number') {
        setFormWarrantyMonths(String(mfrDefault));
      }
      if (matched.companyWarrantyMonths && matched.companyWarrantyMonths > 0) {
        setFormIncludeCompanyWarranty(true);
        setFormCompanyWarrantyMonths(String(matched.companyWarrantyMonths));
      } else {
        setFormIncludeCompanyWarranty(false);
      }
    }
  };

  const handleSaveWarranty = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormSaving(true);
    setFormError('');
    const mfrMonths = Number(formWarrantyMonths);
    const coMonths = formIncludeCompanyWarranty ? Number(formCompanyWarrantyMonths) : 0;
    try {
      await apiRequestJson('/api/catalog/warranties', {
        method: 'POST',
        body: JSON.stringify({
          productId: formProductId !== '__custom__' ? formProductId : undefined,
          model: formProductId === '__custom__' ? formCustomModel.trim() : undefined,
          customerId: formCustomerId !== '__custom__' ? formCustomerId : undefined,
          customerName: formCustomerId === '__custom__' ? formCustomCustomer.trim() : undefined,
          serialNumber: formSerial.trim(),
          purchaseDate: formPurchaseDate,
          warrantyMonths: mfrMonths,
          manufacturerWarrantyMonths: mfrMonths,
          ...(formIncludeCompanyWarranty && coMonths > 0
            ? { companyWarrantyMonths: coMonths }
            : {}),
          branchId: formBranchId || data.branches[0]?.id || '',
          location: formLocation.trim() || 'Customer site',
        }),
      });
      setShowAddWarranty(false);
      await onRefreshData();
      setReloadKey((k) => k + 1);
      window.dispatchEvent(new CustomEvent('amu:notifications-updated'));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save warranty.');
    } finally {
      setFormSaving(false);
    }
  };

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
              className="mb-1.5 inline-flex items-center gap-1 text-xs font-medium text-muted transition-colors hover:text-ink"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Customers
            </button>
          )}
          <h2 className="text-xl font-semibold tracking-tight text-ink">
            Warranties &amp; Service
          </h2>
          <p className="mt-0.5 text-sm text-muted">
            Sold items under warranty, expiry dates, and past repairs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Warranties & Service views"
            className="inline-flex items-center gap-1 rounded-lg bg-mist p-1"
          >
            {(
              [
                { id: 'assets', label: 'All Warranties' },
                { id: 'warranty', label: 'Expiring Soon' },
                { id: 'invoices', label: 'Demo Invoices' },
                { id: 'service', label: 'Repair History' },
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
                    ? 'rounded-md bg-surface px-3 py-1.5 text-xs font-semibold text-ink shadow-sm whitespace-nowrap'
                    : 'rounded-md px-3 py-1.5 text-xs font-medium text-muted hover:text-ink whitespace-nowrap'
                }
              >
                {tab.label}
              </button>
            ))}
          </div>

          {perms.manageAssetsAndService && (
            <button
              type="button"
              onClick={openAddWarrantyModal}
              className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-brand-dark whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Record Warranty
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              onOpenAiWithPrompt(
                'Which sold products have warranties expiring within 90 days, repeated repair visits, or may need replacement soon?',
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-copy transition-colors hover:bg-mist whitespace-nowrap"
          >
            <Sparkles className="h-3.5 w-3.5 text-brand" />
            Ask AI
          </button>
        </div>
      </div>

      {installedLoading && (
        <div className="rounded-lg border border-line bg-surface px-4 py-3 text-xs text-muted">
          Loading equipment records…
        </div>
      )}
      {installedError && (
        <div className="rounded-lg border border-danger/25 bg-danger-soft px-4 py-3 text-xs text-danger">
          {installedError}
        </div>
      )}

      {activeMode === 'invoices' && (
        <DemoInvoicesPanel
          data={data}
          branchFilter={branchFilter}
          canManage={Boolean(perms.manageAssetsAndService)}
          onRefreshData={async () => {
            await onRefreshData();
            setReloadKey((k) => k + 1);
          }}
          onOpenCustomer360={onOpenCustomer360}
        />
      )}

      {(activeMode === 'assets' || activeMode === 'warranty') && (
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
            <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-wash px-3.5 py-2 text-xs text-copy">
              <span>
                Filtered by <strong className="font-semibold text-ink">{search}</strong>
              </span>
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setServiceSearch('');
                }}
                className="font-medium text-brand hover:underline whitespace-nowrap"
              >
                Show all
              </button>
            </div>
          )}

          <div className="overflow-hidden rounded-xl border border-line bg-surface">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-line bg-wash text-muted">
                    <th className="px-4 py-3 font-medium">Equipment</th>
                    <th className="px-3 py-3 font-medium">Customer</th>
                    <th className="px-3 py-3 font-medium">Warranty</th>
                    <th className="px-3 py-3 text-right font-medium">Service Visits</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-mist">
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
                      <tr key={asset.assetId} className="transition-colors hover:bg-wash">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-ink">{asset.model}</div>
                          <div className="mt-0.5 text-[11px] text-muted">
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
                              className="inline-flex items-center gap-1 font-medium text-brand hover:underline text-left"
                            >
                              <User className="h-3 w-3 shrink-0" />
                              {asset.customerName}
                            </button>
                          ) : (
                            <div className="font-medium text-ink">{asset.customerName}</div>
                          )}
                          <div className="mt-0.5 text-[11px] text-muted">{asset.location}</div>
                        </td>
                        <td className="px-3 py-3 tabular-nums">
                          <div className={`font-medium ${warrantyTextColor(asset.manufacturerWarrantyStatus)}`}>
                            Mfr: {warrantyLabel(asset.manufacturerWarrantyStatus)}
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted">
                            {asset.manufacturerWarrantyExpiry
                              ? `Exp ${asset.manufacturerWarrantyExpiry}`
                              : asset.warrantyExpiry
                                ? `Exp ${asset.warrantyExpiry}`
                                : 'No expiry date'}
                          </div>
                          {asset.companyWarrantyStatus !== 'none' && (
                            <div className={`mt-1 text-[11px] font-medium ${warrantyTextColor(asset.companyWarrantyStatus)}`}>
                              Company: {warrantyLabel(asset.companyWarrantyStatus)}
                              {asset.companyWarrantyExpiry ? ` · ${asset.companyWarrantyExpiry}` : ''}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          <div className="font-medium text-ink">{asset.serviceCount}</div>
                          {asset.repeatService && (
                            <div className="mt-0.5 text-[11px] text-warning">Repeat visits</div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedAssetId(asset.assetId)}
                              title="View details & service history"
                              aria-label={`View details for ${asset.model}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-surface text-copy transition-colors hover:bg-mist hover:text-ink"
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
                                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-surface text-copy transition-colors hover:bg-mist hover:text-brand"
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

          <div className="overflow-hidden rounded-xl border border-line bg-surface">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-line bg-wash text-muted">
                    <th className="px-4 py-3 font-medium">Date</th>
                    <th className="px-3 py-3 font-medium">Customer &amp; Device</th>
                    <th className="px-3 py-3 font-medium">Issue</th>
                    <th className="px-3 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-mist">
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
                      <tr key={srv.id} className="transition-colors hover:bg-wash">
                        <td className="px-4 py-3 tabular-nums whitespace-nowrap">
                          <div className="font-medium text-ink">{srv.serviceDate}</div>
                          <div className="mt-0.5 text-[11px] text-muted">
                            {srv.ticketReference || srv.serialNumber}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-medium text-ink">{srv.customerName}</div>
                          <div className="mt-0.5 text-[11px] text-muted">
                            {[srv.productModel || srv.serviceTypeName, srv.serialNumber]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </td>
                        <td className="px-3 py-3 max-w-md">
                          <div className="font-medium text-ink">{srv.faultDescription}</div>
                          {srv.diagnosis && (
                            <div className="mt-0.5 text-[11px] text-muted">{srv.diagnosis}</div>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <div
                            className={`font-medium ${
                              srv.escalated
                                ? 'text-danger'
                                : srv.resolutionStatus === 'Resolved'
                                  ? 'text-success-dark'
                                  : 'text-copy'
                            }`}
                          >
                            {srv.resolutionStatus}
                            {srv.escalated ? ' · Escalated' : ''}
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted">
                            {srv.warrantyClaimStatus}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-medium tabular-nums text-ink">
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
          className="amu-overlay fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={() => setSelectedAssetId(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="equipment-detail-title"
            className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-line bg-wash px-6 py-4">
              <div>
                <h3 id="equipment-detail-title" className="text-base font-semibold text-ink">
                  {selectedAsset.model}
                </h3>
                <p className="mt-0.5 text-xs text-muted">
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
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-mist hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <div className="rounded-lg bg-wash p-3">
                  <dt className="text-[11px] text-muted">Customer</dt>
                  <dd className="mt-0.5 text-xs font-semibold text-ink">
                    {selectedAsset.customerName}
                  </dd>
                </div>
                <div className="rounded-lg bg-wash p-3">
                  <dt className="text-[11px] text-muted">Location</dt>
                  <dd className="mt-0.5 text-xs font-semibold text-ink">
                    {selectedAsset.location || '—'}
                  </dd>
                </div>
                <div className="rounded-lg bg-wash p-3">
                  <dt className="text-[11px] text-muted">Installed</dt>
                  <dd className="mt-0.5 text-xs font-semibold tabular-nums text-ink">
                    {selectedAsset.installationDate ?? '—'}
                  </dd>
                </div>
                <div className="rounded-lg bg-wash p-3">
                  <dt className="text-[11px] text-muted">Manufacturer Warranty</dt>
                  <dd
                    className={`mt-0.5 text-xs font-semibold tabular-nums ${warrantyTextColor(
                      selectedAsset.manufacturerWarrantyStatus,
                    )}`}
                  >
                    {warrantyLabel(selectedAsset.manufacturerWarrantyStatus)}
                    {selectedAsset.manufacturerWarrantyExpiry ? ` · ${selectedAsset.manufacturerWarrantyExpiry}` : ''}
                  </dd>
                </div>
                <div className="rounded-lg bg-wash p-3">
                  <dt className="text-[11px] text-muted">Company Warranty</dt>
                  <dd
                    className={`mt-0.5 text-xs font-semibold tabular-nums ${
                      selectedAsset.companyWarrantyStatus === 'none'
                        ? 'text-muted'
                        : warrantyTextColor(selectedAsset.companyWarrantyStatus)
                    }`}
                  >
                    {selectedAsset.companyWarrantyStatus === 'none'
                      ? 'Not included'
                      : `${warrantyLabel(selectedAsset.companyWarrantyStatus)}${
                          selectedAsset.companyWarrantyExpiry ? ` · ${selectedAsset.companyWarrantyExpiry}` : ''
                        }`}
                  </dd>
                </div>
              </dl>

              <div>
                <h4 className="mb-2 text-xs font-semibold text-ink">
                  Service History ({selectedAssetServices.length})
                </h4>
                {selectedAssetServices.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-edge px-4 py-5 text-center text-xs text-muted">
                    No service visits recorded for this device.
                  </p>
                ) : (
                  <div className="divide-y divide-mist rounded-lg border border-line">
                    {selectedAssetServices.map((srv) => (
                      <div key={srv.id} className="flex items-start justify-between gap-4 px-4 py-3 text-xs">
                        <div>
                          <div className="font-medium text-ink">{srv.faultDescription}</div>
                          <div className="mt-0.5 text-[11px] text-muted">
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
                          <div className="font-medium text-ink">{srv.serviceDate}</div>
                          <div className="mt-0.5 text-[11px] text-muted">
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

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-wash px-5 py-3">
              {selectedAsset.customerId && onOpenCustomer360 && (
                <button
                  type="button"
                  onClick={() => {
                    const id = selectedAsset.customerId!;
                    setSelectedAssetId(null);
                    onOpenCustomer360(id);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-copy hover:bg-mist"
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
                  className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
                >
                  <Mail className="h-3.5 w-3.5" />
                  Draft Message
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedAssetId(null)}
                className="rounded-md border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-copy hover:bg-mist"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {showAddWarranty && (
        <div
          className="amu-overlay fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={() => setShowAddWarranty(false)}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="record-warranty-title"
            onSubmit={handleSaveWarranty}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div>
                <h3 id="record-warranty-title" className="text-base font-semibold text-ink">
                  Record Sold Warranty
                </h3>
                <p className="mt-0.5 text-xs text-muted">
                  Track manufacturer (OEM) warranty and an optional company warranty.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddWarranty(false)}
                aria-label="Close"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-mist hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4 text-xs">
              {formError && (
                <div className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-danger">
                  {formError}
                </div>
              )}

              <label className="block space-y-1 font-medium text-copy">
                Sold Product *
                <select
                  value={formProductId}
                  onChange={(e) => handleProductChange(e.target.value)}
                  className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                >
                  {data.products.map((p) => {
                    const mfr = p.manufacturerWarrantyMonths ?? p.warrantyMonths;
                    const co = p.companyWarrantyMonths;
                    return (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.sku})
                        {typeof mfr === 'number' ? ` · Mfr ${mfr} mo` : ''}
                        {co && co > 0 ? ` · Co ${co} mo` : ''}
                      </option>
                    );
                  })}
                  <option value="__custom__">Other product (type name)</option>
                </select>
              </label>

              {formProductId === '__custom__' && (
                <label className="block space-y-1 font-medium text-copy">
                  Product Name *
                  <input
                    type="text"
                    required
                    value={formCustomModel}
                    onChange={(e) => setFormCustomModel(e.target.value)}
                    placeholder="e.g. HP LaserJet Pro M404"
                    className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                  />
                </label>
              )}

              <label className="block space-y-1 font-medium text-copy">
                Customer *
                <select
                  value={formCustomerId}
                  onChange={(e) => setFormCustomerId(e.target.value)}
                  className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                >
                  {data.customers.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                  <option value="__custom__">Other customer (type name)</option>
                </select>
              </label>

              {formCustomerId === '__custom__' && (
                <label className="block space-y-1 font-medium text-copy">
                  Customer Name *
                  <input
                    type="text"
                    required
                    value={formCustomCustomer}
                    onChange={(e) => setFormCustomCustomer(e.target.value)}
                    placeholder="e.g. Rift Valley Clinic"
                    className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                  />
                </label>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1 font-medium text-copy">
                  Serial Number *
                  <input
                    type="text"
                    required
                    value={formSerial}
                    onChange={(e) => setFormSerial(e.target.value)}
                    placeholder="e.g. SN-2026-00412"
                    className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                  />
                </label>

                <label className="block space-y-1 font-medium text-copy">
                  Branch *
                  <select
                    value={formBranchId}
                    onChange={(e) => setFormBranchId(e.target.value)}
                    className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                  >
                    {data.branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name.replace(/^AMU Demo\s*[—–-]\s*/i, '')}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1 font-medium text-copy">
                  Purchase / Delivery Date *
                  <input
                    type="date"
                    required
                    value={formPurchaseDate}
                    onChange={(e) => setFormPurchaseDate(e.target.value)}
                    className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                  />
                </label>

                <label className="block space-y-1 font-medium text-copy">
                  Manufacturer Warranty (months) *
                  <input
                    type="number"
                    required
                    min={0}
                    max={600}
                    value={formWarrantyMonths}
                    onChange={(e) => setFormWarrantyMonths(e.target.value)}
                    placeholder="Dell, HP, Oracle, etc."
                    className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink tabular-nums"
                  />
                </label>
              </div>

              <div className="space-y-2 rounded-lg border border-line bg-wash p-3">
                <label className="flex items-center gap-2 font-medium text-ink">
                  <input
                    type="checkbox"
                    checked={formIncludeCompanyWarranty}
                    onChange={(e) => setFormIncludeCompanyWarranty(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-edge text-brand"
                  />
                  Include company warranty (optional)
                </label>
                {formIncludeCompanyWarranty && (
                  <label className="block space-y-1 font-medium text-copy">
                    Company Warranty (months)
                    <input
                      type="number"
                      min={1}
                      max={600}
                      value={formCompanyWarrantyMonths}
                      onChange={(e) => setFormCompanyWarrantyMonths(e.target.value)}
                      className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink tabular-nums"
                    />
                  </label>
                )}
              </div>

              {(computedExpiryPreview || computedCompanyExpiryPreview) && (
                <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg bg-wash px-3.5 py-2 text-xs text-copy">
                  {computedExpiryPreview && (
                    <span>
                      Manufacturer expires:{' '}
                      <strong className="font-semibold tabular-nums text-ink">{computedExpiryPreview}</strong>
                    </span>
                  )}
                  {computedCompanyExpiryPreview && (
                    <span>
                      Company expires:{' '}
                      <strong className="font-semibold tabular-nums text-ink">{computedCompanyExpiryPreview}</strong>
                    </span>
                  )}
                </div>
              )}

              <label className="block space-y-1 font-medium text-copy">
                Site / Location (optional)
                <input
                  type="text"
                  value={formLocation}
                  onChange={(e) => setFormLocation(e.target.value)}
                  placeholder="e.g. Addis Ababa Head Office, Floor 3"
                  className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                />
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-line bg-wash px-5 py-3">
              <button
                type="button"
                onClick={() => setShowAddWarranty(false)}
                className="rounded-md border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-copy hover:bg-mist"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={formSaving}
                className="rounded-md bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
              >
                {formSaving ? 'Saving…' : 'Save Warranty'}
              </button>
            </div>
          </form>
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
