'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { PackageCheck, Send, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';
import { dispatchTransferAction, receiveTransferAction } from '@/server/actions/inventory-actions';
import { formatMoney } from '@/lib/formatting/money';

export function TransferActions({
  transferId,
  status,
  items,
}: {
  transferId: string;
  status: string;
  items: Array<{ itemId: string; label: string; quantity: string; receivedQuantity: string; unitCost: string }>;
}) {
  const router = useRouter();
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [quantities, setQuantities] = useState<Record<string, string>>(
    Object.fromEntries(items.map((item) => [item.itemId, item.quantity])),
  );
  const [busy, setBusy] = useState<string | null>(null);

  const dispatch = async () => {
    setBusy('dispatch');
    const result = await dispatchTransferAction(transferId);
    setBusy(null);
    if (result.ok) {
      toast.success(result.message ?? 'Dispatched.');
      router.refresh();
    } else {
      toast.error(result.message);
    }
  };

  const receive = async () => {
    setBusy('receive');
    const lines = items.map((item) => ({ itemId: item.itemId, receivedQuantity: quantities[item.itemId] || '0' }));
    const result = await receiveTransferAction(transferId, lines);
    setBusy(null);
    if (result.ok) {
      toast.success(result.message ?? 'Received.');
      setReceiveOpen(false);
      router.refresh();
    } else {
      toast.error(result.message);
    }
  };

  const hasShortfall = items.some((item) => Number(quantities[item.itemId] || 0) < Number(item.quantity));
  const lossValue = items
    .reduce((acc, item) => {
      const missing = Number(item.quantity) - Number(quantities[item.itemId] || 0);
      return acc + missing * Number(item.unitCost);
    }, 0);

  if (status === 'DRAFT') {
    return (
      <Button size="sm" onClick={dispatch} loading={busy === 'dispatch'}>
        <Send className="size-4" /> Dispatch transfer
      </Button>
    );
  }

  if (status === 'DISPATCHED') {
    return (
      <>
        <Button size="sm" variant="success" onClick={() => setReceiveOpen(true)}>
          <PackageCheck className="size-4" /> Receive stock
        </Button>

        <Dialog open={receiveOpen} onOpenChange={setReceiveOpen}>
          <DialogContent size="lg">
            <DialogHeader>
              <DialogTitle>Receive transfer</DialogTitle>
              <DialogDescription>
                Confirm the quantity that actually arrived. Anything missing is written off at this store as a transfer loss.
              </DialogDescription>
            </DialogHeader>
            <DialogBody className="space-y-3">
              {items.map((item) => {
                const received = Number(quantities[item.itemId] || 0);
                const dispatched = Number(item.quantity);
                const short = dispatched - received;
                return (
                  <div key={item.itemId} className="flex items-center gap-3 rounded border p-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">{item.label}</p>
                      <p className="text-2xs text-muted-foreground">
                        Dispatched {item.quantity} @ {formatMoney(item.unitCost)} per unit
                      </p>
                    </div>
                    <div className="w-24">
                      <Label className="sr-only">Received quantity</Label>
                      <Input
                        value={quantities[item.itemId] ?? ''}
                        onChange={(event) =>
                          setQuantities({ ...quantities, [item.itemId]: event.target.value.replace(/[^\d.]/g, '') })
                        }
                        className="h-8 text-right tabular"
                        inputMode="decimal"
                      />
                    </div>
                    <span className={`w-20 text-right text-2xs ${short > 0 ? 'text-warning' : 'text-success'}`}>
                      {short > 0 ? `${short} short` : short === 0 ? 'complete' : 'over'}
                    </span>
                  </div>
                );
              })}

              {hasShortfall ? (
                <Alert variant="warning" title="Shortfall will be written off">
                  <span className="text-xs">
                    {formatMoney(lossValue)} of stock will be recorded as lost in transit and posted to the adjustment-loss
                    account at the destination store.
                  </span>
                </Alert>
              ) : null}
              {!hasShortfall ? (
                <p className="flex items-center gap-1 text-2xs text-muted-foreground">
                  <TriangleAlert className="size-3" /> Receiving is final — a mistake must be corrected with a stock adjustment.
                </p>
              ) : null}
            </DialogBody>
            <DialogFooter>
              <Button variant="outline" onClick={() => setReceiveOpen(false)}>
                Cancel
              </Button>
              <Button onClick={receive} loading={busy === 'receive'}>
                Receive into store
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </>
    );
  }

  return null;
}
