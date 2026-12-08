'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utilities/cn';

interface SearchResult {
  id: string;
  label: string;
  detail: string;
  type: string;
  href: string;
}

export function GlobalSearch() {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      setResults([]);
      setOpen(false);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(term)}`, { signal: controller.signal });
        const payload = await response.json();
        if (response.ok) {
          setResults((payload.data ?? []) as SearchResult[]);
          setOpen(true);
          setActiveIndex(0);
        } else {
          setResults([]);
          setOpen(true);
        }
      } catch (error) {
        if ((error as Error).name !== 'AbortError') {
          setResults([]);
          setOpen(true);
        }
      } finally {
        setLoading(false);
      }
    }, 220);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  useEffect(() => {
    const closeOnOutside = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutside);
    return () => document.removeEventListener('mousedown', closeOnOutside);
  }, []);

  const openResult = (result: SearchResult) => {
    setOpen(false);
    setQuery('');
    router.push(result.href);
  };

  return (
    <div ref={wrapperRef} className="relative hidden w-full max-w-md md:block">
      {loading ? (
        <Loader2 className="pointer-events-none absolute left-2.5 top-2.5 size-4 animate-spin text-muted-foreground" />
      ) : (
        <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
      )}
      <Input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onFocus={() => results.length > 0 && setOpen(true)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false);
          if (event.key === 'ArrowDown' && results.length) {
            event.preventDefault();
            setActiveIndex((value) => Math.min(value + 1, results.length - 1));
          }
          if (event.key === 'ArrowUp' && results.length) {
            event.preventDefault();
            setActiveIndex((value) => Math.max(value - 1, 0));
          }
          if (event.key === 'Enter' && results[activeIndex]) {
            event.preventDefault();
            openResult(results[activeIndex]);
          }
        }}
        placeholder="Search orders, products, customers…"
        className="h-9 bg-muted/50 pl-8 text-sm"
        role="combobox"
        aria-expanded={open}
        aria-controls="global-search-results"
        aria-autocomplete="list"
        autoComplete="off"
      />
      {open ? (
        <div id="global-search-results" role="listbox" className="absolute left-0 right-0 top-full z-50 mt-1 max-h-[min(70vh,28rem)] overflow-y-auto rounded-lg border bg-popover p-1 shadow-xl">
          {results.length ? (
            results.map((result, index) => (
              <button
                type="button"
                key={`${result.type}-${result.id}`}
                role="option"
                aria-selected={index === activeIndex}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => openResult(result)}
                className={cn('flex w-full items-start justify-between gap-3 rounded-md px-3 py-2 text-left', index === activeIndex && 'bg-accent')}
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{result.label}</span>
                  <span className="block truncate text-2xs text-muted-foreground">{result.detail}</span>
                </span>
                <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">{result.type}</span>
              </button>
            ))
          ) : (
            <p className="px-3 py-5 text-center text-xs text-muted-foreground">
              {loading ? 'Searching records…' : 'No matching records you can access.'}
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}
