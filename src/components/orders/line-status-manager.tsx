'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { StatusBadge } from '@/components/ui/badge';
import { setLineItemQuantityStatusAction } from '@/server/actions/order-actions';

export interface LineStatusPortionView {
  id: string;
  quantity: string;
  status: string;
  statusSource: string;
  disposition: string | null;
  returnId: string | null;
}

const STATUSES = ['DRAFT', 'PENDING', 'ON_HOLD', 'CONFIRMED', 'PENDING_DISPATCH', 'DISPATCHED', 'DELIVERED', 'PARTIALLY_DELIVERED', 'RETURN_PROCESSING', 'RETURNED', 'DAMAGED', 'CANCELLED'];

export function LineStatusManager({ orderId, portions }: { orderId: string; portions: LineStatusPortionView[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [portionId, setPortionId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [status, setStatus] = useState('DELIVERED');
  const [resume, setResume] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const selected = portions.find((portion) => portion.id === portionId);

  function choose(id: string) {
    const portion = portions.find((item) => item.id === id);
    setPortionId(id);
    setQuantity(portion?.quantity ?? '');
    setStatus(portion?.status ?? 'DELIVERED');
    setError(null);
  }

  function submit() {
    setError(null);
    if (!portionId) return setError('Select a quantity portion.');
    if (reason.trim().length < 5) return setError('Enter a reason of at least five characters.');
    startTransition(async () => {
      try {
        const result = await setLineItemQuantityStatusAction({ orderId, portionId, quantity, status, resumeInherited: resume, reason });
        if (!result.ok) return setError(result.message);
        toast.success(result.message ?? 'Line status updated.');
        setOpen(false);
        setReason('');
        router.refresh();
      } catch {
        setError('Could not reach the server. Your changes have been preserved.');
      }
    });
  }

  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <SlidersHorizontal className="size-3.5" /> Quantity statuses
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="lg" className="max-sm:h-[100dvh] max-sm:w-screen max-sm:max-w-none max-sm:rounded-none max-sm:top-0 max-sm:left-0 max-sm:translate-x-0 max-sm:translate-y-0">
          <DialogHeader>
            <DialogTitle>Quantity-level line status</DialogTitle>
            <DialogDescription>Manual overrides stay in place when the order status changes. Return-linked quantities are resolved through physical receipt.</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="space-y-2">
              {portions.map((portion) => (
                <button
                  key={portion.id}
                  type="button"
                  onClick={() => choose(portion.id)}
                  className={`flex w-full flex-wrap items-center gap-2 rounded-md border p-2 text-left text-sm ${portionId === portion.id ? 'border-primary bg-primary/5' : 'hover:bg-muted'}`}
                >
                  <span className="font-medium tabular">{portion.quantity} unit(s)</span>
                  <StatusBadge status={portion.status} />
                  <span className="text-2xs capitalize text-muted-foreground">{portion.statusSource.toLowerCase()}</span>
                  {portion.disposition ? <StatusBadge status={portion.disposition} /> : null}
                  {portion.returnId ? <span className="text-2xs text-warning">Return workflow</span> : null}
                </button>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="portion-quantity">Quantity affected</Label>
                <Input id="portion-quantity" type="number" min="0.001" max={Number(selected?.quantity ?? 0)} step="0.001" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="portion-status">New status</Label>
                <Select id="portion-status" value={status} onChange={(event) => setStatus(event.target.value)} disabled={resume}>
                  {STATUSES.map((item) => <option key={item} value={item}>{item.replaceAll('_', ' ')}</option>)}
                </Select>
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={resume} onChange={(event) => setResume(event.target.checked)} className="size-4" />
              Resume following the current order status
            </label>
            <div className="space-y-1.5">
              <Label htmlFor="portion-reason">Reason</Label>
              <Textarea id="portion-reason" value={reason} onChange={(event) => setReason(event.target.value)} rows={2} />
            </div>
            {error ? <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p> : null}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
            <Button onClick={submit} loading={pending}>Apply quantity status</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
