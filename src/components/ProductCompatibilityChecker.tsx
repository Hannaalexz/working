import React, { useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, AlertTriangle, HelpCircle, XCircle, Plus, Trash2, Search } from 'lucide-react';
import { validateSolutionCompatibility } from '../engines/productIntelligence.ts';
import type { FilteredProduct, KnowledgeDoc } from '../types/enterprise.ts';
import { EmptyState } from './ui/WorkspacePrimitives.tsx';

interface CheckedItem {
  productId: string;
  quantity: number;
}

interface ProductCompatibilityCheckerProps {
  products: FilteredProduct[];
  knowledgeDocs: KnowledgeDoc[];
  onSendToSolution: (items: Array<{ productId: string; quantity: number }>) => void;
  onOpenDocument?: (doc: KnowledgeDoc, page?: number) => void;
}

function overallTone(status: string): { text: string; bg: string; icon: React.ReactNode } {
  switch (status) {
    case 'Compatible':
      return {
        text: 'text-success',
        bg: 'bg-success-soft border-line',
        icon: <CheckCircle2 className="h-4 w-4 text-success" />,
      };
    case 'Compatible with Warnings':
      return {
        text: 'text-warning',
        bg: 'bg-warning-soft border-edge',
        icon: <AlertTriangle className="h-4 w-4 text-warning" />,
      };
    case 'Incompatible':
      return {
        text: 'text-danger',
        bg: 'bg-danger-soft border-line',
        icon: <XCircle className="h-4 w-4 text-danger" />,
      };
    default:
      return {
        text: 'text-copy',
        bg: 'bg-wash border-line',
        icon: <HelpCircle className="h-4 w-4 text-muted" />,
      };
  }
}

export const ProductCompatibilityChecker: React.FC<ProductCompatibilityCheckerProps> = ({
  products,
  knowledgeDocs,
  onSendToSolution,
  onOpenDocument,
}) => {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<CheckedItem[]>([]);
  const [checkPower, setCheckPower] = useState(true);
  const [checkRack, setCheckRack] = useState(false);

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const productBySku = useMemo(() => new Map(products.map((p) => [p.sku.toLowerCase(), p])), [products]);

  const matchingProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter((p) => {
      if (!q) return true;
      return `${p.name} ${p.sku} ${p.brand ?? ''} ${p.category ?? ''}`.toLowerCase().includes(q);
    });
    return list.slice(0, 8);
  }, [products, search]);

  const validation = useMemo(() => {
    return validateSolutionCompatibility(
      selected.map((s) => ({ productId: s.productId, quantity: s.quantity, groupName: 'Check' })),
      products,
      {
        requireBackupPower: checkPower,
        requireRackEnclosure: checkRack,
      },
    );
  }, [selected, products, checkPower, checkRack]);

  const relatedDocs = useMemo(() => {
    if (selected.length === 0) return [];
    const selectedIds = new Set(selected.map((s) => s.productId));
    const selectedSkus = new Set(
      selected
        .map((s) => productById.get(s.productId)?.sku.toLowerCase())
        .filter((s): s is string => Boolean(s)),
    );
    return knowledgeDocs
      .filter((doc) => {
        if (doc.isArchived) return false;
        if ((doc.linkedProductIds ?? []).some((id) => selectedIds.has(id))) return true;
        if (doc.productSku && selectedSkus.has(doc.productSku.toLowerCase())) return true;
        return false;
      })
      .slice(0, 6);
  }, [selected, knowledgeDocs, productById]);

  function addProduct(productId: string) {
    setSelected((prev) => {
      const idx = prev.findIndex((i) => i.productId === productId);
      if (idx >= 0) {
        return prev.map((i, k) => (k === idx ? { ...i, quantity: Math.min(500, i.quantity + 1) } : i));
      }
      return [...prev, { productId, quantity: 1 }];
    });
  }

  function updateQty(productId: string, qty: number) {
    const clean = Math.max(1, Math.min(500, Math.round(qty) || 1));
    setSelected((prev) => prev.map((i) => (i.productId === productId ? { ...i, quantity: clean } : i)));
  }

  function removeProduct(productId: string) {
    setSelected((prev) => prev.filter((i) => i.productId !== productId));
  }

  const tone = overallTone(validation.overallStatus);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left: Pick Products */}
      <section className="space-y-4 lg:col-span-5">
        <div className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="border-b border-mist px-5 py-3.5">
            <h2 className="text-sm font-semibold text-ink">Select products to check</h2>
            <p className="mt-0.5 text-xs text-muted">
              Pick two or more items to check compatibility, power, and missing accessories.
            </p>
          </div>
          <div className="space-y-3 p-4">
            <label className="relative block">
              <span className="sr-only">Search products</span>
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-quiet" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name, SKU, or brand"
                className="w-full rounded-lg border border-edge bg-surface py-2 pl-8 pr-3 text-xs text-ink placeholder:text-quiet focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/15"
              />
            </label>

            <ul className="divide-y divide-mist rounded-lg border border-line">
              {matchingProducts.length === 0 ? (
                <li className="px-3 py-4 text-center text-xs text-muted">No products match your search.</li>
              ) : (
                matchingProducts.map((p) => {
                  const alreadyIn = selected.some((s) => s.productId === p.id);
                  return (
                    <li key={p.id} className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-ink">{p.name}</div>
                        <div className="truncate text-[11px] text-muted">
                          <span className="font-mono">{p.sku}</span> · {p.category}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => addProduct(p.id)}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          alreadyIn
                            ? 'border-line bg-wash text-copy hover:bg-mist'
                            : 'border-brand bg-brand text-white hover:bg-brand-dark'
                        }`}
                      >
                        <Plus className="h-3 w-3" />
                        {alreadyIn ? 'Add more' : 'Add'}
                      </button>
                    </li>
                  );
                })
              )}
            </ul>

            <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-copy">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={checkPower}
                  onChange={(e) => setCheckPower(e.target.checked)}
                  className="rounded border-edge text-brand focus:ring-brand"
                />
                Check backup power
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={checkRack}
                  onChange={(e) => setCheckRack(e.target.checked)}
                  className="rounded border-edge text-brand focus:ring-brand"
                />
                Check rack space
              </label>
            </div>
          </div>
        </div>

        {selected.length > 0 && (
          <div className="overflow-hidden rounded-xl border border-line bg-surface">
            <div className="flex items-center justify-between border-b border-mist px-5 py-3">
              <h3 className="text-sm font-semibold text-ink">
                Selected ({selected.reduce((sum, s) => sum + s.quantity, 0)})
              </h3>
              <button
                type="button"
                onClick={() => setSelected([])}
                className="text-xs font-medium text-muted hover:text-ink"
              >
                Clear
              </button>
            </div>
            <ul className="divide-y divide-mist">
              {selected.map((entry) => {
                const product = productById.get(entry.productId);
                if (!product) return null;
                return (
                  <li key={entry.productId} className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-ink">{product.name}</div>
                      <div className="font-mono text-[11px] text-muted">{product.sku}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <input
                        type="number"
                        min={1}
                        max={500}
                        aria-label={`Quantity for ${product.name}`}
                        value={entry.quantity}
                        onChange={(e) => updateQty(entry.productId, Number(e.target.value))}
                        className="w-16 rounded-md border border-edge px-2 py-1 text-right text-xs tabular-nums"
                      />
                      <button
                        type="button"
                        aria-label={`Remove ${product.name}`}
                        onClick={() => removeProduct(entry.productId)}
                        className="rounded-md p-1 text-quiet hover:bg-danger-soft hover:text-danger"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="border-t border-mist bg-wash px-4 py-3">
              <button
                type="button"
                onClick={() => onSendToSolution(selected)}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-dark"
              >
                Use these items in a Solution
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Right: Results */}
      <section className="space-y-4 lg:col-span-7">
        {selected.length === 0 ? (
          <EmptyState
            title="No products selected"
            description="Add products on the left to check whether they work together before building a solution or quotation."
          />
        ) : (
          <>
            <div className={`flex flex-wrap items-start justify-between gap-3 rounded-xl border px-5 py-4 ${tone.bg}`}>
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 shrink-0">{tone.icon}</span>
                <div>
                  <div className={`text-sm font-semibold ${tone.text}`}>{validation.overallStatus}</div>
                  <p className="mt-0.5 text-xs text-copy">{validation.summary}</p>
                </div>
              </div>
              {validation.powerSummary.totalLoadWatts !== null && (
                <div className="text-right text-xs text-copy tabular-nums">
                  <div className="font-medium">Power load</div>
                  <div className="font-semibold text-ink">
                    {validation.powerSummary.totalLoadWatts} W
                    {validation.powerSummary.upsCapacityWatts > 0
                      ? ` / ${validation.powerSummary.upsCapacityWatts} W UPS`
                      : ''}
                  </div>
                </div>
              )}
            </div>

            <div className="overflow-hidden rounded-xl border border-line bg-surface">
              <div className="border-b border-mist px-5 py-3">
                <h3 className="text-sm font-semibold text-ink">Checks ({validation.checks.length})</h3>
              </div>
              <ul className="divide-y divide-mist">
                {validation.checks.map((chk) => {
                  const statusClass =
                    chk.status === 'Compatible'
                      ? 'text-success'
                      : chk.status === 'Requires Manual Verification'
                        ? 'text-warning'
                        : chk.status === 'Incompatible'
                          ? 'text-danger'
                          : 'text-muted';
                  return (
                    <li key={chk.id} className="flex items-start justify-between gap-4 px-5 py-3 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium text-ink">{chk.title}</div>
                        <p className="mt-0.5 text-muted">{chk.detail}</p>
                      </div>
                      <span className={`shrink-0 font-medium whitespace-nowrap ${statusClass}`}>
                        {chk.status}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>

            {validation.missingComponents.length > 0 && (
              <div className="overflow-hidden rounded-xl border border-line bg-surface">
                <div className="border-b border-mist px-5 py-3">
                  <h3 className="text-sm font-semibold text-ink">
                    Suggested or missing items ({validation.missingComponents.length})
                  </h3>
                </div>
                <ul className="divide-y divide-mist">
                  {validation.missingComponents.map((miss, idx) => {
                    const matched = miss.sku
                      ? productBySku.get(miss.sku.toLowerCase())
                      : undefined;
                    return (
                      <li key={`${miss.name}-${idx}`} className="flex items-center justify-between gap-3 px-5 py-3 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium text-ink">{miss.name}</div>
                          <div className="mt-0.5 text-muted">{miss.reason}</div>
                        </div>
                        {matched && (
                          <button
                            type="button"
                            onClick={() => addProduct(matched.id)}
                            className="shrink-0 rounded-md border border-edge bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-mist"
                          >
                            Add {matched.sku}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {relatedDocs.length > 0 && (
              <div className="overflow-hidden rounded-xl border border-line bg-surface">
                <div className="border-b border-mist px-5 py-3">
                  <h3 className="text-sm font-semibold text-ink">
                    Linked product documents ({relatedDocs.length})
                  </h3>
                </div>
                <ul className="divide-y divide-mist">
                  {relatedDocs.map((doc) => (
                    <li key={doc.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-ink">{doc.title}</div>
                        <div className="text-muted">{doc.category}</div>
                      </div>
                      {onOpenDocument && (
                        <button
                          type="button"
                          onClick={() => onOpenDocument(doc)}
                          className="shrink-0 text-xs font-medium text-brand hover:underline"
                        >
                          Open
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
};
