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
        text: 'text-[#15803d]',
        bg: 'bg-[#f0fdf4] border-[#bbf7d0]',
        icon: <CheckCircle2 className="h-4 w-4 text-[#15803d]" />,
      };
    case 'Compatible with Warnings':
      return {
        text: 'text-[#b45309]',
        bg: 'bg-[#fffbeb] border-[#fde68a]',
        icon: <AlertTriangle className="h-4 w-4 text-[#b45309]" />,
      };
    case 'Incompatible':
      return {
        text: 'text-[#b91c1c]',
        bg: 'bg-[#fef2f2] border-[#fecaca]',
        icon: <XCircle className="h-4 w-4 text-[#b91c1c]" />,
      };
    default:
      return {
        text: 'text-[#374151]',
        bg: 'bg-[#f9fafb] border-[#e5e7eb]',
        icon: <HelpCircle className="h-4 w-4 text-[#6b7280]" />,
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
        <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
          <div className="border-b border-[#f3f4f6] px-5 py-3.5">
            <h2 className="text-sm font-semibold text-[#111827]">Select products to check</h2>
            <p className="mt-0.5 text-xs text-[#6b7280]">
              Pick two or more items to check compatibility, power, and missing accessories.
            </p>
          </div>
          <div className="space-y-3 p-4">
            <label className="relative block">
              <span className="sr-only">Search products</span>
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9ca3af]" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name, SKU, or brand"
                className="w-full rounded-lg border border-[#d1d5db] bg-white py-2 pl-8 pr-3 text-xs text-[#111827] placeholder:text-[#9ca3af] focus:border-[#0f766e] focus:outline-none focus:ring-2 focus:ring-[#0f766e]/15"
              />
            </label>

            <ul className="divide-y divide-[#f3f4f6] rounded-lg border border-[#e5e7eb]">
              {matchingProducts.length === 0 ? (
                <li className="px-3 py-4 text-center text-xs text-[#6b7280]">No products match your search.</li>
              ) : (
                matchingProducts.map((p) => {
                  const alreadyIn = selected.some((s) => s.productId === p.id);
                  return (
                    <li key={p.id} className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[#111827]">{p.name}</div>
                        <div className="truncate text-[11px] text-[#6b7280]">
                          <span className="font-mono">{p.sku}</span> · {p.category}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => addProduct(p.id)}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          alreadyIn
                            ? 'border-[#e5e7eb] bg-[#f9fafb] text-[#374151] hover:bg-[#f3f4f6]'
                            : 'border-[#0f766e] bg-[#0f766e] text-white hover:bg-[#0d625b]'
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

            <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-[#374151]">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={checkPower}
                  onChange={(e) => setCheckPower(e.target.checked)}
                  className="rounded border-[#d1d5db] text-[#0f766e] focus:ring-[#0f766e]"
                />
                Check backup power
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={checkRack}
                  onChange={(e) => setCheckRack(e.target.checked)}
                  className="rounded border-[#d1d5db] text-[#0f766e] focus:ring-[#0f766e]"
                />
                Check rack space
              </label>
            </div>
          </div>
        </div>

        {selected.length > 0 && (
          <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
            <div className="flex items-center justify-between border-b border-[#f3f4f6] px-5 py-3">
              <h3 className="text-sm font-semibold text-[#111827]">
                Selected ({selected.reduce((sum, s) => sum + s.quantity, 0)})
              </h3>
              <button
                type="button"
                onClick={() => setSelected([])}
                className="text-xs font-medium text-[#6b7280] hover:text-[#111827]"
              >
                Clear
              </button>
            </div>
            <ul className="divide-y divide-[#f3f4f6]">
              {selected.map((entry) => {
                const product = productById.get(entry.productId);
                if (!product) return null;
                return (
                  <li key={entry.productId} className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[#111827]">{product.name}</div>
                      <div className="font-mono text-[11px] text-[#6b7280]">{product.sku}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <input
                        type="number"
                        min={1}
                        max={500}
                        aria-label={`Quantity for ${product.name}`}
                        value={entry.quantity}
                        onChange={(e) => updateQty(entry.productId, Number(e.target.value))}
                        className="w-16 rounded-md border border-[#d1d5db] px-2 py-1 text-right text-xs tabular-nums"
                      />
                      <button
                        type="button"
                        aria-label={`Remove ${product.name}`}
                        onClick={() => removeProduct(entry.productId)}
                        className="rounded-md p-1 text-[#9ca3af] hover:bg-[#fef2f2] hover:text-[#b91c1c]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="border-t border-[#f3f4f6] bg-[#f9fafb] px-4 py-3">
              <button
                type="button"
                onClick={() => onSendToSolution(selected)}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0f766e] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0d625b]"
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
                  <p className="mt-0.5 text-xs text-[#374151]">{validation.summary}</p>
                </div>
              </div>
              {validation.powerSummary.totalLoadWatts !== null && (
                <div className="text-right text-xs text-[#374151] tabular-nums">
                  <div className="font-medium">Power load</div>
                  <div className="font-semibold text-[#111827]">
                    {validation.powerSummary.totalLoadWatts} W
                    {validation.powerSummary.upsCapacityWatts > 0
                      ? ` / ${validation.powerSummary.upsCapacityWatts} W UPS`
                      : ''}
                  </div>
                </div>
              )}
            </div>

            <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
              <div className="border-b border-[#f3f4f6] px-5 py-3">
                <h3 className="text-sm font-semibold text-[#111827]">Checks ({validation.checks.length})</h3>
              </div>
              <ul className="divide-y divide-[#f3f4f6]">
                {validation.checks.map((chk) => {
                  const statusClass =
                    chk.status === 'Compatible'
                      ? 'text-[#15803d]'
                      : chk.status === 'Requires Manual Verification'
                        ? 'text-[#b45309]'
                        : chk.status === 'Incompatible'
                          ? 'text-[#b91c1c]'
                          : 'text-[#6b7280]';
                  return (
                    <li key={chk.id} className="flex items-start justify-between gap-4 px-5 py-3 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium text-[#111827]">{chk.title}</div>
                        <p className="mt-0.5 text-[#6b7280]">{chk.detail}</p>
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
              <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
                <div className="border-b border-[#f3f4f6] px-5 py-3">
                  <h3 className="text-sm font-semibold text-[#111827]">
                    Suggested or missing items ({validation.missingComponents.length})
                  </h3>
                </div>
                <ul className="divide-y divide-[#f3f4f6]">
                  {validation.missingComponents.map((miss, idx) => {
                    const matched = miss.sku
                      ? productBySku.get(miss.sku.toLowerCase())
                      : undefined;
                    return (
                      <li key={`${miss.name}-${idx}`} className="flex items-center justify-between gap-3 px-5 py-3 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium text-[#111827]">{miss.name}</div>
                          <div className="mt-0.5 text-[#6b7280]">{miss.reason}</div>
                        </div>
                        {matched && (
                          <button
                            type="button"
                            onClick={() => addProduct(matched.id)}
                            className="shrink-0 rounded-md border border-[#d1d5db] bg-white px-2.5 py-1 text-[11px] font-medium text-[#111827] hover:bg-[#f3f4f6]"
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
              <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
                <div className="border-b border-[#f3f4f6] px-5 py-3">
                  <h3 className="text-sm font-semibold text-[#111827]">
                    Linked product documents ({relatedDocs.length})
                  </h3>
                </div>
                <ul className="divide-y divide-[#f3f4f6]">
                  {relatedDocs.map((doc) => (
                    <li key={doc.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[#111827]">{doc.title}</div>
                        <div className="text-[#6b7280]">{doc.category}</div>
                      </div>
                      {onOpenDocument && (
                        <button
                          type="button"
                          onClick={() => onOpenDocument(doc)}
                          className="shrink-0 text-xs font-medium text-[#0f766e] hover:underline"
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
