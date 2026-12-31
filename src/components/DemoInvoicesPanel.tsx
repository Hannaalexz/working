import React, { useCallback, useEffect, useState } from 'react';
import { FileText, Plus, Receipt, ShieldCheck, Trash2, X } from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import type { InventorySerialUnit } from '../types/enterprise.ts';
import { EmptyState, StatusBadge } from './ui/WorkspacePrimitives.tsx';
import { toast } from './ui/ToastProvider.tsx';

interface DemoInvoiceLineRecord {
  id: string;
  productId: string;
  sku: string;
  brand: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  serialNumber: string;
  serialNumbers?: string[];
  manufacturerWarrantyMonths: number;
  manufacturerWarrantyStart?: string;
  manufacturerWarrantyExpiry?: string;
  manufacturerWarrantyStatus?: string;
  companyWarrantyMonths: number;
  companyWarrantyStart?: string;
  companyWarrantyExpiry?: string;
  customerWarrantyStatus?: string;
  warrantyAssetId: string;
}

interface DemoInvoiceRecord {
  id: string;
  invoiceNumber: string;
  quotationDraftId?: string;
  isDemo: true;
  status?: string;
  customerId: string;
  customerName: string;
  branchId: string;
  invoiceDate: string;
  location: string;
  notes?: string;
  totalAmount: number;
  lines: DemoInvoiceLineRecord[];
  createdByUid: string;
  createdAt: string;
}

interface DraftLine {
  key: string;
  productId: string;
  quantity: string;
  serialNumber: string;
  manufacturerWarrantyStart: string;
  manufacturerWarrantyMonths: string;
  companyWarrantyMonths: string;
}

interface DemoInvoicesPanelProps {
  data: WorkspaceDataset;
  branchFilter: string;
  canManage: boolean;
  onRefreshData: () => Promise<void>;
  onOpenCustomer360?: (customerId: string) => void;
}

function addMonthsLabel(dateIso: string, months: number): string {
  if (!dateIso || !months || months <= 0) return '—';
  const dt = new Date(`${dateIso}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return '—';
  dt.setUTCMonth(dt.getUTCMonth() + months);
  return dt.toISOString().slice(0, 10);
}

function makeDraftLine(productId: string, mfrMonths: number, coMonths = 12): DraftLine {
  return {
    key: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    productId,
    quantity: '1',
    serialNumber: '',
    manufacturerWarrantyStart: '',
    manufacturerWarrantyMonths: String(mfrMonths),
    companyWarrantyMonths: String(coMonths),
  };
}

export const DemoInvoicesPanel: React.FC<DemoInvoicesPanelProps> = ({
  data,
  branchFilter,
  canManage,
  onRefreshData,
  onOpenCustomer360,
}) => {
  const [invoices, setInvoices] = useState<DemoInvoiceRecord[]>([]);
  const [availableSerials, setAvailableSerials] = useState<InventorySerialUnit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showBuilder, setShowBuilder] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [customerId, setCustomerId] = useState('');
  const [customCustomer, setCustomCustomer] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [branchId, setBranchId] = useState('');
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const loadInvoices = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [invRes, serRes] = await Promise.all([
        apiRequestJson<{ invoices?: DemoInvoiceRecord[] }>('/api/catalog/demo-invoices', { method: 'GET' }),
        apiRequestJson<{ serials?: InventorySerialUnit[] }>('/api/catalog/inventory/serials?status=in-stock', { method: 'GET' }).catch(() => ({ serials: [] })),
      ]);
      setInvoices(Array.isArray(invRes.invoices) ? invRes.invoices : []);
      setAvailableSerials(Array.isArray(serRes.serials) ? serRes.serials : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load demo invoices.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInvoices();
  }, [loadInvoices]);

  const openBuilder = () => {
    const firstCustomer = data.customers[0];
    const firstProduct = data.products[0];
    const defaultBranch =
      branchFilter && branchFilter.toLowerCase() !== 'all'
        ? branchFilter
        : data.branches[0]?.id || '';
    setCustomerId(firstCustomer?.id || '__custom__');
    setCustomCustomer('');
    setInvoiceDate(new Date().toISOString().slice(0, 10));
    setBranchId(defaultBranch);
    setLocation('');
    setNotes('');
    setIdempotencyKey(`dinv-key-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    setFormError('');
    setLines(
      firstProduct
        ? [
            makeDraftLine(
              firstProduct.id,
              firstProduct.manufacturerWarrantyMonths ?? firstProduct.warrantyMonths ?? 0,
              firstProduct.companyWarrantyMonths ?? 12,
            ),
          ]
        : [],
    );
    setShowBuilder(true);
  };

  const addLine = () => {
    const p = data.products[0];
    if (!p) return;
    setLines((prev) => [
      ...prev,
      makeDraftLine(p.id, p.manufacturerWarrantyMonths ?? p.warrantyMonths ?? 0, p.companyWarrantyMonths ?? 12),
    ]);
  };

  const updateLine = (key: string, patch: Partial<DraftLine>) => {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };

  const handleProductPick = (key: string, productId: string) => {
    const p = data.products.find((item) => item.id === productId);
    const mfr = p ? (p.manufacturerWarrantyMonths ?? p.warrantyMonths ?? 0) : 0;
    const co = p?.companyWarrantyMonths !== undefined ? p.companyWarrantyMonths : 12;
    updateLine(key, {
      productId,
      serialNumber: '',
      manufacturerWarrantyMonths: String(mfr),
      companyWarrantyMonths: String(co),
    });
  };

  const removeLine = (key: string) => {
    setLines((prev) => prev.filter((l) => l.key !== key));
  };

  const previewTotal = lines.reduce((sum, l) => {
    const p = data.products.find((item) => item.id === l.productId);
    const qty = Math.max(1, Number(l.quantity) || 1);
    return sum + (p?.sellingPrice ?? 0) * qty;
  }, 0);

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setFormError('');
    if (lines.length === 0) {
      setFormError('Add at least one product line.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiRequestJson<{ invoice: DemoInvoiceRecord; warrantiesCreated: number; duplicate?: boolean }>(
        '/api/catalog/demo-invoices',
        {
          method: 'POST',
          body: JSON.stringify({
            idempotencyKey,
            customerId: customerId !== '__custom__' ? customerId : undefined,
            customerName: customerId === '__custom__' ? customCustomer.trim() : undefined,
            invoiceDate,
            branchId: branchId || data.branches[0]?.id || '',
            location: location.trim() || 'Customer site',
            notes: notes.trim() || undefined,
            lines: lines.map((l) => ({
              productId: l.productId,
              quantity: Math.max(1, Math.round(Number(l.quantity) || 1)),
              serialNumber: l.serialNumber.trim() || undefined,
              manufacturerWarrantyStart: l.manufacturerWarrantyStart.trim() || undefined,
              manufacturerWarrantyMonths: Number(l.manufacturerWarrantyMonths || 0),
              companyWarrantyMonths: Number(l.companyWarrantyMonths || 0),
            })),
          }),
        },
      );
      toast.success(
        res.duplicate
          ? `${res.invoice.invoiceNumber} already recorded (duplicate prevented).`
          : `Issued ${res.invoice.invoiceNumber} — activated customer warranty for ${res.warrantiesCreated} unit(s).`,
      );
      setShowBuilder(false);
      setExpandedId(res.invoice.id);
      await loadInvoices();
      await onRefreshData();
      window.dispatchEvent(new CustomEvent('amu:notifications-updated'));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not create demo invoice.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-line bg-surface p-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Receipt className="h-4 w-4 text-brand" />
            <h3 className="text-sm font-bold text-ink">Demo Invoices</h3>
            <StatusBadge tone="warning">Demo simulation — not a legal tax invoice</StatusBadge>
          </div>
          <p className="text-xs text-muted">
            Quotation approval alone never starts customer warranty. Issuing a demo invoice activates <strong>customer warranty on the confirmed invoice date</strong>, while keeping each unit&apos;s original <strong>manufacturer warranty</strong> unchanged.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={openBuilder}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-dark whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            New Demo Invoice
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-danger/25 bg-danger-soft px-4 py-2.5 text-xs text-danger">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-line bg-surface px-4 py-6 text-center text-xs text-muted">
          Loading demo invoices…
        </div>
      ) : invoices.length === 0 ? (
        <div className="rounded-xl border border-line bg-surface">
          <EmptyState>
            No demo invoices issued yet. Click <strong>New Demo Invoice</strong> to simulate invoicing after quotation approval and activate customer warranty.
          </EmptyState>
        </div>
      ) : (
        <div className="space-y-2.5">
          {invoices.map((inv) => {
            const expanded = expandedId === inv.id;
            return (
              <div key={inv.id} className="overflow-hidden rounded-xl border border-line bg-surface">
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : inv.id)}
                  className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-wash/60"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-brand-dark">{inv.invoiceNumber}</span>
                      <span className="text-sm font-semibold text-ink">{inv.customerName}</span>
                      <StatusBadge tone="warning">Demo</StatusBadge>
                      <StatusBadge tone="success">
                        <ShieldCheck className="mr-1 h-3 w-3" />
                        {inv.lines.length} line{inv.lines.length === 1 ? '' : 's'}
                      </StatusBadge>
                    </div>
                    <p className="text-[11px] text-muted">
                      Confirmed invoice date: {inv.invoiceDate} · Delivery: {inv.location}
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-sm font-bold text-ink tabular-nums">
                      ETB {inv.totalAmount.toLocaleString()}
                    </div>
                    <div className="text-[10px] font-medium text-brand">
                      {expanded ? 'Hide details' : 'View lines & dual warranties'}
                    </div>
                  </div>
                </button>

                {expanded && (
                  <div className="space-y-3 border-t border-line bg-wash/40 p-4">
                    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
                      <table className="w-full min-w-[680px] text-left text-xs">
                        <thead className="bg-wash text-muted">
                          <tr>
                            <th className="px-3 py-2 font-medium">Product</th>
                            <th className="px-2 py-2 font-medium">Serial(s)</th>
                            <th className="px-2 py-2 font-medium">Qty</th>
                            <th className="px-3 py-2 font-medium">Manufacturer Warranty (Preserved)</th>
                            <th className="px-3 py-2 font-medium">Customer Warranty (Invoice Date)</th>
                            <th className="px-3 py-2 text-right font-medium">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-mist">
                          {inv.lines.map((line) => (
                            <tr key={line.id}>
                              <td className="px-3 py-2 font-medium text-ink">{line.productName}</td>
                              <td className="px-2 py-2 font-mono text-[11px] text-muted">{line.serialNumber}</td>
                              <td className="px-2 py-2 font-semibold tabular-nums">{line.quantity}</td>
                              <td className="px-3 py-2 text-[11px] text-copy">
                                {line.manufacturerWarrantyStart && line.manufacturerWarrantyExpiry
                                  ? `${line.manufacturerWarrantyStart} → ${line.manufacturerWarrantyExpiry}`
                                  : line.manufacturerWarrantyMonths > 0
                                    ? 'Unknown / Needs Verification'
                                    : 'None listed'}
                              </td>
                              <td className="px-3 py-2 text-[11px] font-medium text-success-dark">
                                {line.companyWarrantyStart && line.companyWarrantyExpiry
                                  ? `${line.companyWarrantyStart} → ${line.companyWarrantyExpiry} (${line.customerWarrantyStatus || 'Active'})`
                                  : line.customerWarrantyStatus || 'Not Applicable'}
                              </td>
                              <td className="px-3 py-2 text-right font-semibold tabular-nums">
                                ETB {line.lineTotal.toLocaleString()}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {inv.notes && <p className="text-[11px] text-muted">Notes: {inv.notes}</p>}
                    {inv.customerId && onOpenCustomer360 && (
                      <button
                        type="button"
                        onClick={() => onOpenCustomer360(inv.customerId)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand hover:underline"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Open {inv.customerName} profile
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {showBuilder && (
        <div
          className="amu-overlay fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={() => setShowBuilder(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="New demo invoice"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-line bg-wash px-5 py-4">
              <div>
                <h3 className="text-sm font-bold text-ink">New Demo Invoice (Simulation Only)</h3>
                <p className="text-xs text-muted">
                  Not a legal tax invoice. Customer warranty starts on the confirmed invoice date; manufacturer warranty is preserved from original receipt/serial unit.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setShowBuilder(false)}
                className="rounded-lg p-1.5 text-muted hover:bg-line/60 hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateInvoice(e)} className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
              {formError && (
                <div className="rounded-lg border border-danger/25 bg-danger-soft px-3.5 py-2 text-danger">
                  {formError}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 font-medium text-ink">
                  Customer
                  <select
                    value={customerId}
                    onChange={(e) => setCustomerId(e.target.value)}
                    className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                  >
                    {data.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    <option value="__custom__">Other / new customer name…</option>
                  </select>
                </label>

                {customerId === '__custom__' && (
                  <label className="space-y-1 font-medium text-ink">
                    Customer name
                    <input
                      required
                      type="text"
                      value={customCustomer}
                      onChange={(e) => setCustomCustomer(e.target.value)}
                      placeholder="e.g. Demo Nile Tech PLC"
                      className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                    />
                  </label>
                )}

                <label className="space-y-1 font-medium text-ink">
                  Confirmed invoice date (starts customer warranty)
                  <input
                    required
                    type="date"
                    value={invoiceDate}
                    onChange={(e) => setInvoiceDate(e.target.value)}
                    className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                  />
                </label>

                <label className="space-y-1 font-medium text-ink">
                  Delivery site / office
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="e.g. Bole Head Office"
                    className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                  />
                </label>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-ink">Invoice Lines &amp; Dual Warranties ({lines.length})</h4>
                  <button
                    type="button"
                    onClick={addLine}
                    className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1 text-[11px] font-semibold text-brand hover:bg-mist"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add line
                  </button>
                </div>

                {lines.map((line) => {
                  const coMonths = Number(line.companyWarrantyMonths || 0);
                  const mfrMonths = Number(line.manufacturerWarrantyMonths || 0);
                  const prodSerials = availableSerials.filter((s) => s.productId === line.productId);
                  return (
                    <div key={line.key} className="space-y-2.5 rounded-xl border border-line bg-wash/60 p-3">
                      <div className="grid gap-2 sm:grid-cols-12">
                        <label className="space-y-1 font-medium text-ink sm:col-span-5">
                          Product
                          <select
                            value={line.productId}
                            onChange={(e) => handleProductPick(line.key, e.target.value)}
                            className="w-full rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-normal text-ink"
                          >
                            {data.products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
                          </select>
                        </label>
                        <label className="space-y-1 font-medium text-ink sm:col-span-2">
                          Qty
                          <input
                            type="number"
                            min={1}
                            max={500}
                            value={line.quantity}
                            onChange={(e) => updateLine(line.key, { quantity: e.target.value })}
                            className="w-full rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-normal text-ink"
                          />
                        </label>
                        <label className="space-y-1 font-medium text-ink sm:col-span-4">
                          Serial number(s) {prodSerials.length > 0 ? `(${prodSerials.length} in stock)` : '(optional)'}
                          <input
                            type="text"
                            list={`serials-${line.key}`}
                            value={line.serialNumber}
                            onChange={(e) => updateLine(line.key, { serialNumber: e.target.value })}
                            placeholder={prodSerials[0]?.serialNumber || 'Comma/semicolon separated'}
                            className="w-full rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-normal text-ink"
                          />
                          {prodSerials.length > 0 && (
                            <datalist id={`serials-${line.key}`}>
                              {prodSerials.map((s) => <option key={s.id} value={s.serialNumber} />)}
                            </datalist>
                          )}
                        </label>
                        <div className="flex items-end justify-end sm:col-span-1">
                          <button
                            type="button"
                            disabled={lines.length <= 1}
                            aria-label="Remove line"
                            onClick={() => removeLine(line.key)}
                            className="rounded-lg p-1.5 text-muted hover:bg-danger-soft hover:text-danger disabled:opacity-30"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      <div className="grid gap-2 sm:grid-cols-3">
                        <label className="space-y-1 font-medium text-muted">
                          Mfr. warranty start (supplier)
                          <input
                            type="date"
                            value={line.manufacturerWarrantyStart}
                            onChange={(e) => updateLine(line.key, { manufacturerWarrantyStart: e.target.value })}
                            className="w-full rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-normal text-ink"
                          />
                          <span className="block text-[10px] text-muted">
                            {line.manufacturerWarrantyStart && mfrMonths > 0
                              ? `Ends ${addMonthsLabel(line.manufacturerWarrantyStart, mfrMonths)}`
                              : 'Unknown / Needs Verification (never restarts on sale)'}
                          </span>
                        </label>
                        <label className="space-y-1 font-medium text-muted">
                          Mfr. warranty (months)
                          <input
                            type="number"
                            min={0}
                            max={600}
                            value={line.manufacturerWarrantyMonths}
                            onChange={(e) => updateLine(line.key, { manufacturerWarrantyMonths: e.target.value })}
                            className="w-full rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-normal text-ink"
                          />
                        </label>
                        <label className="space-y-1 font-medium text-success-dark">
                          Customer warranty (months)
                          <input
                            type="number"
                            min={0}
                            max={600}
                            value={line.companyWarrantyMonths}
                            onChange={(e) => updateLine(line.key, { companyWarrantyMonths: e.target.value })}
                            className="w-full rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-normal text-ink"
                          />
                          <span className="block text-[10px] text-success-dark">
                            {coMonths > 0 ? `${invoiceDate} → ${addMonthsLabel(invoiceDate, coMonths)}` : 'Not included'}
                          </span>
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>

              <label className="block space-y-1 font-medium text-ink">
                Notes (optional)
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Demo delivery — partial or full invoice simulation"
                  className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                />
              </label>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                <div className="text-xs text-muted">
                  Demo total:{' '}
                  <strong className="text-sm text-ink tabular-nums">ETB {previewTotal.toLocaleString()}</strong>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowBuilder(false)}
                    className="rounded-lg border border-edge bg-surface px-3.5 py-2 text-xs font-medium text-copy hover:bg-mist"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-60"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {saving ? 'Issuing…' : 'Issue Demo Invoice'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
