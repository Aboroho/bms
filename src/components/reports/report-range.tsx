'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useTransition } from 'react';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Download, Loader2 } from 'lucide-react';

/** Date range + store filter for every report. State lives in the URL so reports are shareable. */
export function ReportRange({
  from,
  to,
  storeId,
  stores,
  extra,
  allowAllStores = true,
  showDates = true,
  exportHref,
  canExport,
}: {
  from: string;
  to: string;
  storeId: string;
  stores: Array<{ id: string; code: string; name: string }>;
  extra?: Record<string, string>;
  allowAllStores?: boolean;
  showDates?: boolean;
  /** CSV endpoint for this report. Omit when no exporter exists rather than offering a dead button. */
  exportHref?: string;
  canExport?: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  const dateInputValue = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

  const apply = useCallback(
    (patch: Record<string, string>) => {
      const next = new URLSearchParams(params.toString());
      for (const [key, value] of Object.entries(patch)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      startTransition(() => router.push(`?${next.toString()}`));
    },
    [params, router],
  );

  return (
    <div className="flex flex-wrap items-end gap-2 rounded-md border bg-card p-2.5">
      {showDates ? (
        <>
          <div className="space-y-1">
            <Label className="text-2xs">From</Label>
            <Input type="date" value={from} onChange={(event) => apply({ from: event.target.value })} className="h-8 w-[150px] text-xs" />
          </div>
          <div className="space-y-1">
            <Label className="text-2xs">To</Label>
            <Input type="date" value={to} onChange={(event) => apply({ to: event.target.value })} className="h-8 w-[150px] text-xs" />
          </div>
        </>
      ) : null}
      <div className="space-y-1">
        <Label className="text-2xs">Store</Label>
        <Select value={storeId} onChange={(event) => apply({ storeId: event.target.value })} className="h-8 w-[190px] text-xs">
          <option value="" disabled={!allowAllStores}>{allowAllStores ? 'All stores' : 'Select a store'}</option>
          {stores.map((store) => (
            <option key={store.id} value={store.id}>
              {store.code} — {store.name}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex items-center gap-1.5 pb-1">
        {showDates ? (
          <>
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-2xs"
              onClick={() => {
                const now = new Date();
                apply({ from: dateInputValue(new Date(now.getFullYear(), now.getMonth(), 1)), to: dateInputValue(now) });
              }}
            >
              This month
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 text-2xs"
              onClick={() => {
                const now = new Date();
                apply({
                  from: dateInputValue(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
                  to: dateInputValue(new Date(now.getFullYear(), now.getMonth(), 0)),
                });
              }}
            >
              Last month
            </Button>
          </>
        ) : null}
        {pending ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" /> : null}
        {exportHref && canExport ? (
          <Button asChild variant="outline" size="sm" className="h-8 text-2xs">
            <a
              href={`${exportHref}?from=${from}&to=${to}${storeId ? `&storeId=${storeId}` : ''}`}
              download
            >
              <Download className="size-3.5" /> CSV
            </a>
          </Button>
        ) : null}
      </div>
      {extra ? <span className="hidden">{Object.keys(extra).join()}</span> : null}
    </div>
  );
}
