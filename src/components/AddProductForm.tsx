import React, { useState } from 'react';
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
    try {
      const { sku } = await apiRequestJson<{sku: string}>('/api/catalog/products', {
        method: 'POST', body: JSON.stringify({
          ...Object.fromEntries(form), quantity: Number(form.get('quantity')),
          sellingPrice: Number(form.get('sellingPrice')), warrantyMonths: Number(form.get('warrantyMonths')),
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
    <h2 className="text-sm font-bold text-ink">Add product</h2>
    <div className="grid gap-4 text-xs font-medium text-copy sm:grid-cols-2 lg:grid-cols-3">
      <label>Product name<input required name="name" maxLength={120} className={field} /></label>
      <label>Product code<input required name="sku" maxLength={64} placeholder="e.g. LP-120" className={field} /></label>
      <label>Category<select required name="category" defaultValue="" className={field}>
        <option value="">Select category</option>{PRODUCT_CATEGORIES.map(c => <option key={c}>{c}</option>)}
      </select></label>
      <label>Branch<select name="branchId" required defaultValue={branches.length === 1 ? branches[0].id : branch} className={field}>
        <option value="">Select branch</option>{branches.map(b => <option key={b.id} value={b.id}>{b.city || b.name}</option>)}
      </select></label>
      <label>Opening stock<input type="number" required name="quantity" min="0" max="100000000" defaultValue="0" className={field} /></label>
      <label>Warranty (months)<input type="number" required name="warrantyMonths" min="0" max="600" placeholder="0 for no warranty" className={field} /></label>
      <label>Selling price ({currency})<input type="number" required name="sellingPrice" min="0.01" step="0.01" className={field} /></label>
      {canSeeCost && <label>Unit cost ({currency}, optional)<input type="number" name="costPrice" min="0" step="0.01" className={field} /></label>}
      <label>Brand (optional)<input name="brand" maxLength={120} className={field} /></label>
      <label>Model (optional)<input name="model" maxLength={120} className={field} /></label>
    </div>
    <label className="block text-xs text-copy">Specifications (optional)<textarea name="specsSummary" maxLength={1000} rows={2} className={field} /></label>
    <p className="text-xs text-muted">Saves to the AMU catalogue and inventory for this branch. Odoo stays unchanged.</p>
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    <div className="flex justify-end gap-2 text-xs font-semibold">
      <button type="button" disabled={busy} onClick={onCancel} className="rounded-lg border border-edge px-4 py-2 text-copy">Cancel</button>
      <button disabled={busy} className="rounded-lg bg-brand px-4 py-2 text-white">{busy ? 'Saving...' : 'Add product'}</button>
    </div>
  </form>;
}
