import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Minus, Plus, ShoppingCart, Trash2, X } from 'lucide-react';
import type { FilteredProduct } from '../types/enterprise.ts';

export interface SolutionCartItem {
  productId: string;
  quantity: number;
}

interface SolutionCartMenuProps {
  items: SolutionCartItem[];
  products: FilteredProduct[];
  onUpdateQty: (productId: string, delta: number) => void;
  onRemoveItem: (productId: string) => void;
  onClear: () => void;
  onBuildSolution: () => void;
  onBrowseCatalogue: () => void;
}

export const SolutionCartMenu: React.FC<SolutionCartMenuProps> = ({
  items,
  products,
  onUpdateQty,
  onRemoveItem,
  onClear,
  onBuildSolution,
  onBrowseCatalogue,
}) => {
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  const productById = useMemo(() => {
    const map = new Map<string, FilteredProduct>();
    for (const p of products) map.set(p.id, p);
    return map;
  }, [products]);

  const resolvedItems = useMemo(
    () =>
      items
        .map((item) => ({
          ...item,
          product: productById.get(item.productId),
        }))
        .filter((entry): entry is { productId: string; quantity: number; product: FilteredProduct } =>
          Boolean(entry.product),
        ),
    [items, productById],
  );

  const totalCount = resolvedItems.length;

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: PointerEvent) => {
      if (!panelRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        aria-label={`Solution cart (${totalCount} collected)`}
        aria-expanded={open}
        title="Solution Cart"
        onClick={() => setOpen((v) => !v)}
        className={`relative inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
          totalCount > 0
            ? 'border-[#0f766e]/40 bg-[#f0fdfa] text-[#0f766e] hover:bg-[#ccfbf1]'
            : 'border-[#e5e7eb] bg-white text-[#6b7280] hover:bg-[#f3f4f6] hover:text-[#111827]'
        }`}
      >
        <ShoppingCart className="h-4 w-4" />
        {totalCount > 0 && (
          <span className="absolute -right-1.5 -top-1.5 inline-flex min-w-[18px] items-center justify-center rounded-full bg-[#0f766e] px-1 text-[10px] font-bold text-white shadow-xs">
            {totalCount > 99 ? '99+' : totalCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Solution Cart"
          className="absolute right-0 z-40 mt-2 w-[22rem] max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-[#e5e7eb] bg-white shadow-xl"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#e5e7eb] bg-[#f9fafb] px-4 py-3">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-[#111827]">Solution Cart</h3>
              {totalCount > 0 && (
                <span className="rounded-full bg-[#0f766e] px-2 py-0.5 text-[10px] font-semibold text-white">
                  {totalCount}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              {totalCount > 0 && (
                <button
                  type="button"
                  onClick={onClear}
                  className="rounded-md px-2 py-1 text-[11px] font-medium text-[#6b7280] hover:bg-[#e5e7eb]/60 hover:text-[#111827]"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                aria-label="Close solution cart"
                onClick={() => setOpen(false)}
                className="rounded-md p-1 text-[#6b7280] hover:bg-[#e5e7eb]/60 hover:text-[#111827]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {resolvedItems.length === 0 ? (
            <div className="px-4 py-7 text-center">
              <ShoppingCart className="mx-auto mb-2 h-7 w-7 text-[#d1d5db]" />
              <p className="text-xs font-medium text-[#374151]">No products collected yet</p>
              <p className="mt-1 text-[11px] text-[#6b7280]">
                Use <strong>Collect</strong> on products to group them here and build a solution.
              </p>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onBrowseCatalogue();
                }}
                className="mt-3 rounded-lg border border-[#d1d5db] bg-white px-3 py-1.5 text-xs font-medium text-[#111827] hover:bg-[#f3f4f6]"
              >
                Browse Product Catalogue
              </button>
            </div>
          ) : (
            <>
              <ul className="max-h-72 divide-y divide-[#f3f4f6] overflow-y-auto px-4">
                {resolvedItems.map(({ product, quantity }) => (
                  <li key={product.id} className="flex items-start justify-between gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-[#111827]">{product.name}</div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#6b7280]">
                        <span className="font-mono">{product.sku}</span>
                        {product.brand && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{product.brand}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <div className="inline-flex items-center rounded-md border border-[#e5e7eb] bg-[#f9fafb]">
                        <button
                          type="button"
                          aria-label={`Decrease quantity of ${product.name}`}
                          onClick={() => onUpdateQty(product.id, -1)}
                          className="p-1 text-[#6b7280] hover:text-[#111827]"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="min-w-[1.5rem] text-center text-[11px] font-semibold tabular-nums text-[#111827]">
                          {quantity}
                        </span>
                        <button
                          type="button"
                          aria-label={`Increase quantity of ${product.name}`}
                          onClick={() => onUpdateQty(product.id, 1)}
                          className="p-1 text-[#6b7280] hover:text-[#111827]"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove ${product.name}`}
                        onClick={() => onRemoveItem(product.id)}
                        className="rounded-md p-1 text-[#9ca3af] hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="border-t border-[#e5e7eb] bg-[#f9fafb] px-4 py-3">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onBuildSolution();
                  }}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0f766e] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0d625b]"
                >
                  Build Solution ({totalCount})
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
