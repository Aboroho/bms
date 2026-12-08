'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { CheckCircle2, ClipboardCheck, PackageCheck, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { RefundDialog } from '@/components/returns/refund-dialog';
import {
  approveReturnAction,
  receiveReturnAction,
  inspectReturnAction,
} from '@/server/actions/return-actions';
import { formatMoney, formatQty } from '@/lib/formatting/money';

interface ReturnItem {
  returnItemId: string;
  label: string;
  quantity: string;
  unitRefund: string;
  refundAmount: string;
  inspectionResult: string;
  restockedQuantity: string;
  damagedQuantity: string;
}

export function ReturnActions({
  returnId,
  orderId,
  status: _status,
  refundableAmount,
  alreadyRefunded,
  paidTotal,
  canApprove,
  canReceive,
  canInspect,
  canRefund,
  canException,
  items,
}: {
  returnId: string;
  orderId: string;
  status: string;
  refundableAmount: string;
  alreadyRefunded: string;
  paidTotal: string;
  canApprove: boolean;
  canReceive: boolean;
  canInspect: boolean;
  canRefund: boolean;
  canException: boolean;
  items: ReturnItem[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'inspect' | 'refund' | null>(null);

  const run = async (key: string, fn: () => Promise<{ ok: boolean; message?: string }>) => {
    setBusy(key);
    const result = await fn();
    setBusy(null);
    if (result.ok) {
      toast.success(result.message ?? 'Done.');
      router.refresh();
      return true;
    }
    toast.error(result.message ?? 'The action failed.');
    return false;
  };

  const remaining = Math.max(0, Number(refundableAmount) - Number(alreadyRefunded));
  const overPaid = Number(alreadyRefunded) + remaining > Number(paidTotal);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {canApprove ? (
          <Button size="sm" loading={busy === 'approve'} onClick={() => run('approve', () => approveReturnAction(returnId))}>
            <CheckCircle2 className="size-4" /> Approve return
          </Button>
        ) : null}
        {canReceive ? (
          <Button size="sm" loading={busy === 'receive'} onClick={() => run('receive', () => receiveReturnAction(returnId))}>
            <PackageCheck className="size-4" /> Mark received
          </Button>
        ) : null}
        {canInspect ? (
          <Button size="sm" onClick={() => setDialog('inspect')}>
            <ClipboardCheck className="size-4" /> Inspect items
          </Button>
        ) : null}
        {canRefund && remaining > 0.004 ? (
          <Button size="sm" variant="outline" onClick={() => setDialog('refund')}>
            <Wallet className="size-4" /> Refund {formatMoney(remaining)}
          </Button>
        ) : null}
      </div>

      <InspectionDialog
        open={dialog === 'inspect'}
        onOpenChange={(open) => !open && setDialog(null)}
        returnId={returnId}
        items={items}
      />

      <RefundDialog
        open={dialog === 'refund'}
        onOpenChange={(open) => !open && setDialog(null)}
        orderId={orderId}
        returnId={returnId}
        remaining={remaining.toFixed(2)}
        canException={canException}
        overPaid={overPaid}
      />
    </>
  );
}

function InspectionDialog({
  open,
  onOpenChange,
  returnId,
  items,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnId: string;
  items: ReturnItem[];
}) {
  const router = useRouter();
  const [results, setResults] = useState<Record<string, { result: string; notes: string }>>(
    Object.fromEntries(
      items.map((item) => [
        item.returnItemId,
        { result: item.inspectionResult === 'PENDING' ? 'GOOD' : item.inspectionResult, notes: '' },
      ]),
    ),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setError(null);
    setSaving(true);
    const result = await inspectReturnAction({
      returnId,
      items: Object.entries(results).map(([returnItemId, value]) => ({
        returnItemId,
        result: value.result as 'GOOD' | 'DAMAGED' | 'UNSALEABLE' | 'MISSING',
        notes: value.notes || undefined,
      })),
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Inspection saved.');
    onOpenChange(false);
    router.refresh();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Inspect returned items</DialogTitle>
          <DialogDescription>
            Good units go back to saleable stock. Damaged or unsaleable units are written off at the original cost — they are
            never sold. Missing means the parcel did not contain the item.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {items.map((item) => (
            <div key={item.returnItemId} className="space-y-2 rounded border p-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm">{item.label}</p>
                  <p className="text-2xs text-muted-foreground">
                    {formatQty(item.quantity)} unit(s) · refund value {formatMoney(item.refundAmount)}
                  </p>
                </div>
                <Select
                  value={results[item.returnItemId]?.result ?? 'GOOD'}
                  onChange={(event) =>
                    setResults({ ...results, [item.returnItemId]: { ...results[item.returnItemId], result: event.target.value } })
                  }
                  className="h-8 w-[170px] text-xs"
                  aria-label="Inspection result"
                >
                  <option value="GOOD">Good — restock</option>
                  <option value="DAMAGED">Damaged — write off</option>
                  <option value="UNSALEABLE">Unsaleable — write off</option>
                  <option value="MISSING">Missing from parcel</option>
                </Select>
              </div>
              <Input
                value={results[item.returnItemId]?.notes ?? ''}
                onChange={(event) =>
                  setResults({ ...results, [item.returnItemId]: { ...results[item.returnItemId], notes: event.target.value } })
                }
                placeholder="Inspection notes (optional)"
                className="h-8 text-xs"
              />
            </div>
          ))}
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving}>
            Save inspection
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
