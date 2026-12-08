'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Minus, Package, Plus, Search, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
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

interface SearchResult {
  variantId: string;
  productName: string;
  variantName: string | null;
  sku: string;
  attributes: string;
  price: string;
  discountPrice: string | null;
  imageUrl: string | null;
  available: number;
}

/**
 * Catalogue typeahead + cart lines for the order builder.
 *
 * Availability shown here is advisory — the server re-checks and reserves stock
 * authoritatively at confirmation time.
 */
export function ProductPicker({
  storeId,
  value,
  onChange,
  error,
  canOverridePrice = false,
  onAddFee: _onAddFee,
}: {
  storeId: string;
  value: PickerLine[];
  onChange: (lines: PickerLine[]) => void;
  error?: string;
  canOverridePrice?: boolean;
  onAddFee?: (label: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  const search = useCallback(
    async (term: string) => {
      abortRef.current?.abort();
      if (term.trim().length < 2) {
        setResults([]);
        setLoading(false);
        return;
      }
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      try {
        const params = new URLSearchParams({ q: term });
        if (storeId) params.set('storeId', storeId);
        const response = await fetch(`/api/products/search?${params}`, { signal: controller.signal });
        const payload = await response.json();
        if (response.ok) {
          setResults(payload.data ?? []);
          setOpen(true);
          setHighlight(0);
        }
      } catch (error) {
        if ((error as Error).name !== 'AbortError') setResults([]);
      } finally {
        setLoading(false);
      }
    },
    [storeId],
  );

  useEffect(() => {
    const timer = setTimeout(() => search(query), 250);
    return () => clearTimeout(timer);
  }, [query, search]);

  const addLine = (result: SearchResult) => {
    const existing = value.find((line) => line.variantId === result.variantId);
    if (existing) {
      updateLine(result.variantId, { quantity: String(Number(existing.quantity) + 1) });
    } else {
      onChange([
        ...value,
        {
          variantId: result.variantId,
          productName: result.productName,
          variantName: result.variantName,
          sku: result.sku,
          attributes: result.attributes,
          price: result.price,
          discountPrice: result.discountPrice,
          imageUrl: result.imageUrl,
          available: result.available,
          quantity: '1',
        },
      ]);
    }
    setQuery('');
    setResults([]);
    setOpen(false);
  };

  const updateLine = (variantId: string, patch: Partial<PickerLine>) => {
    onChange(value.map((line) => (line.variantId === variantId ? { ...line, ...patch } : line)));
  };

  const removeLine = (variantId: string) => onChange(value.filter((line) => line.variantId !== variantId));

  const unitPrice = (line: PickerLine) => Number(line.manualUnitPrice || line.discountPrice || line.price);
  const lineTotal = (line: PickerLine) => unitPrice(line) * Number(line.quantity || 0);
  const subtotal = value.reduce((acc, line) => acc + lineTotal(line), 0);

  return (
    <div className="space-y-2">
      <div className="relative">
        <div className="relative">
          {loading ? (
            <Loader2 className="absolute left-2.5 top-2.5 size-4 animate-spin text-muted-foreground" />
          ) : (
            <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          )}
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onFocus={() => results.length && setOpen(true)}
            onKeyDown={(event) => {
              if (!open || results.length === 0) return;
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setHighlight((h) => Math.min(h + 1, results.length - 1));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setHighlight((h) => Math.max(h - 1, 0));
              } else if (event.key === 'Enter') {
                event.preventDefault();
                addLine(results[highlight]);
              } else if (event.key === 'Escape') {
                setOpen(false);
              }
            }}
            placeholder="Search products by name, SKU or barcode…"
            className="pl-8"
            aria-expanded={open}
            aria-controls="product-search-results"
            aria-invalid={!!error}
            autoComplete="off"
          />
        </div>

        {open && results.length > 0 ? (
          <div
            id="product-search-results"
            role="listbox"
            className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-md border bg-popover shadow-lg"
          >
            {results.map((result, index) => {
              const price = result.discountPrice ?? result.price;
              return (
                <button
                  type="button"
                  key={result.variantId}
                  role="option"
                  aria-selected={index === highlight}
                  onMouseEnter={() => setHighlight(index)}
                  onClick={() => addLine(result)}
                  className={cn(
                    'flex w-full items-center gap-2.5 border-b px-3 py-2 text-left last:border-0',
                    index === highlight && 'bg-accent',
                  )}
                >
                  {result.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={result.imageUrl} alt="" className="size-8 rounded border object-cover" />
                  ) : (
                    <div className="grid size-8 place-items-center rounded border bg-muted">
                      <Package className="size-4 text-muted-foreground" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{result.productName}</p>
                    <p className="truncate text-2xs text-muted-foreground">
                      {result.sku}
                      {result.attributes ? ` · ${result.attributes}` : ''}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-medium">{formatMoney(price)}</p>
                    <p className={cn('text-2xs', result.available > 0 ? 'text-muted-foreground' : 'text-destructive')}>
                      {result.available > 0 ? `${formatQty(result.available)} in stock` : 'Out of stock'}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        ) : null}
        {open && query.length >= 2 && !loading && results.length === 0 ? (
          <div className="absolute z-20 mt-1 w-full rounded-md border bg-popover px-3 py-4 text-center text-sm text-muted-foreground shadow-lg">
            No products match “{query}”.
          </div>
        ) : null}
      </div>

      {error ? <p className="text-xs text-destructive">{error}</p> : null}

      {value.length === 0 ? (
        <div className="rounded-md border border-dashed px-4 py-8 text-center">
          <Package className="mx-auto mb-1.5 size-5 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Search above to add products to this order.</p>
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
                ) : (
                  <div className="grid size-9 place-items-center rounded border bg-muted">
                    <Package className="size-4 text-muted-foreground" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{line.productName}</p>
                  <p className="truncate text-2xs text-muted-foreground">
                    {line.sku}
                    {line.attributes ? ` · ${line.attributes}` : ''}
                  </p>
                  {overAvailable ? (
                    <p className="text-2xs text-warning">
                      Only {formatQty(line.available)} in stock — the order will go on hold if not available.
                    </p>
                  ) : null}
                </div>

                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    aria-label="Decrease quantity"
                    onClick={() =>
                      updateLine(line.variantId, { quantity: String(Math.max(1, Number(line.quantity) - 1)) })
                    }
                  >
                    <Minus className="size-3" />
                  </Button>
                  <Input
                    value={line.quantity}
                    onChange={(event) => updateLine(line.variantId, { quantity: event.target.value.replace(/[^\d.]/g, '') })}
                    className="h-8 w-14 text-center tabular"
                    inputMode="decimal"
                    aria-label={`Quantity for ${line.productName}`}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    aria-label="Increase quantity"
                    onClick={() => updateLine(line.variantId, { quantity: String(Number(line.quantity) + 1) })}
                  >
                    <Plus className="size-3" />
                  </Button>
                </div>

                <div className="w-24">
                  {canOverridePrice ? (
                    <>
                      <Input
                        value={line.manualUnitPrice ?? ''}
                        placeholder={formatMoney(line.discountPrice ?? line.price, 'BDT', { withSymbol: false })}
                        onChange={(event) =>
                          updateLine(line.variantId, { manualUnitPrice: event.target.value.replace(/[^\d.]/g, '') })
                        }
                        className="h-8 text-right tabular"
                        inputMode="decimal"
                        aria-label={`Unit price for ${line.productName}`}
                      />
                      {line.manualUnitPrice && Number(line.manualUnitPrice) !== Number(line.price) ? (
                        <p className="mt-0.5 text-right text-2xs text-warning">overridden</p>
                      ) : null}
                    </>
                  ) : (
                    <p className="text-right text-xs tabular">{formatMoney(line.discountPrice ?? line.price)}</p>
                  )}
                </div>

                <div className="w-20 text-right text-sm font-medium tabular">{formatMoney(lineTotal(line))}</div>

                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${line.productName}`}
                  onClick={() => removeLine(line.variantId)}
                >
                  <X className="size-4 text-muted-foreground" />
                </Button>
              </div>
            );
          })}
          <div className="flex items-center justify-between bg-muted/40 px-3 py-2 text-sm">
            <span className="text-muted-foreground">
              {value.reduce((acc, line) => acc + Number(line.quantity || 0), 0)} unit(s) · {value.length} line(s)
            </span>
            <span className="font-medium">
              Items subtotal <span className="ml-2 tabular">{formatMoney(subtotal)}</span>
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
