'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { PackageCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { receiveReturnWithDispositionAction } from '@/server/actions/return-actions';

export interface ReceivableReturnLine {
  returnItemId: string;
  productName: string;
  sku: string;
  requestedQuantity: string;
  receivedQuantity: string;
  outstandingQuantity: string;
}

export function ReturnReceiptDialog({
  open,
  onOpenChange,
  returnId,
  reference,
  lines,
  stores,
  defaultStoreId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnId: string;
  reference: string;
  lines: ReceivableReturnLine[];
  stores: Array<{ id: string; name: string }>;
  defaultStoreId: string;
}) {
  const router = useRouter();
  const [storeId, setStoreId] = useState(defaultStoreId);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [dispositions, setDispositions] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const idempotencyKey = useRef('');

  function submit() {
    setError(null);
    const items = lines
      .filter((line) => Number(quantities[line.returnItemId] ?? 0) > 0)
      .map((line) => ({ returnItemId: line.returnItemId, quantity: quantities[line.returnItemId], disposition: dispositions[line.returnItemId] }));
    if (!items.length) return setError('Enter the quantity physically received.');
    if (!storeId) return setError('Select the receiving store.');
    if (items.some((item) => !item.disposition)) return setError('Choose a stock disposition for every received quantity.');
    if (items.some((item) => Number(item.quantity) > Number(lines.find((line) => line.returnItemId === item.returnItemId)!.outstandingQuantity))) {
      return setError('A received quantity exceeds the amount still expected.');
    }
    startTransition(async () => {
      try {
        if (!idempotencyKey.current) idempotencyKey.current = crypto.randomUUID();
        const result = await receiveReturnWithDispositionAction({ returnId, idempotencyKey: idempotencyKey.current, storeId, notes, items });
        if (!result.ok) {
          setError(result.message);
          toast.error(result.message);
          return;
        }
        toast.success(result.message ?? 'Return received.');
        setQuantities({});
        setDispositions({});
        setNotes('');
        idempotencyKey.current = '';
        onOpenChange(false);
        router.refresh();
      } catch {
        setError('Could not reach the server. Your receipt details have been preserved.');
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl" className="max-sm:h-[100dvh] max-sm:w-screen max-sm:max-w-none max-sm:rounded-none max-sm:top-0 max-sm:left-0 max-sm:translate-x-0 max-sm:translate-y-0">
        <DialogHeader>
          <DialogTitle>Receive returned item — {reference}</DialogTitle>
          <DialogDescription>Physical receipt and stock disposition are recorded together. Only Sellable units increase available inventory.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div className="max-w-sm space-y-1.5">
            <Label htmlFor="receipt-store">Receiving store</Label>
            <Select id="receipt-store" value={storeId} onChange={(event) => setStoreId(event.target.value)}>
              <option value="">Select store…</option>
              {stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
            </Select>
          </div>
          <div className="space-y-3">
            {lines.map((line) => (
              <div key={line.returnItemId} className="rounded-lg border p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium">{line.productName}</p>
                    <p className="text-xs text-muted-foreground">{line.sku}</p>
                    <p className="mt-1 text-2xs text-muted-foreground">Requested {line.requestedQuantity} · already received {line.receivedQuantity} · remaining {line.outstandingQuantity}</p>
                  </div>
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor={`receipt-qty-${line.returnItemId}`}>Quantity received now</Label>
                    <Input
                      id={`receipt-qty-${line.returnItemId}`}
                      type="number"
                      min="0"
                      max={Number(line.outstandingQuantity)}
                      step="0.001"
                      inputMode="decimal"
                      value={quantities[line.returnItemId] ?? ''}
                      onChange={(event) => setQuantities((current) => ({ ...current, [line.returnItemId]: event.target.value }))}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`disposition-${line.returnItemId}`}>Stock disposition (required)</Label>
                    <Select
                      id={`disposition-${line.returnItemId}`}
                      value={dispositions[line.returnItemId] ?? ''}
                      onChange={(event) => setDispositions((current) => ({ ...current, [line.returnItemId]: event.target.value }))}
                    >
                      <option value="">Select disposition…</option>
                      <option value="SELLABLE">Sellable — return to available stock</option>
                      <option value="DAMAGED">Damaged — damaged stock only</option>
                      <option value="NON_SELLABLE">Non-sellable — never available for sale</option>
                    </Select>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="receipt-notes">Receipt notes (optional)</Label>
            <Textarea id="receipt-notes" value={notes} onChange={(event) => setNotes(event.target.value)} rows={2} />
          </div>
          {error ? <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
          <Button onClick={submit} loading={pending} disabled={!lines.length}>
            <PackageCheck className="size-4" /> Confirm physical receipt
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
