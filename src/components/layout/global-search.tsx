'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Boxes, Building2, Loader2, Package, Receipt, RotateCcw, Search, ShoppingCart, Truck, Users, Wallet } from 'lucide-react';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utilities/cn';

interface SearchResult {
  id: string;
  category: string;
  title: string;
  subtitle: string;
  href: string;
}

const CATEGORY_ICONS: Record<string, typeof Search> = {
  Orders: ShoppingCart,
  Customers: Users,
  Products: Package,
  Suppliers: Building2,
  Purchases: Receipt,
  Payments: Wallet,
  Courier: Truck,
  Returns: RotateCcw,
};

export function GlobalSearch() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen(true);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    const term = query.trim();
    if (!open || term.length < 2) {
      setResults([]);
      setError(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(term)}`, { signal: controller.signal });
        const payload = (await response.json()) as { data?: SearchResult[]; error?: { message?: string } };
        if (!response.ok) throw new Error(payload.error?.message ?? 'Search is temporarily unavailable.');
        setResults(payload.data ?? []);
      } catch (searchError) {
        if (searchError instanceof Error && searchError.name === 'AbortError') return;
        setError(searchError instanceof Error ? searchError.message : 'Search is temporarily unavailable.');
        setResults([]);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  function close() {
    setOpen(false);
    setQuery('');
    setResults([]);
    setError(null);
  }

  const grouped = results.reduce<Record<string, SearchResult[]>>((accumulator, result) => {
    (accumulator[result.category] ??= []).push(result);
    return accumulator;
  }, {});

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-8 items-center gap-2 rounded-md border bg-background px-2 text-xs text-muted-foreground transition-colors hover:bg-muted sm:px-3"
        aria-label="Global search"
      >
        <Search className="size-4" />
        <span className="hidden lg:inline">Search anything…</span>
        <kbd className="hidden rounded border bg-muted px-1.5 py-0.5 text-2xs lg:inline">Ctrl K</kbd>
      </button>
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <DialogContent size="lg" className="max-h-[80vh] max-w-2xl">
          <DialogHeader className="pr-12">
            <DialogTitle>Global search</DialogTitle>
            <DialogDescription>Search records you have permission to access. Press Ctrl or Command + K from anywhere.</DialogDescription>
          </DialogHeader>
          <div className="border-b px-4 py-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={inputRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && results[0]) router.push(results[0].href);
                  if (event.key === 'Escape') close();
                }}
                placeholder="Order, phone, SKU, supplier, payment or tracking ID…"
                className="pl-9"
                aria-label="Search query"
              />
              {loading ? <Loader2 className="absolute right-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" /> : null}
            </div>
          </div>
          <DialogBody className="p-2">
            {query.trim().length < 2 ? (
              <div className="px-3 py-10 text-center text-sm text-muted-foreground">Enter at least two characters to search across ROMS.</div>
            ) : error ? (
              <div role="alert" className="mx-3 my-4 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</div>
            ) : results.length === 0 && !loading ? (
              <div className="px-3 py-10 text-center text-sm text-muted-foreground">No matching records found in the areas you can access.</div>
            ) : (
              <div className="space-y-3">
                {Object.entries(grouped).map(([category, items]) => (
                  <section key={category}>
                    <h3 className="px-3 py-1 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">{category}</h3>
                    {items.map((result) => {
                      const Icon = CATEGORY_ICONS[category] ?? Boxes;
                      return (
                        <Link
                          key={`${result.category}-${result.id}`}
                          href={result.href}
                          onClick={close}
                          className={cn('flex items-center gap-3 rounded-md px-3 py-2 text-sm hover:bg-muted focus:bg-muted focus:outline-none')}
                        >
                          <Icon className="size-4 shrink-0 text-muted-foreground" />
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{result.title}</span>
                            <span className="block truncate text-xs text-muted-foreground">{result.subtitle}</span>
                          </span>
                        </Link>
                      );
                    })}
                  </section>
                ))}
              </div>
            )}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}
