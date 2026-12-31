import React, { useMemo, useState } from 'react';
import { buildInstalledBaseIntelligence } from '../engines/pricingAndAssets.ts';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import { EmptyState, PaginationControls, SearchField, StatusBadge } from './ui/WorkspacePrimitives.tsx';

function formatWarrantyLength(months: number): string {
  return `${months} ${months === 1 ? 'month' : 'months'}`;
}

export function InventoryWarranties({ data, branch }: { data: WorkspaceDataset; branch: string }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('terms');
  const mode = data.assets.length ? filter : 'terms';
  const rows = useMemo(() => {
    const within = (id: string) => !branch || branch === 'all' || branch === id;
    const branches = new Map(data.branches.map(b => [b.id, b.city || b.name]));
    const products = new Map(data.products.map(p => [p.id, p]));
    const term = query.toLowerCase().trim();
    if (mode === 'terms') {
      return data.inventory
        .filter(i => within(i.branchId))
        .map(i => {
          const p = products.get(i.productId);
          const mfrMonths = p?.manufacturerWarrantyMonths ?? p?.warrantyMonths ?? i.manufacturerWarrantyMonths ?? i.warrantyMonths;
          const coMonths = p?.companyWarrantyMonths ?? i.companyWarrantyMonths;
          const mfrText = i.manufacturerWarrantyStart && i.manufacturerWarrantyExpiry
            ? `Manufacturer: ${i.manufacturerWarrantyStart} → ${i.manufacturerWarrantyExpiry}`
            : mfrMonths && mfrMonths > 0
              ? `Manufacturer: ${formatWarrantyLength(mfrMonths)} (Start: Unknown / Needs Verification)`
              : 'Manufacturer: None listed';
          const coText = coMonths && coMonths > 0
            ? `Customer Warranty Policy: ${formatWarrantyLength(coMonths)} (Pending Invoice)`
            : 'Customer Warranty: Not Applicable';
          return {
            id: i.id,
            title: p?.name || i.productName || i.sku,
            detail: [i.sku, branches.get(i.branchId) || i.branchId].join(' · '),
            mfrLine: mfrText,
            custLine: coText,
            status: i.manufacturerWarrantyExpiry ? 'Verified start date' : mfrMonths && mfrMonths > 0 ? 'Needs Verification' : 'No Mfr. Warranty',
            tone: i.manufacturerWarrantyExpiry ? 'success' as const : mfrMonths && mfrMonths > 0 ? 'warning' as const : 'neutral' as const,
          };
        })
        .filter(r => (r.title + ' ' + r.detail).toLowerCase().includes(term));
    }

    if (!data.viewer || !data.provenance) return [];
    const installed = buildInstalledBaseIntelligence({
      ...data,
      provenance: data.provenance,
      permissions: data.viewer.permissions,
      attentionDays: 90,
    });
    return installed.assets
      .filter(a => within(a.branchId) && (mode === 'equipment' || a.warrantyStatus === mode))
      .map(a => {
        const mfrLine =
          a.manufacturerWarrantyStart && a.manufacturerWarrantyExpiry
            ? `Manufacturer (original unit): ${a.manufacturerWarrantyStart} → ${a.manufacturerWarrantyExpiry} (${a.manufacturerWarrantyStatus})`
            : 'Manufacturer (original unit): Unknown / Needs Verification';
        const custStatus = a.customerWarrantyStatus || 'Pending Invoice';
        const custLine =
          custStatus === 'Active' || custStatus === 'Expired'
            ? `Customer Warranty (invoice ${a.invoiceNumber || a.invoiceDate || 'issued'}): ${a.companyWarrantyStart || '—'} → ${a.companyWarrantyExpiry || '—'} (${custStatus})`
            : `Customer Warranty: ${custStatus}`;
        const statusLabel =
          custStatus === 'Pending Invoice'
            ? 'Pending Invoice'
            : a.warrantyStatus === 'approaching-expiry'
              ? 'Expiring within 90 days'
              : a.warrantyStatus === 'active'
                ? 'Active'
                : a.warrantyStatus === 'expired'
                  ? 'Expired'
                  : 'Needs Verification';
        return {
          id: a.assetId,
          title: a.model || a.sku,
          detail: [a.sku, a.serialNumber, a.customerName, branches.get(a.branchId)].filter(Boolean).join(' · '),
          mfrLine,
          custLine,
          status: statusLabel,
          tone:
            custStatus === 'Pending Invoice'
              ? 'warning' as const
              : a.warrantyStatus === 'expired'
                ? 'danger' as const
                : a.warrantyStatus === 'active'
                  ? 'success' as const
                  : 'warning' as const,
        };
      })
      .filter(r => (r.title + ' ' + r.detail).toLowerCase().includes(term));
  }, [data, branch, mode, query]);

  const page = usePaginatedItems<(typeof rows)[number]>(rows, 6);
  return (
    <section className="overflow-hidden rounded-xl border border-line bg-surface">
      <div className="flex flex-wrap items-center gap-3 p-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-ink">Manufacturer vs Customer Warranties</h2>
          <p className="text-[11px] text-muted">
            Manufacturer warranty follows the original physical unit/receipt date (never restarts on sale). Customer warranty starts only on the issued invoice date.
          </p>
        </div>
        <SearchField
          label="Search warranties"
          className="min-w-40 flex-1"
          value={query}
          onChange={setQuery}
          placeholder={mode === 'terms' ? 'Search product, code or location' : 'Search model, serial number or customer'}
        />
        {data.assets.length > 0 && (
          <select
            aria-label="Warranty records"
            value={filter}
            onChange={e => setFilter(e.target.value)}
            className="rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink"
          >
            <option value="terms">Stocked units (Manufacturer)</option>
            <option value="equipment">Sold units (Both Warranties)</option>
            <option value="active">Active</option>
            <option value="approaching-expiry">Expiring in 90 days</option>
            <option value="expired">Expired</option>
          </select>
        )}
      </div>
      {!rows.length && <EmptyState>No matching warranties found.</EmptyState>}
      {page.pageItems.map(r => (
        <div key={r.id} className="flex flex-wrap items-start justify-between gap-3 border-t border-line px-4 py-3 text-xs">
          <div className="space-y-1">
            <strong className="text-ink">{r.title}</strong>
            <p className="text-muted">{r.detail}</p>
            <div className="grid gap-1 text-[11px] sm:grid-cols-2 sm:gap-4">
              <span className="text-copy">{r.mfrLine}</span>
              <span className="font-medium text-brand-dark">{r.custLine}</span>
            </div>
          </div>
          <StatusBadge tone={r.tone}>{r.status}</StatusBadge>
        </div>
      ))}
      {rows.length > 0 && <PaginationControls {...page} onPageChange={page.setPage} label="warranties" />}
    </section>
  );
}
