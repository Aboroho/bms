'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ArrowDownToLine, ArrowUpFromLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';
import { createOwnerMovementAction } from '@/server/actions/accounting-actions';

const CASH_ACCOUNTS = [
  { code: '1010', label: '1010 — Cash in hand' },
  { code: '1020', label: '1020 — Bank' },
  { code: '1030', label: '1030 — bKash / mobile wallet' },
];

export function OwnerMovementForm({
  canRecord,
  stores,
}: {
  canRecord: boolean;
  stores: Array<{ id: string; code: string; name: string }>;
}) {
  const router = useRouter();
  const [kind, setKind] = useState<'INVESTMENT' | 'WITHDRAWAL'>('INVESTMENT');
  const [amount, setAmount] = useState('');
  const [movementDate, setMovementDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [accountCode, setAccountCode] = useState('1010');
  const [storeId, setStoreId] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!canRecord) {
    return <Alert variant="warning" title="Read-only">Your role can view owner movements but not record them (`accounting.post`).</Alert>;
  }

  const numeric = Number(amount);
  const blocking =
    !amount || !Number.isFinite(numeric) || numeric <= 0
      ? 'Enter an amount greater than zero.'
      : reason.trim().length < 5
        ? 'Say why the money moved (at least 5 characters).'
        : !movementDate
          ? 'Choose a date.'
          : null;

  const submit = async () => {
    setError(null);
    setSaving(true);
    const result = await createOwnerMovementAction({ kind, amount, movementDate, accountCode, storeId: storeId || null, reason });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Movement recorded.');
    setAmount('');
    setReason('');
    router.refresh();
  };

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        {(
          [
            { value: 'INVESTMENT', label: 'Owner put money in', icon: ArrowDownToLine },
            { value: 'WITHDRAWAL', label: 'Owner took money out', icon: ArrowUpFromLine },
          ] as const
        ).map((option) => (
          <Button
            key={option.value}
            type="button"
            variant={kind === option.value ? 'default' : 'outline'}
            size="sm"
            onClick={() => setKind(option.value)}
          >
            <option.icon className="size-4" /> {option.label}
          </Button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1">
          <Label htmlFor="owner-amount">Amount</Label>
          <Input
            id="owner-amount"
            inputMode="decimal"
            placeholder="0.00"
            value={amount}
            onChange={(event) => setAmount(event.target.value.replace(/[^\d.]/g, ''))}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="owner-date">Date</Label>
          <Input id="owner-date" type="date" value={movementDate} onChange={(event) => setMovementDate(event.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="owner-account">Cash / bank account</Label>
          <Select id="owner-account" value={accountCode} onChange={(event) => setAccountCode(event.target.value)}>
            {CASH_ACCOUNTS.map((account) => (
              <option key={account.code} value={account.code}>
                {account.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="owner-store">Store</Label>
          <Select id="owner-store" value={storeId} onChange={(event) => setStoreId(event.target.value)}>
            <option value="">Whole business</option>
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.code} — {store.name}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor="owner-reason">Reason</Label>
        <Textarea
          id="owner-reason"
          rows={2}
          maxLength={400}
          placeholder={kind === 'INVESTMENT' ? 'e.g. added capital to buy Eid stock' : 'e.g. owner drew cash for personal use'}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>

      {error ? <Alert variant="destructive" title="Not recorded">{error}</Alert> : null}

      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          {kind === 'INVESTMENT'
            ? "Posts Dr cash / Cr 3010 Owner’s Capital."
            : "Posts Dr 3020 Owner’s Drawings / Cr cash. Refused if it would overdraw the account."}
        </p>
        <Button type="button" onClick={submit} disabled={!!blocking || saving}>
          {saving ? 'Recording…' : kind === 'INVESTMENT' ? 'Record investment' : 'Record withdrawal'}
        </Button>
      </div>
      {blocking && !error ? <p className="text-xs text-muted-foreground">{blocking}</p> : null}
      <p className="text-2xs text-muted-foreground">
        A mistake is corrected by reversing the journal, not by editing this record.
      </p>
    </div>
  );
}
