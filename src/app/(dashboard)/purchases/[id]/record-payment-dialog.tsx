'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { createSupplierPaymentAction } from '@/server/actions/purchasing-actions';
import { formatMoney } from '@/lib/formatting/money';

export function RecordSupplierPaymentDialog({
  supplierId,
  purchaseId,
  reference,
  maxAmount,
}: {
  supplierId: string;
  purchaseId: string;
  reference: string;
  maxAmount: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(maxAmount);
  const [method, setMethod] = useState<'CASH' | 'BKASH' | 'NAGAD' | 'BANK_TRANSFER'>('CASH');
  const [externalRef, setExternalRef] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setError(null);
    if (!amount || Number(amount) <= 0) return setError('Enter a payment amount.');
    setSaving(true);
    const result = await createSupplierPaymentAction({
      supplierId,
      purchaseId,
      amount,
      paymentMethod: method,
      externalRef: externalRef || null,
      notes: notes || null,
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Payment recorded.');
    setOpen(false);
    router.refresh();
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Wallet className="size-4" /> Pay supplier
        </Button>
      </DialogTrigger>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Record supplier payment</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Against purchase <span className="font-medium text-foreground">{reference}</span> — outstanding{' '}
            {formatMoney(maxAmount)}.
          </p>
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
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Transaction reference</Label>
              <Input value={externalRef} onChange={(event) => setExternalRef(event.target.value)} placeholder="optional" />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Notes</Label>
              <Input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="optional" />
            </div>
          </div>
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving}>
            Record payment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
