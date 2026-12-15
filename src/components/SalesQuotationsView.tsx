import React, { useMemo, useState } from 'react';
import { Check, Download, FileText, Plus, Search, Sparkles, X } from 'lucide-react';
import { calculateQuotationDeterministic } from '../engines/pricingAndAssets.ts';
import { auth } from '../lib/firebase.ts';
import {
  makeId,
  saveDocumentWithTimestamps,
  saveImmutableDoc,
  type WorkspaceDataset,
  writeAuditLog,
} from '../services/enterpriseData.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type Product,
  type Quotation,
  type QuotationStatus,
} from '../types/enterprise.ts';
import { exportQuotationPdf } from '../utils/exportReports.ts';

interface Props {
  data: WorkspaceDataset;
  role: EnterpriseRole;
  branchFilter: string;
  onRefreshData: () => Promise<void>;
  onOpenAiWithPrompt: (prompt: string) => void;
}

export const SalesQuotationsView: React.FC<Props> = ({
  data,
  role,
  branchFilter,
  onRefreshData,
  onOpenAiWithPrompt,
}) => {
  const [tab, setTab] = useState<'quotations' | 'builder' | 'catalog'>('quotations');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [compareIds, setCompareIds] = useState<string[]>([]);

  // Builder state
  const [customerId, setCustomerId] = useState(() => data.customers[0]?.id || '');
  const [quoteBranchId, setQuoteBranchId] = useState(() => branchFilter || data.branches[0]?.id || 'branch_addis_hq');
  const [discountPct, setDiscountPct] = useState<number>(5);
  const [deliveryFee, setDeliveryFee] = useState<number>(0);
  const [paymentTerms, setPaymentTerms] = useState('Net 30 Corporate PO');
  const [notes, setNotes] = useState('');
  const [lineItems, setLineItems] = useState<Array<{ productId: string; quantity: number }>>(() =>
    data.products[0] ? [{ productId: data.products[0].id, quantity: 2 }] : [],
  );
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const perms = ROLE_PERMISSIONS[role];
  const uid = auth.currentUser?.uid || '';

  const filteredProducts = useMemo(() => {
    const q = search.toLowerCase();
    return data.products.filter((p) => {
      const matchCat = categoryFilter === 'all' || p.category === categoryFilter;
      const matchSearch =
        !q ||
        `${p.sku} ${p.name} ${p.brand} ${p.model} ${p.specsSummary}`.toLowerCase().includes(q);
      return matchCat && matchSearch;
    });
  }, [data.products, categoryFilter, search]);

  const comparedProducts = useMemo(
    () => data.products.filter((p) => compareIds.includes(p.id)),
    [data.products, compareIds],
  );

  const calc = useMemo(
    () =>
      calculateQuotationDeterministic(
        lineItems,
        data.products,
        data.inventory,
        quoteBranchId,
        discountPct,
        deliveryFee,
      ),
    [lineItems, data.products, data.inventory, quoteBranchId, discountPct, deliveryFee],
  );

  function getStockForProduct(productId: string): number {
    return data.inventory
      .filter((i) => i.productId === productId && (!branchFilter || i.branchId === branchFilter))
      .reduce((s, i) => s + Math.max(0, i.availableQty - i.committedQty), 0);
  }

  function addLineItem(prod?: Product) {
    const target = prod ?? data.products[0];
    if (!target) return;
    setLineItems((prev) => {
      const existing = prev.find((l) => l.productId === target.id);
      if (existing) {
        return prev.map((l) =>
          l.productId === target.id ? { ...l, quantity: l.quantity + 1 } : l,
        );
      }
      return [...prev, { productId: target.id, quantity: 1 }];
    });
    setTab('builder');
  }

  async function handleSaveQuotation(submitForApproval: boolean) {
    if (!perms.createQuotations) {
      setError(`Role ${role} cannot create quotations.`);
      return;
    }
    const cust = data.customers.find((c) => c.id === customerId) ?? data.customers[0];
    if (!cust || calc.items.length === 0) {
      setError('Select a customer and at least one product line item.');
      return;
    }
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      const id = makeId('qt');
      const quoteNumber = `QT-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 899))}`;
      const status: QuotationStatus =
        submitForApproval || calc.requiresApproval ? 'Pending Approval' : 'Draft';

      await saveDocumentWithTimestamps(
        'quotations',
        id,
        {
          id,
          quoteNumber,
          version: 1,
          customerId: cust.id,
          customerName: cust.name,
          branchId: quoteBranchId,
          status,
          items: calc.items,
          subtotal: calc.subtotal,
          discountPct: calc.discountPct,
          taxAmount: calc.taxAmount,
          deliveryFee: calc.deliveryFee,
          totalAmount: calc.totalAmount,
          paymentTerms,
          notes: notes || 'Prepared via deterministic enterprise pricing engine.',
          createdByUid: uid,
        },
        true,
      );

      await writeAuditLog({
        actorRole: role,
        action: 'CREATE_QUOTATION',
        entityType: 'Quotation',
        entityId: id,
        summary: `Created ${quoteNumber} (${status}) totaling $${calc.totalAmount.toLocaleString()} for ${cust.name}.`,
      });

      setFeedback(`Quotation ${quoteNumber} saved as ${status}.`);
      setTab('quotations');
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save quotation.');
    } finally {
      setSaving(false);
    }
  }

  async function handleTransitionQuotation(quote: Quotation, nextStatus: QuotationStatus) {
    if (nextStatus === 'Approved' && !perms.approveQuotations) {
      setError(`Role ${role} is not authorized to approve quotations or discounts.`);
      return;
    }
    setError('');
    setFeedback('');
    try {
      await saveDocumentWithTimestamps(
        'quotations',
        quote.id,
        {
          status: nextStatus,
          ...(nextStatus === 'Approved' ? { approvedByUid: uid } : {}),
        },
        false,
      );

      // If Converted to Sales Order, record sales order & commit inventory
      if (nextStatus === 'Converted') {
        for (const item of quote.items) {
          const ordId = makeId('ord');
          await saveImmutableDoc('salesOrders', ordId, {
            id: ordId,
            orderNumber: `SO-${quote.quoteNumber.replace('QT-', '')}`,
            customerId: quote.customerId,
            customerName: quote.customerName,
            branchId: quote.branchId,
            productId: item.productId,
            sku: item.sku,
            quantity: item.quantity,
            totalAmount: item.lineTotal,
            orderDate: new Date().toISOString().slice(0, 10),
            quotationId: quote.id,
            createdByUid: uid,
          });
        }
      }

      await writeAuditLog({
        actorRole: role,
        action: `QUOTATION_${nextStatus.toUpperCase()}`,
        entityType: 'Quotation',
        entityId: quote.id,
        summary: `Updated ${quote.quoteNumber} status from ${quote.status} to ${nextStatus}.`,
      });

      setFeedback(`${quote.quoteNumber} updated to ${nextStatus}.`);
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update quotation status.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Sales, Product Catalog &amp; Quoting Copilot
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Verified catalog specifications, deterministic pricing &amp; discount policies, and multi-stage quotation approvals.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            {(
              [
                ['quotations', `Quotations (${data.quotations.length})`],
                ['builder', 'Quote Builder'],
                ['catalog', `Catalog (${data.products.length})`],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  tab === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() =>
              onOpenAiWithPrompt(
                'Recommend a multifunction printer with duplex and network connectivity for a bank branch handling 10,000 pages monthly and prepare a quotation draft.',
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" />
            AI Quote Copilot
          </button>
        </div>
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

      {tab === 'quotations' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-3 px-4 font-medium">Quote #</th>
                  <th className="py-3 px-3 font-medium">Customer</th>
                  <th className="py-3 px-3 font-medium">Items</th>
                  <th className="py-3 px-3 font-medium text-right">Discount</th>
                  <th className="py-3 px-3 font-medium text-right">Total</th>
                  <th className="py-3 px-3 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Workflow &amp; Export</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.quotations.map((q) => (
                  <tr key={q.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono font-semibold text-slate-900">
                      {q.quoteNumber} <span className="text-slate-400">v{q.version}</span>
                    </td>
                    <td className="py-3 px-3 font-medium text-slate-900">{q.customerName}</td>
                    <td className="py-3 px-3 text-slate-600">
                      {q.items.map((i) => `${i.quantity}× ${i.sku}`).join(' · ')}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums">{q.discountPct}%</td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                      ${q.totalAmount.toLocaleString()}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`font-medium ${
                          q.status === 'Pending Approval'
                            ? 'text-amber-700'
                            : q.status === 'Converted' || q.status === 'Approved' || q.status === 'Accepted'
                              ? 'text-emerald-700'
                              : q.status === 'Rejected' || q.status === 'Expired'
                                ? 'text-red-700'
                                : 'text-blue-700'
                        }`}
                      >
                        {q.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => exportQuotationPdf(q)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                      >
                        <Download className="w-3 h-3" />
                        PDF
                      </button>
                      {(q.status === 'Draft' || q.status === 'Pending Approval') && perms.approveQuotations && (
                        <button
                          type="button"
                          onClick={() => handleTransitionQuotation(q, 'Approved')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                        >
                          <Check className="w-3 h-3" />
                          Approve
                        </button>
                      )}
                      {q.status === 'Approved' && (
                        <button
                          type="button"
                          onClick={() => handleTransitionQuotation(q, 'Sent')}
                          className="px-2.5 py-1 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
                        >
                          Mark Sent
                        </button>
                      )}
                      {(q.status === 'Sent' || q.status === 'Accepted') && (
                        <button
                          type="button"
                          onClick={() => handleTransitionQuotation(q, 'Converted')}
                          className="px-2.5 py-1 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md"
                        >
                          Convert to Order
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'builder' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5 space-y-5">
            <h2 className="text-base font-semibold text-slate-900">Configure Quotation Line Items</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Customer Account</label>
                <select
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                >
                  {data.customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.segment})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Fulfillment Branch</label>
                <select
                  value={quoteBranchId}
                  onChange={(e) => setQuoteBranchId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                >
                  {data.branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">Line Items</span>
                <button
                  type="button"
                  onClick={() => addLineItem()}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Product Line
                </button>
              </div>

              {lineItems.map((line, idx) => (
                <div key={idx} className="flex items-center gap-3">
                  <select
                    value={line.productId}
                    onChange={(e) =>
                      setLineItems((prev) =>
                        prev.map((l, i) => (i === idx ? { ...l, productId: e.target.value } : l)),
                      )
                    }
                    className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-md"
                  >
                    {data.products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.sku} — {p.name} (${p.sellingPrice})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={line.quantity}
                    onChange={(e) =>
                      setLineItems((prev) =>
                        prev.map((l, i) =>
                          i === idx ? { ...l, quantity: Math.max(1, Number(e.target.value) || 1) } : l,
                        ),
                      )
                    }
                    className="w-24 px-3 py-2 text-sm border border-slate-300 rounded-md font-mono tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => setLineItems((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-2 text-slate-400 hover:text-red-700"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Discount (%)</label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  step={0.5}
                  value={discountPct}
                  onChange={(e) => setDiscountPct(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Delivery Fee ($)</label>
                <input
                  type="number"
                  min={0}
                  value={deliveryFee}
                  onChange={(e) => setDeliveryFee(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Payment Terms</label>
                <input
                  type="text"
                  value={paymentTerms}
                  onChange={(e) => setPaymentTerms(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Commercial Notes &amp; Warranty Conditions</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Include delivery SLA, installation scope, or warranty conditions..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          {/* Deterministic Pricing Summary & Policy Gate */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 self-start">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <FileText className="w-4 h-4 text-blue-700" />
              Deterministic Pricing &amp; Policy Gate
            </div>

            <div className="space-y-2 text-sm tabular-nums">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span className="font-mono">${calc.subtotal.toLocaleString()}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Discount ({calc.discountPct}%)</span>
                <span className="font-mono text-red-700">-${calc.discountAmount.toLocaleString()}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>VAT (15%)</span>
                <span className="font-mono">${calc.taxAmount.toLocaleString()}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Delivery</span>
                <span className="font-mono">${calc.deliveryFee.toLocaleString()}</span>
              </div>
              <div className="pt-2 border-t border-slate-200 flex justify-between font-semibold text-slate-900 text-base">
                <span>Total Quote</span>
                <span className="font-mono">${calc.totalAmount.toLocaleString()}</span>
              </div>
              {perms.viewCostsAndMargins && (
                <div className="flex justify-between text-xs text-slate-500 pt-1">
                  <span>Estimated Gross Margin</span>
                  <span className="font-mono">{calc.estimatedMarginPct}%</span>
                </div>
              )}
            </div>

            {calc.stockWarnings.length > 0 && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-800 space-y-1">
                {calc.stockWarnings.map((w, i) => (
                  <div key={i}>{w}</div>
                ))}
              </div>
            )}

            {calc.requiresApproval && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700 space-y-1">
                <div className="font-semibold text-slate-900">Manager / Finance Approval Triggered:</div>
                {calc.approvalReasons.map((r, i) => (
                  <div key={i}>· {r}</div>
                ))}
              </div>
            )}

            <div className="space-y-2 pt-2">
              <button
                type="button"
                disabled={saving || !perms.createQuotations}
                onClick={() => handleSaveQuotation(false)}
                className="w-full px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50"
              >
                {calc.requiresApproval ? 'Submit for Manager Approval' : 'Save Quotation Draft'}
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'catalog' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by SKU, brand, model, duplex, network, or specs..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
              />
            </div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
            >
              <option value="all">All Categories</option>
              <option value="Multifunction Printer">Multifunction Printer</option>
              <option value="Office Printer">Office Printer</option>
              <option value="Scanner">Scanner</option>
              <option value="Toner Cartridge">Toner Cartridge</option>
              <option value="Ink & Supplies">Ink &amp; Supplies</option>
              <option value="Maintenance Kit">Maintenance Kit</option>
            </select>
          </div>

          {comparedProducts.length >= 2 && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Side-by-Side Specification Comparison</h3>
                <button
                  type="button"
                  onClick={() => setCompareIds([])}
                  className="text-xs text-slate-500 hover:text-slate-900"
                >
                  Clear Comparison
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                {comparedProducts.map((p) => (
                  <div key={p.id} className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1">
                    <div className="font-semibold text-slate-900">{p.name}</div>
                    <div className="font-mono text-slate-500">{p.sku} · ${p.sellingPrice.toLocaleString()}</div>
                    <div>Duty Cycle: {p.monthlyDutyCycle ? `${p.monthlyDutyCycle.toLocaleString()} pgs/mo` : 'N/A'}</div>
                    <div>Duplex: {p.duplex ? 'Yes' : 'No'} · Network: {p.networked ? 'Yes' : 'No'}</div>
                    <div>Warranty: {p.warrantyMonths} months</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredProducts.map((p) => {
              const stock = getStockForProduct(p.id);
              const isCompared = compareIds.includes(p.id);
              return (
                <div key={p.id} className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between space-y-4">
                  <div className="space-y-2">
                    <div className="text-xs text-slate-500">
                      {p.brand} · {p.category} · <span className="font-mono">{p.sku}</span>
                    </div>
                    <h3 className="text-base font-semibold text-slate-900">{p.name}</h3>
                    <p className="text-xs text-slate-600 leading-relaxed">{p.specsSummary}</p>
                    {p.compatibleSkus && p.compatibleSkus.length > 0 && (
                      <div className="text-xs text-slate-500 font-mono">
                        Compatible: {p.compatibleSkus.join(', ')}
                      </div>
                    )}
                  </div>

                  <div className="pt-3 border-t border-slate-100 space-y-3">
                    <div className="flex items-baseline justify-between tabular-nums">
                      <div>
                        <span className="text-lg font-semibold font-mono text-slate-900">
                          ${p.sellingPrice.toLocaleString()}
                        </span>
                        {perms.viewCostsAndMargins && (
                          <span className="ml-2 text-xs text-slate-500 font-mono">
                            Cost ${p.costPrice.toLocaleString()}
                          </span>
                        )}
                      </div>
                      <span className={`text-xs font-medium ${stock > 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                        {stock} in stock
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => addLineItem(p)}
                        className="flex-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                      >
                        Add to Quote
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setCompareIds((prev) =>
                            prev.includes(p.id)
                              ? prev.filter((id) => id !== p.id)
                              : prev.length < 3
                                ? [...prev, p.id]
                                : prev,
                          )
                        }
                        className={`px-3 py-1.5 text-xs font-medium rounded-md border ${
                          isCompared
                            ? 'bg-blue-50 border-blue-300 text-blue-700'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {isCompared ? 'Compared' : 'Compare'}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
