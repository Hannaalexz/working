import React, { useState } from 'react';
import { getDepartmentLabel } from '../lib/departments.ts';
import { apiRequestJson } from '../lib/firebase.ts';
import { PRODUCT_CATEGORIES, type Branch } from '../types/enterprise.ts';

export function AddProductForm({branches, branch, canSeeCost, currency, onCancel, onSaved}: {
  branches: Branch[]; branch: string; currency: 'USD' | 'ETB'; canSeeCost: boolean;
  onCancel: () => void; onSaved: (sku: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    const mfrWarranty = Number(form.get('manufacturerWarrantyMonths') || 0);
    const companyRaw = String(form.get('companyWarrantyMonths') ?? '').trim();
    const companyWarranty = companyRaw !== '' ? Number(companyRaw) : undefined;
    const isSerialized = form.get('isSerialized') === 'on';
    try {
      const { sku } = await apiRequestJson<{sku: string}>('/api/catalog/products', {
        method: 'POST', body: JSON.stringify({
          ...Object.fromEntries(form),
          isSerialized,
          quantity: Number(form.get('quantity') || 0),
          sellingPrice: Number(form.get('sellingPrice')),
          warrantyMonths: mfrWarranty,
          manufacturerWarrantyMonths: mfrWarranty,
          ...(companyWarranty !== undefined && companyWarranty > 0
            ? { companyWarrantyMonths: companyWarranty }
            : {}),
          costPrice: form.get('costPrice') ? Number(form.get('costPrice')) : undefined,
        }),
      });
      await onSaved(sku);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add product.');
      setBusy(false);
    }
  }
  const field = 'mt-1 block w-full rounded-lg border border-edge bg-surface px-3 py-2 text-sm font-normal text-ink';
  return <form onSubmit={save} className="space-y-4 rounded-xl border border-line bg-surface p-5">
    <div>
      <h2 className="text-sm font-bold text-ink">Add product to catalogue</h2>
      <p className="mt-0.5 text-xs text-muted">Defines a product model the company sells. Use Inventory → Import Stock to receive physical units.</p>
    </div>
    <div className="grid gap-4 text-xs font-medium text-copy sm:grid-cols-2 lg:grid-cols-3">
      <label>Product name<input required name="name" maxLength={120} className={field} /></label>
      <label>SKU (unique model code)<input required name="sku" maxLength={64} placeholder="e.g. PC-DESK-001" className={field} /></label>
      <label>Category<select required name="category" defaultValue="" className={field}>
        <option value="">Select category</option>{PRODUCT_CATEGORIES.map(c => <option key={c}>{c}</option>)}
      </select></label>
      <label>Department group<select name="branchId" required defaultValue={branches.length === 1 ? branches[0].id : branch} className={field}>
        <option value="">Select department</option>{branches.map(b => <option key={b.id} value={b.id}>{getDepartmentLabel(b.id, b.name)}</option>)}
      </select></label>
      <label>Brand (optional)<input name="brand" maxLength={120} placeholder="e.g. Dell" className={field} /></label>
      <label>Model (optional)<input name="model" maxLength={120} placeholder="e.g. OptiPlex 7010" className={field} /></label>
      <label>Barcode (optional)<input name="barcode" maxLength={64} placeholder="EAN / UPC" className={field} /></label>
      <label>Stock code (optional)<input name="stockCode" maxLength={64} placeholder="Only if separate from SKU" className={field} /></label>
      <label>Manufacturer warranty policy (months)<input type="number" required name="manufacturerWarrantyMonths" min="0" max="600" defaultValue="12" className={field} /></label>
      <label>Customer warranty policy (months, optional)<input type="number" name="companyWarrantyMonths" min="0" max="600" placeholder="Starts on invoice date" className={field} /></label>
      <label>Selling price ({currency})<input type="number" required name="sellingPrice" min="0.01" step="0.01" className={field} /></label>
      {canSeeCost && <label>Unit cost ({currency}, optional)<input type="number" name="costPrice" min="0" step="0.01" className={field} /></label>}
    </div>
    <div className="flex flex-wrap items-center gap-6 text-xs text-copy">
      <label className="inline-flex items-center gap-2 font-medium text-ink">
        <input type="checkbox" name="isSerialized" className="h-4 w-4 rounded border-edge text-brand focus:ring-brand" />
        Track individual serial numbers for this product
      </label>
      <label className="inline-flex items-center gap-2">
        <span>Optional opening balance:</span>
        <input type="number" name="quantity" min="0" max="100000000" defaultValue="0" className="w-24 rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs tabular-nums text-ink" />
      </label>
    </div>
    <label className="block text-xs text-copy">Specifications (optional)<textarea name="specsSummary" maxLength={1000} rows={2} className={field} /></label>
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    <div className="flex justify-end gap-2 text-xs font-semibold">
      <button type="button" disabled={busy} onClick={onCancel} className="rounded-lg border border-edge px-4 py-2 text-copy">Cancel</button>
      <button disabled={busy} className="rounded-lg bg-brand px-4 py-2 text-white">{busy ? 'Saving...' : 'Add product'}</button>
    </div>
  </form>;
}
