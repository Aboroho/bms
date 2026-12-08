'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Loader2, Minus, Package, Plus, Search, ShoppingBag, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatMoney, formatQty } from '@/lib/formatting/money';
import { cn } from '@/lib/utilities/cn';

export interface PickerLine {
  variantId: string;
  productName: string;
  variantName: string | null;
  sku: string;
  attributes: string;
  price: string;
  discountPrice: string | null;
  imageUrl: string | null;
  available: number;
  quantity: string;
  manualUnitPrice?: string;
}

interface PickerVariant {
  variantId: string;
  variantName: string | null;
  sku: string;
  barcode: string | null;
  attributes: string;
  price: string;
  discountPrice: string | null;
  available: number;
}
interface PickerProduct {
  productId: string;
  productName: string;
  sku: string;
  imageUrl: string | null;
  basePrice: string;
  baseDiscountPrice: string | null;
  variants: PickerVariant[];
}

/** E-commerce-style product selector. Adding a variant never closes the selector. */
export function ProductPicker({ storeId, value, onChange, error }: { storeId: string; value: PickerLine[]; onChange: (lines: PickerLine[]) => void; error?: string }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [products, setProducts] = useState<PickerProduct[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const search = useCallback(async (term: string) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams({ q: term });
      if (storeId) params.set('storeId', storeId);
      const response = await fetch(`/api/products/browse?${params}`, { signal: controller.signal });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message ?? 'Could not load products.');
      const rows = payload.data as PickerProduct[];
      setProducts(rows);
      setExpanded(new Set(rows.slice(0, 1).map((row) => row.productId)));
    } catch (caught) {
      if ((caught as Error).name !== 'AbortError') setLoadError((caught as Error).message);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => void search(query), query ? 250 : 0);
    return () => clearTimeout(timer);
  }, [open, query, search]);

  const addVariant = (product: PickerProduct, variant: PickerVariant) => {
    const existing = value.find((line) => line.variantId === variant.variantId);
    if (existing) {
      onChange(value.map((line) => line.variantId === variant.variantId ? { ...line, quantity: String(Number(line.quantity) + 1) } : line));
      return;
    }
    onChange([...value, {
      variantId: variant.variantId,
      productName: product.productName,
      variantName: variant.variantName,
      sku: variant.sku,
      attributes: variant.attributes,
      price: variant.price,
      discountPrice: variant.discountPrice,
      imageUrl: product.imageUrl,
      available: variant.available,
      quantity: '1',
    }]);
  };

  const updateLine = (variantId: string, patch: Partial<PickerLine>) => onChange(value.map((line) => line.variantId === variantId ? { ...line, ...patch } : line));
  const removeLine = (variantId: string) => onChange(value.filter((line) => line.variantId !== variantId));
  const unitPrice = (line: PickerLine) => Number(line.manualUnitPrice || line.discountPrice || line.price);
  const lineTotal = (line: PickerLine) => unitPrice(line) * Number(line.quantity || 0);
  const subtotal = value.reduce((acc, line) => acc + lineTotal(line), 0);
  const totalUnits = value.reduce((acc, line) => acc + Number(line.quantity || 0), 0);

  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" onClick={() => setOpen(true)} className="w-full justify-start text-muted-foreground">
        <ShoppingBag className="size-4" /> Add products{value.length > 0 ? ` · ${value.length} line(s), ${formatQty(totalUnits)} unit(s)` : ''}
      </Button>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      {value.length === 0 ? (
        <div className="rounded-md border border-dashed px-4 py-8 text-center">
          <Package className="mx-auto mb-1.5 size-5 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Browse base products, expand a product and add one or more variants.</p>
        </div>
      ) : (
        <div className="divide-y rounded-md border">
          {value.map((line) => {
            const overAvailable = line.available >= 0 && Number(line.quantity) > line.available;
            return (
              <div key={line.variantId} className="flex flex-wrap items-center gap-2 p-2.5 sm:flex-nowrap">
                {line.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={line.imageUrl} alt="" className="size-9 rounded border object-cover" />
                ) : <div className="grid size-9 place-items-center rounded border bg-muted"><Package className="size-4 text-muted-foreground" /></div>}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{line.productName}</p>
                  <p className="truncate text-2xs text-muted-foreground">{line.sku}{line.attributes ? ` · ${line.attributes}` : ''}</p>
                  {overAvailable ? <p className="text-2xs text-warning">Only {formatQty(line.available)} available — confirmation may place the order On Hold.</p> : null}
                </div>
                <div className="flex items-center gap-1">
                  <Button type="button" variant="outline" size="icon-sm" aria-label="Decrease quantity" onClick={() => updateLine(line.variantId, { quantity: String(Math.max(1, Number(line.quantity) - 1)) })}><Minus className="size-3" /></Button>
                  <Input value={line.quantity} onChange={(event) => updateLine(line.variantId, { quantity: event.target.value.replace(/[^\d.]/g, '') })} className="h-8 w-14 text-center tabular" inputMode="decimal" aria-label={`Quantity for ${line.productName}`} />
                  <Button type="button" variant="outline" size="icon-sm" aria-label="Increase quantity" onClick={() => updateLine(line.variantId, { quantity: String(Number(line.quantity) + 1) })}><Plus className="size-3" /></Button>
                </div>
                <div className="w-24">
                  <Input value={line.manualUnitPrice ?? ''} placeholder={formatMoney(line.discountPrice ?? line.price, 'BDT', { withSymbol: false })} onChange={(event) => updateLine(line.variantId, { manualUnitPrice: event.target.value.replace(/[^\d.]/g, '') })} className="h-8 text-right tabular" inputMode="decimal" aria-label={`Unit price for ${line.productName}`} />
                  {line.manualUnitPrice && Number(line.manualUnitPrice) !== Number(line.price) ? <p className="mt-0.5 text-right text-2xs text-warning">overridden</p> : null}
                </div>
                <div className="w-20 text-right text-sm font-medium tabular">{formatMoney(lineTotal(line))}</div>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${line.productName}`} onClick={() => removeLine(line.variantId)}><X className="size-4 text-muted-foreground" /></Button>
              </div>
            );
          })}
          <div className="flex items-center justify-between bg-muted/40 px-3 py-2 text-sm">
            <span className="text-muted-foreground">{formatQty(totalUnits)} unit(s) · {value.length} line(s)</span>
            <span className="font-medium">Items subtotal <span className="ml-2 tabular">{formatMoney(subtotal)}</span></span>
          </div>
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="xl" className="max-sm:fixed max-sm:inset-0 max-sm:h-[100dvh] max-sm:w-screen max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none">
          <DialogHeader>
            <DialogTitle>Add products</DialogTitle>
            <DialogDescription>Expand a base product to choose variants. The selector stays open while you build the order.</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <div className="relative">
              {loading ? <Loader2 className="absolute left-2.5 top-2.5 size-4 animate-spin text-muted-foreground" /> : <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />}
              <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, SKU or barcode…" className="pl-8" autoFocus />
            </div>
            {loadError ? <p className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{loadError}</p> : null}
            {loading && products.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">Loading catalogue…</p> : null}
            {!loading && !loadError && products.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">No active products match “{query}”.</p> : null}
            <div className="divide-y rounded-md border">
              {products.map((product) => {
                const isOpen = expanded.has(product.productId);
                return (
                  <div key={product.productId}>
                    <button type="button" onClick={() => setExpanded((current) => { const next = new Set(current); if (next.has(product.productId)) next.delete(product.productId); else next.add(product.productId); return next; })} className="flex w-full items-center gap-3 p-3 text-left hover:bg-muted/40" aria-expanded={isOpen}>
                      {isOpen ? <ChevronDown className="size-4 text-muted-foreground" /> : <ChevronRight className="size-4 text-muted-foreground" />}
                      {product.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={product.imageUrl} alt="" className="size-10 rounded border object-cover" />
                      ) : <div className="grid size-10 place-items-center rounded border bg-muted"><Package className="size-5 text-muted-foreground" /></div>}
                      <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{product.productName}</p><p className="text-2xs text-muted-foreground">{product.sku} · {product.variants.length} variant(s)</p></div>
                      <span className="text-sm font-medium">{formatMoney(product.baseDiscountPrice ?? product.basePrice)}</span>
                    </button>
                    {isOpen ? (
                      <div className="border-t bg-muted/20">
                        {product.variants.length === 0 ? <p className="p-3 text-xs text-muted-foreground">No active variants.</p> : product.variants.map((variant) => {
                          const inCart = value.find((line) => line.variantId === variant.variantId);
                          return (
                            <div key={variant.variantId} className="flex flex-wrap items-center gap-3 border-b px-4 py-2.5 last:border-0 sm:pl-11">
                              <div className="min-w-0 flex-1"><p className="text-sm">{variant.variantName || 'Default variant'}</p><p className="text-2xs text-muted-foreground">{variant.sku}{variant.barcode ? ` · ${variant.barcode}` : ''}{variant.attributes ? ` · ${variant.attributes}` : ''}</p></div>
                              <span className={cn('text-2xs', variant.available > 0 ? 'text-muted-foreground' : 'text-destructive')}>{variant.available > 0 ? `${formatQty(variant.available)} in stock` : 'Out of stock'}</span>
                              <span className="w-20 text-right text-sm font-medium">{formatMoney(variant.discountPrice ?? variant.price)}</span>
                              <Button type="button" size="sm" variant={inCart ? 'secondary' : 'default'} onClick={() => addVariant(product, variant)}><Plus className="size-3.5" />{inCart ? `Add another (${inCart.quantity} in order)` : 'Add'}</Button>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </DialogBody>
          <DialogFooter>
            <span className="mr-auto self-center text-xs text-muted-foreground">{value.length} line(s) · {formatQty(totalUnits)} unit(s)</span>
            <Button onClick={() => setOpen(false)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
