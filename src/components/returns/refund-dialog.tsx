'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';
import { createRefundAction } from '@/server/actions/return-actions';
import { formatMoney } from '@/lib/formatting/money';

export function RefundDialog({
  open,
  onOpenChange,
  orderId,
  returnId,
  remaining,
  canException,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderId: string;
  returnId?: string;
  remaining: string;
  canException: boolean;
}) {
  const router = useRouter();
  const [amount, setAmount] = useState(remaining);
  const [method, setMethod] = useState<'CASH' | 'BKASH' | 'NAGAD' | 'BANK_TRANSFER' | 'STORE_CREDIT' | 'MANUAL'>('CASH');
  const [reason, setReason] = useState('');
  const [transactionRef, setTransactionRef] = useState('');
  const [exceptionReason, setExceptionReason] = useState('');
  const [payImmediately, setPayImmediately] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const requestKey = useRef('');

  useEffect(() => {
    if (!open) return;
    setAmount(remaining);
    setReason('');
    setTransactionRef('');
    setExceptionReason('');
    setPayImmediately(true);
    setError(null);
    requestKey.current = '';
  }, [open, remaining, returnId]);

  const exceedsEligibility = Number(amount || 0) > Number(remaining) + 0.004;
  const submit = async () => {
    setError(null);
    if (!amount || Number(amount) <= 0) return setError('Enter the refund amount.');
    if (exceedsEligibility && (!exceptionReason || exceptionReason.trim().length < 10)) {
      return setError('An authorised exception reason of at least 10 characters is required above the eligible balance.');
    }
    setSaving(true);
    if (!requestKey.current) requestKey.current = crypto.randomUUID();
    const result = await createRefundAction({
      orderId,
      returnId,
      requestKey: requestKey.current,
      amount,
      method,
      reason: reason || null,
      transactionRef: transactionRef || null,
      payImmediately,
      exceptionReason: exceedsEligibility ? exceptionReason : null,
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Refund recorded.');
    setExceptionReason('');
    requestKey.current = '';
    onOpenChange(false);
    router.refresh();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Refund the customer</DialogTitle>
          <DialogDescription>Eligible received-return balance: {formatMoney(remaining)}. Partial refunds are allowed.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Amount *</Label>
              <Input value={amount} onChange={(event) => setAmount(event.target.value.replace(/[^\d.]/g, ''))} inputMode="decimal" className="tabular" autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Method</Label>
              <Select value={method} onChange={(event) => setMethod(event.target.value as typeof method)}>
                <option value="CASH">Cash</option><option value="BKASH">bKash</option><option value="NAGAD">Nagad</option>
                <option value="BANK_TRANSFER">Bank transfer</option><option value="STORE_CREDIT">Store credit</option><option value="MANUAL">Manual / other</option>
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
            Mark as paid now (otherwise record as approved and pending payment)
          </label>
          {exceedsEligibility ? (
            <Alert variant="destructive" title="Above the eligible balance">
              {canException ? 'This authorised exception is audited against your name.' : 'Your role cannot authorise this exception.'}
            </Alert>
          ) : null}
          {exceedsEligibility && canException ? (
            <Input value={exceptionReason} onChange={(event) => setExceptionReason(event.target.value)} placeholder="Exception justification (10+ characters)" />
          ) : null}
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} loading={saving} disabled={exceedsEligibility && !canException}>Record refund</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
