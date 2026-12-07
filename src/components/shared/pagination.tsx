'use client';

import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utilities/cn';

/**
 * Server-side pagination controls. Page state lives in the URL so results are shareable
 * and the browser never holds the full dataset.
 */
export function Pagination({
  page,
  pageCount,
  total,
  pageSize,
  basePath,
  searchParams,
  className,
}: {
  page: number;
  pageCount: number;
  total: number;
  pageSize: number;
  basePath: string;
  searchParams?: Record<string, string | undefined>;
  className?: string;
}) {
  const buildHref = (targetPage: number) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(searchParams ?? {})) {
      if (value !== undefined && value !== '' && key !== 'page') params.set(key, value);
    }
    if (targetPage > 1) params.set('page', String(targetPage));
    const qs = params.toString();
    return qs ? `${basePath}?${qs}` : basePath;
  };

  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);

  return (
    <div className={cn('flex flex-col items-center justify-between gap-3 border-t px-3 py-3 sm:flex-row', className)}>
      <p className="text-xs text-muted-foreground">
        Showing <span className="font-medium text-foreground">{first}</span>–
        <span className="font-medium text-foreground">{last}</span> of{' '}
        <span className="font-medium text-foreground">{total.toLocaleString()}</span>
      </p>
      <div className="flex items-center gap-1">
        <Button asChild variant="outline" size="sm" aria-disabled={page <= 1} className={page <= 1 ? 'pointer-events-none opacity-50' : ''}>
          <Link href={buildHref(page - 1)} aria-label="Previous page">
            <ChevronLeft className="size-4" /> Prev
          </Link>
        </Button>
        <span className="px-2 text-xs text-muted-foreground">
          Page {page} of {pageCount}
        </span>
        <Button
          asChild
          variant="outline"
          size="sm"
          aria-disabled={page >= pageCount}
          className={page >= pageCount ? 'pointer-events-none opacity-50' : ''}
        >
          <Link href={buildHref(page + 1)} aria-label="Next page">
            Next <ChevronRight className="size-4" />
          </Link>
        </Button>
      </div>
    </div>
  );
}
