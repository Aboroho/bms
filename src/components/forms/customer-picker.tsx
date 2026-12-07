'use client';

import { useEffect, useState } from 'react';
import { Loader2, Search, UserPlus, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { formatMoney } from '@/lib/formatting/money';
import { cn } from '@/lib/utilities/cn';

export interface SelectedCustomer {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  addressLine: string | null;
  area: string | null;
  city: string | null;
  district: string | null;
  postcode: string | null;
  totalOrders?: number;
  totalSpent?: string;
}

interface CustomerSummary {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  addressLine: string | null;
  area: string | null;
  city: string | null;
  district: string | null;
  postcode: string | null;
  totalOrders: number;
  totalSpent: string;
}

/**
 * Customer lookup by phone/name. Choosing a customer locks the identity fields so the
 * order snapshot matches the profile that will receive the history.
 */
export function CustomerPicker({
  value,
  onChange,
  canCreate,
}: {
  value: SelectedCustomer | null;
  onChange: (customer: SelectedCustomer | null) => void;
  canCreate?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CustomerSummary[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (query.trim().length < 2) {
      setResults([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/customers/search?q=${encodeURIComponent(query)}`, { signal: controller.signal });
        const payload = await response.json();
        if (response.ok) setResults(payload.data ?? []);
      } catch (error) {
        if ((error as Error).name !== 'AbortError') setResults([]);
      } finally {
        setLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  if (value) {
    return (
      <div className="flex items-start justify-between gap-2 rounded-md border border-primary/30 bg-primary/5 px-3 py-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{value.name}</p>
          <p className="text-xs text-muted-foreground">
            {value.phone}
            {value.totalOrders !== undefined ? ` · ${value.totalOrders} orders` : ''}
            {value.totalSpent ? ` · ${formatMoney(value.totalSpent)} lifetime` : ''}
          </p>
        </div>
        <Button type="button" variant="ghost" size="icon-sm" onClick={() => onChange(null)} aria-label="Clear customer">
          <X className="size-4" />
        </Button>
      </div>
    );
  }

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
          placeholder="Find existing customer by phone or name (optional)"
          className="pl-8"
        />
      </div>
      {query.trim().length >= 2 && results.length > 0 ? (
        <div className="max-h-52 divide-y overflow-y-auto rounded-md border">
          {results.map((result) => (
            <button
              type="button"
              key={result.id}
              onClick={() => {
                onChange(result);
                setQuery('');
                setResults([]);
              }}
              className={cn('flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-accent')}
            >
              <div className="min-w-0">
                <p className="truncate text-sm">{result.name}</p>
                <p className="text-2xs text-muted-foreground">
                  {result.phone}
                  {result.city ? ` · ${result.city}` : ''}
                </p>
              </div>
              <span className="shrink-0 text-2xs text-muted-foreground">{result.totalOrders} orders</span>
            </button>
          ))}
        </div>
      ) : null}
      {query.trim().length >= 2 && !loading && results.length === 0 ? (
        <p className="flex items-center gap-1 px-1 text-xs text-muted-foreground">
          <UserPlus className="size-3" />
          No customer found — enter the details below and one will be created{canCreate ? '' : ' as a walk-in record'}.
        </p>
      ) : null}
    </div>
  );
}
