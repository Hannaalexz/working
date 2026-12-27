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
        className={`relative inline-flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-lg border transition-colors ${
          totalCount > 0
            ? 'border-brand/40 bg-brand-soft text-brand hover:bg-brand-line'
            : 'border-line bg-surface text-muted hover:bg-mist hover:text-ink'
        }`}
      >
        <ShoppingCart className="h-4 w-4" />
        {totalCount > 0 && (
          <span className="absolute -right-1.5 -top-2 inline-flex min-w-[16px] leading-[13px] ring-1 ring-white items-center justify-center rounded-full bg-brand px-1 text-[9px] font-bold text-white shadow-xs">
            {totalCount > 99 ? '99+' : totalCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Solution Cart"
          className="amu-tool-menu absolute right-0 z-40 mt-2 w-[22rem] max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-line bg-surface shadow-xl"
        >
          <div className="flex items-center justify-between gap-2 border-b border-line bg-wash px-4 py-3">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-ink">Solution Cart</h3>
              {totalCount > 0 && (
                <span className="rounded-full bg-brand px-2 py-0.5 text-[10px] font-semibold text-white">
                  {totalCount}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              {totalCount > 0 && (
                <button
                  type="button"
                  onClick={onClear}
                  className="rounded-md px-2 py-1 text-[11px] font-medium text-muted hover:bg-line/60 hover:text-ink"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                aria-label="Close solution cart"
                onClick={() => setOpen(false)}
                className="rounded-md p-1 text-muted hover:bg-line/60 hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {resolvedItems.length === 0 ? (
            <div className="px-4 py-7 text-center">
              <ShoppingCart className="mx-auto mb-2 h-7 w-7 text-edge" />
              <p className="text-xs font-medium text-copy">No products collected yet</p>
              <p className="mt-1 text-[11px] text-muted">
                Use <strong>Collect</strong> on products to group them here and build a solution.
              </p>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onBrowseCatalogue();
                }}
                className="mt-3 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-mist"
              >
                Browse Product Catalogue
              </button>
            </div>
          ) : (
            <>
              <ul className="max-h-72 divide-y divide-mist overflow-y-auto px-4">
                {resolvedItems.map(({ product, quantity }) => (
                  <li key={product.id} className="flex items-start justify-between gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-ink">{product.name}</div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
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
                      <div className="inline-flex items-center rounded-md border border-line bg-wash">
                        <button
                          type="button"
                          aria-label={`Decrease quantity of ${product.name}`}
                          onClick={() => onUpdateQty(product.id, -1)}
                          className="p-1 text-muted hover:text-ink"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="min-w-[1.5rem] text-center text-[11px] font-semibold tabular-nums text-ink">
                          {quantity}
                        </span>
                        <button
                          type="button"
                          aria-label={`Increase quantity of ${product.name}`}
                          onClick={() => onUpdateQty(product.id, 1)}
                          className="p-1 text-muted hover:text-ink"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove ${product.name}`}
                        onClick={() => onRemoveItem(product.id)}
                        className="rounded-md p-1 text-quiet hover:bg-danger-soft hover:text-danger"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="border-t border-line bg-wash px-4 py-3">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onBuildSolution();
                  }}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-dark"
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
