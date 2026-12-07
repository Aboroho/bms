'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Package, Search, Trash2 } from 'lucide-react';
import { Input, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { formatMoney, formatQty } from '@/lib/formatting/money';

export interface StockLine {
  variantId: string;
  productName: string;
  sku: string;
  variantLabel: string;
  quantity: string;
  unitCost: string;
  available: number;
  bin?: 'ON_HAND' | 'DAMAGED' | 'AWAITING_INSPECTION';
}

interface SearchResult {
  variantId: string;
  productName: string;
  sku: string;
  variantLabel: string;
  unitCost: string;
  available: number;
}

/**
 * Variant search + editable quantity lines, shared by stock adjustments and transfers.
 * Availability is shown against the store the action targets.
 */
export function StockLineEditor({
  storeId,
  value,
  onChange,
  showCost,
  showBin,
  quantityLabel = 'Quantity',
  error,
}: {
  storeId: string;
  value: StockLine[];
  onChange: (lines: StockLine[]) => void;
  showCost?: boolean;
  showBin?: boolean;
  quantityLabel?: string;
  error?: string;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const search = useCallback(
    async (term: string) => {
      abortRef.current?.abort();
      if (term.trim().length < 2) {
        setResults([]);
        return;
      }
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      try {
        const params = new URLSearchParams({ q: term, mode: 'stock' });
        if (storeId) params.set('storeId', storeId);
        const response = await fetch(`/api/products/search?${params}`, { signal: controller.signal });
        const payload = await response.json();
        if (response.ok) {
          setResults(
            (payload.data ?? []).map((row: Record<string, string | number | null | undefined>) => ({
              variantId: row.variantId,
              productName: row.productName,
              sku: row.sku,
              variantLabel: row.attributes || row.variantName || '',
              unitCost: row.cost ?? '0',
              available: row.available ?? 0,
            })),
          );
          setOpen(true);
        }
      } catch (caught) {
        if ((caught as Error).name !== 'AbortError') setResults([]);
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

  const add = (result: SearchResult) => {
    if (value.some((line) => line.variantId === result.variantId)) {
      setQuery('');
      setOpen(false);
      return;
    }
    onChange([
      ...value,
      {
        variantId: result.variantId,
        productName: result.productName,
        sku: result.sku,
        variantLabel: result.variantLabel,
        quantity: '1',
        unitCost: result.unitCost,
        available: result.available,
        bin: 'ON_HAND',
      },
    ]);
    setQuery('');
    setResults([]);
    setOpen(false);
  };

  const update = (variantId: string, patch: Partial<StockLine>) =>
    onChange(value.map((line) => (line.variantId === variantId ? { ...line, ...patch } : line)));

  return (
    <div className="space-y-2">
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
          placeholder="Search a product or variant to add…"
          className="pl-8"
          autoComplete="off"
        />
        {open && results.length > 0 ? (
          <div className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-md border bg-popover shadow-lg">
            {results.map((result) => (
              <button
                key={result.variantId}
                type="button"
                onClick={() => add(result)}
                className="flex w-full items-center justify-between gap-2 border-b px-3 py-2 text-left last:border-0 hover:bg-accent"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm">{result.productName}</p>
                  <p className="truncate text-2xs text-muted-foreground">
                    {result.sku}
                    {result.variantLabel ? ` · ${result.variantLabel}` : ''}
                  </p>
                </div>
                <span className="shrink-0 text-2xs text-muted-foreground">{formatQty(result.available)} avail.</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}

      {value.length === 0 ? (
        <div className="rounded-md border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          <Package className="mx-auto mb-1.5 size-5" />
          No products added yet.
        </div>
      ) : (
        <div className="divide-y rounded-md border">
          {value.map((line) => (
            <div key={line.variantId} className="flex flex-wrap items-center gap-2 p-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{line.productName}</p>
                <p className="truncate text-2xs text-muted-foreground">
                  {line.sku}
                  {line.variantLabel ? ` · ${line.variantLabel}` : ''} · {formatQty(line.available)} available
                </p>
              </div>
              {showBin ? (
                <Select
                  value={line.bin ?? 'ON_HAND'}
                  onChange={(event) => update(line.variantId, { bin: event.target.value as StockLine['bin'] })}
                  className="h-8 w-[150px] text-xs"
                  aria-label="Bin"
                >
                  <option value="ON_HAND">Saleable</option>
                  <option value="DAMAGED">Damaged</option>
                  <option value="AWAITING_INSPECTION">Awaiting inspection</option>
                </Select>
              ) : null}
              {showCost ? (
                <Input
                  value={line.unitCost}
                  onChange={(event) => update(line.variantId, { unitCost: event.target.value.replace(/[^\d.]/g, '') })}
                  className="h-8 w-24 text-right text-xs tabular"
                  inputMode="decimal"
                  placeholder="unit cost"
                  aria-label="Unit cost"
                />
              ) : null}
              <Input
                value={line.quantity}
                onChange={(event) => update(line.variantId, { quantity: event.target.value.replace(/[^\d.]/g, '') })}
                className="h-8 w-20 text-right tabular"
                inputMode="decimal"
                aria-label={quantityLabel}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => onChange(value.filter((item) => item.variantId !== line.variantId))}
                aria-label="Remove line"
              >
                <Trash2 className="size-3.5 text-muted-foreground" />
              </Button>
            </div>
          ))}
        </div>
      )}
      {value.length > 0 && showCost ? (
        <p className="text-right text-xs text-muted-foreground">
          Estimated value{' '}
          <span className="font-medium text-foreground">
            {formatMoney(value.reduce((acc, line) => acc + Number(line.quantity || 0) * Number(line.unitCost || 0), 0))}
          </span>
        </p>
      ) : null}
    </div>
  );
}
