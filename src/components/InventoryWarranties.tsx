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
    if (mode === 'terms') return data.inventory.filter(i => within(i.branchId)).map(i => {
      const p = products.get(i.productId);
      const mfrMonths = p?.manufacturerWarrantyMonths ?? p?.warrantyMonths ?? i.manufacturerWarrantyMonths ?? i.warrantyMonths;
      const coMonths = p?.companyWarrantyMonths ?? i.companyWarrantyMonths;
      const statusParts: string[] = [];
      if (mfrMonths == null) statusParts.push('Manufacturer warranty not listed');
      else if (mfrMonths === 0) statusParts.push('No manufacturer warranty');
      else statusParts.push(`Manufacturer: ${formatWarrantyLength(mfrMonths)}`);
      if (coMonths && coMonths > 0) statusParts.push(`Our company: ${formatWarrantyLength(coMonths)}`);
      return { id: i.id, title: p?.name || i.productName || i.sku,
        detail: [i.sku, branches.get(i.branchId) || i.branchId].join(' · '),
        status: statusParts.join('  |  '),
        expires: '',
        tone: mfrMonths == null ? 'neutral' as const : mfrMonths === 0 && !(coMonths && coMonths > 0) ? 'warning' as const : 'info' as const };
    }).filter(r => (r.title + ' ' + r.detail).toLowerCase().includes(term));

    if (!data.viewer || !data.provenance) return [];
    const installed = buildInstalledBaseIntelligence({ ...data, provenance: data.provenance,
      permissions: data.viewer.permissions, attentionDays: 90 });
    return installed.assets.filter(a => within(a.branchId) &&
      (mode === 'equipment' || a.warrantyStatus === mode)).map(a => {
        const expParts: string[] = [];
        if (a.manufacturerWarrantyExpiry) expParts.push(`Manufacturer ends ${a.manufacturerWarrantyExpiry}`);
        if (a.companyWarrantyExpiry) expParts.push(`Company warranty ends ${a.companyWarrantyExpiry}`);
        const statusLabel =
          a.warrantyStatus === 'approaching-expiry'
            ? 'Expiring within 90 days'
            : a.warrantyStatus === 'active'
              ? 'Covered (Active)'
              : a.warrantyStatus === 'expired'
                ? 'Expired'
                : a.warrantyStatus;
        return {
          id: a.assetId, title: a.model || a.sku,
          detail: [a.sku, a.serialNumber, a.assetTag, branches.get(a.branchId)].filter(Boolean).join(' · '),
          expires: expParts.length ? expParts.join(' · ') : (a.warrantyExpiry ? `Ends ${a.warrantyExpiry}` : ''),
          status: statusLabel,
          tone: a.warrantyStatus === 'expired' ? 'danger' as const : a.warrantyStatus === 'active' ? 'success' as const : 'warning' as const,
        };
      }).filter(r => (r.title + ' ' + r.detail).toLowerCase().includes(term));
  }, [data, branch, mode, query]);
  const page = usePaginatedItems<(typeof rows)[number]>(rows, 6);
  return <section className="overflow-hidden rounded-xl border border-line bg-surface">
    <div className="flex flex-wrap items-center gap-3 p-4">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-ink">Warranty Coverage</h2>
        <p className="text-[11px] text-muted">
          {mode === 'terms'
            ? 'How long each stocked product is covered by the manufacturer and by our company.'
            : 'Warranty end dates for equipment already sold to customers.'}
        </p>
      </div>
      <SearchField label="Search warranties" className="min-w-40 flex-1" value={query} onChange={setQuery}
        placeholder={mode === 'terms' ? 'Search product, code or location' : 'Search model, serial number or location'} />
      {data.assets.length > 0 && <select aria-label="Warranty records" value={filter} onChange={e => setFilter(e.target.value)}
        className="rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink">
        <option value="terms">Stocked product warranties</option><option value="equipment">Sold customer warranties</option>
        <option value="active">Covered (Active)</option><option value="approaching-expiry">Expiring in 90 days</option>
        <option value="expired">Expired</option>
      </select>}
    </div>
    {!rows.length && <EmptyState>No matching warranties found.</EmptyState>}
    {page.pageItems.map(r => <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-xs">
      <div><strong className="text-ink">{r.title}</strong><p className="mt-1 text-muted">{r.detail}</p></div>
      <div className="text-right"><StatusBadge tone={r.tone}>{r.status}</StatusBadge>
        {r.expires && <p className="mt-1 text-muted">{r.expires}</p>}</div>
    </div>)}
    {rows.length > 0 && <PaginationControls {...page} onPageChange={page.setPage} label="warranties" />}
  </section>;
}
