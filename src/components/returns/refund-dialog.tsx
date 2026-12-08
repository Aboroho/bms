'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/alert';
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
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatMoney } from '@/lib/formatting/money';
import { createRefundAction } from '@/server/actions/return-actions';

export function RefundDialog({
  open,
  onOpenChange,
  orderId,
  returnId,
  remaining,
  canException,
  overPaid = false,
  title = 'Refund the customer',
  description,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderId: string;
  returnId?: string;
  remaining: string;
  canException: boolean;
  overPaid?: boolean;
  title?: string;
  description?: string;
}) {
  const router = useRouter();
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [amount, setAmount] = useState(remaining);
  const [method, setMethod] = useState<'CASH' | 'BKASH' | 'NAGAD' | 'BANK_TRANSFER' | 'STORE_CREDIT' | 'MANUAL'>('CASH');
  const [reason, setReason] = useState('');
  const [transactionRef, setTransactionRef] = useState('');
  const [exceptionReason, setExceptionReason] = useState('');
  const [payImmediately, setPayImmediately] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setAmount(remaining);
  }, [remaining]);

  const exceedsEligibility = Number(amount || 0) > Number(remaining) + 0.004;

  const submit = async () => {
    setError(null);
    if (!amount || Number(amount) <= 0) return setError('Enter the refund amount.');
    if (exceedsEligibility && (!exceptionReason || exceptionReason.trim().length < 10)) {
      setError('This exceeds the eligible amount — an authorised exception reason (10+ characters) is required.');
      return;
    }
    setSaving(true);
    let result: Awaited<ReturnType<typeof createRefundAction>>;
    try {
      result = await createRefundAction({
        orderId,
        ...(returnId ? { returnId } : {}),
        idempotencyKey,
        amount,
        method,
        reason: reason || null,
        transactionRef: transactionRef || null,
        payImmediately,
        exceptionReason: exceedsEligibility ? exceptionReason : null,
      });
    } catch {
      setSaving(false);
      setError('No confirmation was received. Retry the same refund details; the submission key prevents a duplicate payment.');
      return;
    }
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Refund recorded.');
    setIdempotencyKey(crypto.randomUUID());
    onOpenChange(false);
    router.refresh();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description ?? `Eligible amount ${formatMoney(remaining)}.`}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Amount *</Label>
              <Input
                value={amount}
                onChange={(event) => setAmount(event.target.value.replace(/[^\d.]/g, ''))}
                inputMode="decimal"
                className="tabular"
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Method</Label>
              <Select value={method} onChange={(event) => setMethod(event.target.value as typeof method)}>
                <option value="CASH">Cash</option>
                <option value="BKASH">bKash</option>
                <option value="NAGAD">Nagad</option>
                <option value="BANK_TRANSFER">Bank transfer</option>
                <option value="STORE_CREDIT">Store credit</option>
                <option value="MANUAL">Manual / other</option>
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Transaction reference</Label>
              <Input value={transactionRef} onChange={(event) => setTransactionRef(event.target.value)} placeholder="optional" />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Reason / notes</Label>
              <Input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="optional" />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={payImmediately} onChange={(event) => setPayImmediately(event.target.checked)} />
            Mark as paid now (otherwise it is recorded as approved and pending payment)
          </label>

          {exceedsEligibility ? (
            <div className="space-y-2 rounded-md border border-destructive/40 bg-destructive/5 p-2">
              <Alert variant="destructive" title="Above the eligible amount">
                {canException
                  ? 'This is an authorised exception. It will be recorded in the audit trail against your name.'
                  : 'Your role cannot authorise this. Ask an administrator.'}
              </Alert>
              {canException ? (
                <Textarea
                  value={exceptionReason}
                  onChange={(event) => setExceptionReason(event.target.value)}
                  rows={2}
                  placeholder="Why is the extra refund justified? (required, 10+ characters)"
                />
              ) : null}
            </div>
          ) : null}
          {overPaid && !exceedsEligibility ? (
            <p className="text-2xs text-muted-foreground">Total refunds will not exceed what the customer paid on this order.</p>
          ) : null}

          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving} disabled={exceedsEligibility && !canException}>
            Record refund
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
