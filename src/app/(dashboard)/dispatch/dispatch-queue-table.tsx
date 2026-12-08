'use client';

import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Check, ExternalLink, Send } from 'lucide-react';
import { Money } from '@/components/shared/money';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatStamp } from '@/lib/formatting/date';
import { submitOrdersAction } from '@/server/actions/courier-actions';

export interface DispatchOrder {
  id: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  address: string;
  orderType: string;
  amount: string;
  createdAt: string;
  store: string;
  itemCount: number;
}

export function DispatchQueueTable({ rows, canSubmit }: { rows: DispatchOrder[]; canSubmit: boolean }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Array<{ orderNumber: string; ok: boolean; message: string }>>([]);
  const allSelected = rows.length > 0 && rows.every((row) => selected.includes(row.id));

  const toggle = (id: string, checked: boolean) => setSelected((previous) => checked ? [...new Set([...previous, id])] : previous.filter((value) => value !== id));
  const toggleAll = () => setSelected(allSelected ? [] : rows.map((row) => row.id));

  const submit = async () => {
    if (!selected.length) return;
    setBusy(true);
    setResults([]);
    const result = await submitOrdersAction(selected);
    setBusy(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    setResults(result.data.results);
    setSelected([]);
    toast.success(result.message ?? 'Courier submission finished.');
  };

  return (
    <>
      {canSubmit ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/20 px-3 py-2">
          <p className="text-xs text-muted-foreground">{selected.length} selected · select up to 50 for one safe batch</p>
          <Button size="sm" onClick={submit} loading={busy} disabled={!selected.length || selected.length > 50}>
            <Send className="size-4" /> Submit selected to Steadfast
          </Button>
        </div>
      ) : null}
      {results.length ? (
        <div className="space-y-1 border-b bg-muted/20 p-3" aria-live="polite">
          <p className="text-xs font-semibold">Submission results</p>
          {results.map((result) => (
            <p key={`${result.orderNumber}-${result.message}`} className={`text-xs ${result.ok ? 'text-success' : 'text-destructive'}`}>
              {result.ok ? <Check className="mr-1 inline size-3.5" /> : null}<span className="font-mono">{result.orderNumber}</span> — {result.message}
            </p>
          ))}
        </div>
      ) : null}
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              {canSubmit ? <TableHead className="w-10"><Checkbox checked={allSelected} onCheckedChange={toggleAll} aria-label="Select all eligible orders" /></TableHead> : null}
              <TableHead>Order</TableHead>
              <TableHead>Customer & address</TableHead>
              <TableHead>Store / type</TableHead>
              <TableHead>Items</TableHead>
              <TableHead className="text-right">Collectable</TableHead>
              {canSubmit ? <TableHead className="w-14" /> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                {canSubmit ? <TableCell><Checkbox checked={selected.includes(row.id)} onCheckedChange={(checked) => toggle(row.id, checked === true)} aria-label={`Select ${row.orderNumber}`} /></TableCell> : null}
                <TableCell><Link href={`/orders/${row.id}`} className="font-medium text-primary hover:underline">{row.orderNumber}</Link><span className="block text-2xs text-muted-foreground">{formatStamp(row.createdAt)}</span></TableCell>
                <TableCell className="max-w-[360px]"><p className="truncate text-sm font-medium">{row.customerName} · {row.customerPhone}</p><p className="line-clamp-2 text-2xs text-muted-foreground">{row.address}</p></TableCell>
                <TableCell className="text-xs">{row.store}<span className="block text-2xs text-muted-foreground">{row.orderType.replaceAll('_', ' ').toLowerCase()}</span></TableCell>
                <TableCell className="text-xs tabular">{row.itemCount} line(s)</TableCell>
                <TableCell className="text-right"><Money value={row.amount} /></TableCell>
                {canSubmit ? <TableCell><Button asChild variant="ghost" size="icon-sm" aria-label={`Open ${row.orderNumber}`}><Link href={`/orders/${row.id}`}><ExternalLink className="size-3.5" /></Link></Button></TableCell> : null}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
