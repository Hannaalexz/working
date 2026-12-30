import React, { useCallback, useEffect, useState } from 'react';
import { FileText, Plus, Receipt, ShieldCheck, Trash2, X } from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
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
  manufacturerWarrantyMonths: number;
  manufacturerWarrantyStart?: string;
  manufacturerWarrantyExpiry?: string;
  companyWarrantyMonths: number;
  companyWarrantyStart?: string;
  companyWarrantyExpiry?: string;
  warrantyAssetId: string;
}

interface DemoInvoiceRecord {
  id: string;
  invoiceNumber: string;
  isDemo: true;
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

function makeDraftLine(productId: string, mfrMonths: number): DraftLine {
  return {
    key: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    productId,
    quantity: '1',
    serialNumber: '',
    manufacturerWarrantyMonths: String(mfrMonths),
    companyWarrantyMonths: '12',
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
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const loadInvoices = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequestJson<{ invoices?: DemoInvoiceRecord[] }>('/api/catalog/demo-invoices', {
        method: 'GET',
      });
      setInvoices(Array.isArray(res.invoices) ? res.invoices : []);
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
    setFormError('');
    setLines(
      firstProduct
        ? [
            makeDraftLine(
              firstProduct.id,
              firstProduct.manufacturerWarrantyMonths ?? firstProduct.warrantyMonths ?? 0,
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
      makeDraftLine(p.id, p.manufacturerWarrantyMonths ?? p.warrantyMonths ?? 0),
    ]);
  };

  const updateLine = (key: string, patch: Partial<DraftLine>) => {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };

  const handleProductPick = (key: string, productId: string) => {
    const p = data.products.find((item) => item.id === productId);
    const mfr = p ? (p.manufacturerWarrantyMonths ?? p.warrantyMonths ?? 0) : 0;
    const co = p?.companyWarrantyMonths && p.companyWarrantyMonths > 0 ? p.companyWarrantyMonths : 12;
    updateLine(key, {
      productId,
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
      const res = await apiRequestJson<{ invoice: DemoInvoiceRecord; warrantiesCreated: number }>(
        '/api/catalog/demo-invoices',
        {
          method: 'POST',
          body: JSON.stringify({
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
              manufacturerWarrantyMonths: Number(l.manufacturerWarrantyMonths || 0),
              companyWarrantyMonths: Number(l.companyWarrantyMonths || 0),
            })),
          }),
        },
      );
      toast.success(
        `Issued ${res.invoice.invoiceNumber} — started warranties for ${res.warrantiesCreated} product(s).`,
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
            <StatusBadge tone="warning">Demo only — not Odoo accounting</StatusBadge>
          </div>
          <p className="text-xs text-muted">
            When you issue a demo invoice for a customer, <strong>our company warranty starts immediately on the invoice date</strong> for every product listed. Products in Inventory keep their separate <strong>manufacturer warranty</strong>.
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
            No demo invoices issued yet. Click <strong>New Demo Invoice</strong> to invoice multiple products for a customer and start their company warranties automatically.
          </EmptyState>
        </div>
      ) : (
        <div className="space-y-2.5">
          {invoices.map((inv) => {
            const expanded = expandedId === inv.id;
            return (
              <div
                key={inv.id}
                className="overflow-hidden rounded-xl border border-line bg-surface"
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : inv.id)}
                  className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-wash/60"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-brand-dark">
                        {inv.invoiceNumber}
                      </span>
                      <span className="text-sm font-semibold text-ink">{inv.customerName}</span>
                      <StatusBadge tone="success">
                        <ShieldCheck className="mr-1 h-3 w-3" />
                        {inv.lines.length} product{inv.lines.length === 1 ? '' : 's'} warranted
                      </StatusBadge>
                    </div>
                    <p className="text-[11px] text-muted">
                      Invoice date: {inv.invoiceDate} · Delivery: {inv.location}
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-sm font-bold text-ink tabular-nums">
                      ETB {inv.totalAmount.toLocaleString()}
                    </div>
                    <div className="text-[10px] font-medium text-brand">
                      {expanded ? 'Hide products' : 'View products & warranties'}
                    </div>
                  </div>
                </button>

                {expanded && (
                  <div className="border-t border-line bg-wash/40 p-4 space-y-3">
                    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
                      <table className="w-full min-w-[640px] text-left text-xs">
                        <thead className="bg-wash text-muted">
                          <tr>
                            <th className="px-3 py-2 font-medium">Product</th>
                            <th className="px-2 py-2 font-medium">Serial</th>
                            <th className="px-2 py-2 font-medium">Qty</th>
                            <th className="px-3 py-2 font-medium">Manufacturer Warranty (Inventory)</th>
                            <th className="px-3 py-2 font-medium">Our Company Warranty (Started)</th>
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
                                {line.manufacturerWarrantyMonths > 0
                                  ? `${line.manufacturerWarrantyMonths} months (ends ${line.manufacturerWarrantyExpiry})`
                                  : 'None listed'}
                              </td>
                              <td className="px-3 py-2 text-[11px] font-medium text-success-dark">
                                {line.companyWarrantyMonths > 0
                                  ? `${line.companyWarrantyMonths} months (${line.companyWarrantyStart} → ${line.companyWarrantyExpiry})`
                                  : 'Not included'}
                              </td>
                              <td className="px-3 py-2 text-right font-semibold tabular-nums">
                                ETB {line.lineTotal.toLocaleString()}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {inv.notes && (
                      <p className="text-[11px] text-muted">Notes: {inv.notes}</p>
                    )}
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

      {/* New Demo Invoice Modal */}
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
                <h3 className="text-sm font-bold text-ink">New Demo Invoice</h3>
                <p className="text-xs text-muted">
                  Add one or more products for this customer — our company warranty starts automatically on the invoice date.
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
                    {data.customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                    <option value="__custom__">Other / new customer name…</option>
                  </select>
                </label>

                {customerId === '__custom__' ? (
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
                ) : (
                  <label className="space-y-1 font-medium text-ink">
                    Invoice date (warranty start)
                    <input
                      required
                      type="date"
                      value={invoiceDate}
                      onChange={(e) => setInvoiceDate(e.target.value)}
                      className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                    />
                  </label>
                )}

                {customerId === '__custom__' && (
                  <label className="space-y-1 font-medium text-ink">
                    Invoice date (warranty start)
                    <input
                      required
                      type="date"
                      value={invoiceDate}
                      onChange={(e) => setInvoiceDate(e.target.value)}
                      className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                    />
                  </label>
                )}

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

              {/* Product lines */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-ink">Products &amp; Warranties ({lines.length})</h4>
                  <button
                    type="button"
                    onClick={addLine}
                    className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1 text-[11px] font-semibold text-brand hover:bg-mist"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add another product
                  </button>
                </div>

                {lines.map((line) => {
                  const coMonths = Number(line.companyWarrantyMonths || 0);
                  const mfrMonths = Number(line.manufacturerWarrantyMonths || 0);
                  return (
                    <div
                      key={line.key}
                      className="rounded-xl border border-line bg-wash/60 p-3 space-y-2.5"
                    >
                      <div className="grid gap-2 sm:grid-cols-12">
                        <label className="sm:col-span-5 space-y-1 font-medium text-ink">
                          Product
                          <select
                            value={line.productId}
                            onChange={(e) => handleProductPick(line.key, e.target.value)}
                            className="w-full rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-normal text-ink"
                          >
                            {data.products.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="sm:col-span-2 space-y-1 font-medium text-ink">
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
                        <label className="sm:col-span-4 space-y-1 font-medium text-ink">
                          Serial number (optional)
                          <input
                            type="text"
                            value={line.serialNumber}
                            onChange={(e) => updateLine(line.key, { serialNumber: e.target.value })}
                            placeholder="Auto-generated if blank"
                            className="w-full rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-normal text-ink"
                          />
                        </label>
                        <div className="sm:col-span-1 flex items-end justify-end">
                          <button
                            type="button"
                            disabled={lines.length <= 1}
                            aria-label="Remove product"
                            onClick={() => removeLine(line.key)}
                            className="rounded-lg p-1.5 text-muted hover:bg-danger-soft hover:text-danger disabled:opacity-30"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      <div className="grid gap-2 sm:grid-cols-2">
                        <label className="space-y-1 font-medium text-muted">
                          Manufacturer warranty (months, from inventory)
                          <input
                            type="number"
                            min={0}
                            max={600}
                            value={line.manufacturerWarrantyMonths}
                            onChange={(e) =>
                              updateLine(line.key, { manufacturerWarrantyMonths: e.target.value })
                            }
                            className="w-full rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-normal text-ink"
                          />
                          <span className="block text-[10px] text-muted">
                            {mfrMonths > 0 ? `Ends ${addMonthsLabel(invoiceDate, mfrMonths)}` : 'No manufacturer warranty'}
                          </span>
                        </label>
                        <label className="space-y-1 font-medium text-success-dark">
                          Our company warranty (months, starts on invoice date)
                          <input
                            type="number"
                            min={0}
                            max={600}
                            value={line.companyWarrantyMonths}
                            onChange={(e) =>
                              updateLine(line.key, { companyWarrantyMonths: e.target.value })
                            }
                            className="w-full rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-normal text-ink"
                          />
                          <span className="block text-[10px] text-success-dark">
                            {coMonths > 0
                              ? `${invoiceDate} → ${addMonthsLabel(invoiceDate, coMonths)}`
                              : 'Not included'}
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
                  placeholder="e.g. Demo delivery — company warranty starts on handover"
                  className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                />
              </label>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                <div className="text-xs text-muted">
                  Demo total:{' '}
                  <strong className="text-sm text-ink tabular-nums">
                    ETB {previewTotal.toLocaleString()}
                  </strong>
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
                    {saving ? 'Issuing…' : 'Issue Demo Invoice & Start Warranties'}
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
