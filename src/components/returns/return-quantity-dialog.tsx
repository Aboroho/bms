'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { createReturnAction } from '@/server/actions/return-actions';

export interface ReturnableLine {
  orderItemId: string;
  productName: string;
  sku: string;
  attributes: string | null;
  orderedQuantity: string;
  eligibleQuantity: string;
}

const REASONS = ['Wrong size', 'Wrong product', 'Damaged product', 'Customer changed mind', 'Delivery issue', 'Other'];

export function ReturnQuantityDialog({
  open,
  onOpenChange,
  orderId,
  lines,
  initialLineId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderId: string;
  lines: ReturnableLine[];
  initialLineId?: string;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [otherReason, setOtherReason] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const requestKey = useRef('');

  useEffect(() => {
    if (!open || !initialLineId) return;
    const line = lines.find((item) => item.orderItemId === initialLineId);
    if (!line) return;
    setSelected({ [line.orderItemId]: true });
    setQuantities({ [line.orderItemId]: line.eligibleQuantity });
  }, [open, initialLineId, lines]);

  const chosen = lines.filter((line) => selected[line.orderItemId] && Number(quantities[line.orderItemId] ?? 0) > 0);
  const totalQuantity = chosen.reduce((total, line) => total + Number(quantities[line.orderItemId]), 0);

  function reset() {
    setSelected({});
    setQuantities({});
    setReason('');
    setOtherReason('');
    setNotes('');
    setError(null);
    requestKey.current = '';
  }

  function submit() {
    setError(null);
    if (!chosen.length) return setError('Select at least one delivered quantity to return.');
    if (!reason) return setError('Select a return reason.');
    if (reason === 'Other' && otherReason.trim().length < 5) return setError('Describe the other return reason.');
    startTransition(async () => {
      try {
        if (!requestKey.current) requestKey.current = crypto.randomUUID();
        const result = await createReturnAction({
          orderId,
          requestKey: requestKey.current,
          reason: reason === 'Other' ? otherReason.trim() : reason,
          notes,
          items: chosen.map((line) => ({ orderItemId: line.orderItemId, quantity: quantities[line.orderItemId] })),
        });
        if (!result.ok) {
          setError(result.message);
          toast.error(result.message);
          return;
        }
        toast.success(result.message ?? 'Return Processing recorded.');
        reset();
        onOpenChange(false);
        router.refresh();
      } catch {
        setError('Could not reach the server. Your selections have been preserved.');
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) reset(); onOpenChange(next); }}>
      <DialogContent size="xl" className="max-sm:h-[100dvh] max-sm:w-screen max-sm:max-w-none max-sm:rounded-none max-sm:top-0 max-sm:left-0 max-sm:translate-x-0 max-sm:translate-y-0">
        <DialogHeader>
          <DialogTitle>Process return</DialogTitle>
          <DialogDescription>Select only the delivered quantities coming back. They become Return Processing; no stock is added until physical receipt.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {lines.length === 0 ? (
            <p className="rounded-md border bg-muted/40 p-4 text-sm text-muted-foreground">No delivered quantities are currently eligible for return.</p>
          ) : (
            <div className="space-y-2">
              {lines.map((line) => {
                const eligible = Number(line.eligibleQuantity);
                const isSelected = !!selected[line.orderItemId];
                return (
                  <div key={line.orderItemId} className={`rounded-lg border p-3 ${isSelected ? 'border-primary bg-primary/5' : ''}`}>
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        className="mt-1 size-4"
                        checked={isSelected}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          setSelected((current) => ({ ...current, [line.orderItemId]: checked }));
                          if (checked && !quantities[line.orderItemId]) setQuantities((current) => ({ ...current, [line.orderItemId]: String(eligible) }));
                        }}
                        aria-label={`Select ${line.sku}`}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">{line.productName}</p>
                        <p className="text-xs text-muted-foreground">{line.sku}{line.attributes ? ` · ${line.attributes}` : ''}</p>
                        <p className="mt-1 text-2xs text-muted-foreground">Ordered {line.orderedQuantity} · eligible delivered {line.eligibleQuantity}</p>
                      </div>
                      <div className="w-28 shrink-0">
                        <Label htmlFor={`return-qty-${line.orderItemId}`} className="text-2xs">Return quantity</Label>
                        <Input
                          id={`return-qty-${line.orderItemId}`}
                          type="number"
                          min="0.001"
                          max={eligible}
                          step="0.001"
                          inputMode="decimal"
                          disabled={!isSelected}
                          value={quantities[line.orderItemId] ?? ''}
                          onChange={(event) => setQuantities((current) => ({ ...current, [line.orderItemId]: event.target.value }))}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="return-reason">Return reason</Label>
              <Select id="return-reason" value={reason} onChange={(event) => setReason(event.target.value)}>
                <option value="">Select reason…</option>
                {REASONS.map((item) => <option key={item} value={item}>{item}</option>)}
              </Select>
            </div>
            {reason === 'Other' ? (
              <div className="space-y-1.5">
                <Label htmlFor="return-other">Describe the reason</Label>
                <Input id="return-other" value={otherReason} onChange={(event) => setOtherReason(event.target.value)} />
              </div>
            ) : null}
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="return-notes">Notes (optional)</Label>
              <Textarea id="return-notes" value={notes} onChange={(event) => setNotes(event.target.value)} rows={2} />
            </div>
          </div>
          <div className="rounded-md border bg-muted/40 p-3 text-sm">
            <p className="font-medium">Selected: {chosen.length} line(s), {totalQuantity} unit(s)</p>
            <p className="mt-1 text-xs text-muted-foreground">Unselected quantities keep their current status. This operation does not increase inventory.</p>
          </div>
          {error ? <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
          <Button onClick={submit} loading={pending} disabled={!lines.length}>
            <Undo2 className="size-4" /> Confirm Return Processing
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
