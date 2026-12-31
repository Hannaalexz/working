import React, { useCallback, useEffect, useState } from 'react';
import { History, QrCode, RefreshCw } from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import type {
  InventoryImportBatchRecord,
  InventoryMovementRecord,
  InventorySerialUnit,
} from '../types/enterprise.ts';
import { EmptyState, StatusBadge } from './ui/WorkspacePrimitives.tsx';

export const InventoryMovementsPanel: React.FC<{ branchFilter: string }> = ({ branchFilter }) => {
  const [subView, setSubView] = useState<'movements' | 'serials' | 'batches'>('movements');
  const [movements, setMovements] = useState<InventoryMovementRecord[]>([]);
  const [serials, setSerials] = useState<InventorySerialUnit[]>([]);
  const [batches, setBatches] = useState<InventoryImportBatchRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const q = branchFilter && branchFilter !== 'all' ? `?branchId=${encodeURIComponent(branchFilter)}` : '';
      const [mRes, sRes, bRes] = await Promise.all([
        apiRequestJson<{ movements: InventoryMovementRecord[] }>(`/api/catalog/inventory/movements${q}`, { method: 'GET' }),
        apiRequestJson<{ serials: InventorySerialUnit[] }>(`/api/catalog/inventory/serials${q}`, { method: 'GET' }),
        apiRequestJson<{ batches: InventoryImportBatchRecord[] }>('/api/catalog/inventory/batches', { method: 'GET' }),
      ]);
      setMovements(mRes.movements ?? []);
      setSerials(sRes.serials ?? []);
      setBatches(bRes.batches ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load stock history.');
    } finally {
      setLoading(false);
    }
  }, [branchFilter]);

  useEffect(() => { void load(); }, [load]);

  return (
    <section className="overflow-hidden rounded-xl border border-line bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            { id: 'movements', label: `Stock Movements (${movements.length})`, icon: History },
            { id: 'serials', label: `Serial Units (${serials.length})`, icon: QrCode },
            { id: 'batches', label: `Import Batches (${batches.length})`, icon: History },
          ] as const).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubView(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  subView === tab.id ? 'bg-brand text-white' : 'border border-edge bg-wash text-copy hover:bg-mist'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void load()}
          className="inline-flex items-center gap-1 rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-medium text-copy hover:bg-mist"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && <p className="p-4 text-xs text-danger">{error}</p>}

      {subView === 'movements' && (
        movements.length === 0 ? (
          <EmptyState>No stock movements recorded yet. Use <strong>Import Stock</strong> or <strong>Update stock</strong> to create an auditable history.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead className="bg-wash text-muted">
                <tr>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-3 py-2.5">SKU / Product</th>
                  <th className="px-3 py-2.5">Type</th>
                  <th className="px-3 py-2.5 text-right">Before → After</th>
                  <th className="px-3 py-2.5 text-right">Delta</th>
                  <th className="px-3 py-2.5">Reference / Reason</th>
                  <th className="px-3 py-2.5">By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {movements.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-2.5 tabular-nums text-muted">{m.transactionDate}</td>
                    <td className="px-3 py-2.5">
                      <div className="font-mono text-[11px] font-semibold text-ink">{m.sku}</div>
                      <div className="text-[11px] text-muted">{m.productName || ''}</div>
                    </td>
                    <td className="px-3 py-2.5"><StatusBadge tone={m.qtyDelta < 0 ? 'warning' : 'info'}>{m.movementType}</StatusBadge></td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-copy">{m.qtyBefore} → <strong className="text-ink">{m.qtyAfter}</strong></td>
                    <td className={`px-3 py-2.5 text-right font-semibold tabular-nums ${m.qtyDelta < 0 ? 'text-danger' : 'text-success-dark'}`}>{m.qtyDelta >= 0 ? `+${m.qtyDelta}` : m.qtyDelta}</td>
                    <td className="px-3 py-2.5 text-copy">{m.stockReference ? `${m.stockReference} · ` : ''}{m.reason}</td>
                    <td className="px-3 py-2.5 text-[11px] text-muted">{m.actorEmail || m.actorUid}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {subView === 'serials' && (
        serials.length === 0 ? (
          <EmptyState>No serial-numbered units registered yet. Import serialized stock via <strong>Import Stock</strong>.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead className="bg-wash text-muted">
                <tr>
                  <th className="px-4 py-2.5">Serial Number</th>
                  <th className="px-3 py-2.5">SKU / Product</th>
                  <th className="px-3 py-2.5">Branch / Location</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Manufacturer Warranty (Original Unit)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {serials.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-2.5 font-mono font-semibold text-ink">{u.serialNumber}</td>
                    <td className="px-3 py-2.5">
                      <div className="font-mono text-[11px] text-ink">{u.sku}</div>
                      <div className="text-[11px] text-muted">{u.productName || ''}</div>
                    </td>
                    <td className="px-3 py-2.5 text-copy">{u.branchId}{u.warehouseLocation ? ` · ${u.warehouseLocation}` : ''}</td>
                    <td className="px-3 py-2.5">
                      <StatusBadge tone={u.status === 'in-stock' ? 'success' : u.status === 'sold' ? 'info' : 'warning'}>{u.status}</StatusBadge>
                    </td>
                    <td className="px-3 py-2.5 text-[11px] text-copy">
                      {u.manufacturerWarrantyStart && u.manufacturerWarrantyExpiry
                        ? `${u.manufacturerWarrantyStart} → ${u.manufacturerWarrantyExpiry}`
                        : 'Unknown / Needs Verification'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {subView === 'batches' && (
        batches.length === 0 ? (
          <EmptyState>No stock import batches recorded yet.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="bg-wash text-muted">
                <tr>
                  <th className="px-4 py-2.5">Batch ID</th>
                  <th className="px-3 py-2.5">Mode</th>
                  <th className="px-3 py-2.5">File / Ref</th>
                  <th className="px-3 py-2.5 text-right">Applied / Failed</th>
                  <th className="px-3 py-2.5">Imported By</th>
                  <th className="px-3 py-2.5">When</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {batches.map((b) => (
                  <tr key={b.id}>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-ink">{b.id}</td>
                    <td className="px-3 py-2.5"><StatusBadge tone="info">{b.importMode}</StatusBadge></td>
                    <td className="px-3 py-2.5 text-copy">{b.sourceFilename}{b.referenceCode ? ` · ${b.referenceCode}` : ''}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums"><strong className="text-success-dark">{b.appliedCount}</strong> / {b.failedCount}</td>
                    <td className="px-3 py-2.5 text-[11px] text-muted">{b.importedByEmail || b.importedByUid}</td>
                    <td className="px-3 py-2.5 tabular-nums text-[11px] text-muted">{b.createdAt.slice(0, 16).replace('T', ' ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </section>
  );
};
