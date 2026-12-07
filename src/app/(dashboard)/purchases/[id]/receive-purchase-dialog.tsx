'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { PackageCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';
import { receivePurchaseAction } from '@/server/actions/purchasing-actions';
import { formatMoney, formatQty } from '@/lib/formatting/money';

/**
 * Receive dialog. Defaults each line to the outstanding quantity; the operator can lower
 * it for a partial delivery. Nothing is received for lines left at zero.
 */
export function ReceivePurchaseDialog({
  purchaseId,
  items,
}: {
  purchaseId: string;
  items: Array<{ id: string; label: string; ordered: string; received: string; remaining: string; unitCost: string }>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [quantities, setQuantities] = useState<Record<string, string>>(
    Object.fromEntries(items.map((item) => [item.id, item.remaining])),
  );
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const value = items.reduce((acc, item) => acc + Number(quantities[item.id] || 0) * Number(item.unitCost), 0);
  const receiving = items.filter((item) => Number(quantities[item.id] || 0) > 0);

  const submit = async () => {
    setError(null);
    if (receiving.length === 0) return setError('Enter at least one quantity to receive.');
    for (const item of items) {
      const qty = Number(quantities[item.id] || 0);
      if (qty > Number(item.remaining)) return setError('Cannot receive more than the outstanding quantity.');
      if (qty < 0) return setError('Quantities cannot be negative.');
    }

    setSaving(true);
    const result = await receivePurchaseAction({
      purchaseId,
      notes: notes || null,
      items: receiving.map((item) => ({ purchaseItemId: item.id, quantity: quantities[item.id] })),
    });
    setSaving(false);

    if (!result.ok) {
      setError(result.message);
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Received.');
    setOpen(false);
    router.refresh();
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <PackageCheck className="size-4" /> Receive stock
        </Button>
      </DialogTrigger>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Receive purchase</DialogTitle>
          <DialogDescription>
            Quantities default to the outstanding balance. Stock enters at the landed unit cost and a valuation journal is
            posted for what is received now.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="space-y-2">
            {items.map((item) => (
              <div key={item.id} className="flex items-center gap-3 rounded border p-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{item.label}</p>
                  <p className="text-2xs text-muted-foreground">
                    Ordered {formatQty(item.ordered)} · received {formatQty(item.received)} · outstanding{' '}
                    <span className="font-medium text-foreground">{formatQty(item.remaining)}</span> @ {formatMoney(item.unitCost)}
                  </p>
                </div>
                <div className="w-24">
                  <Label className="sr-only">Quantity received</Label>
                  <Input
                    value={quantities[item.id] ?? ''}
                    onChange={(event) =>
                      setQuantities({ ...quantities, [item.id]: event.target.value.replace(/[^\d.]/g, '') })
                    }
                    className="h-8 text-right tabular"
                    inputMode="decimal"
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Receipt notes</Label>
            <Input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="e.g. 2 cartons short, driver notified" />
          </div>

          <Alert variant="info">
            <div className="flex items-center justify-between gap-3 text-xs">
              <span>
                Receiving {receiving.length} of {items.length} line(s)
              </span>
              <span className="font-semibold">Inventory value added: {formatMoney(value)}</span>
            </div>
          </Alert>
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving}>
            Post receipt
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
