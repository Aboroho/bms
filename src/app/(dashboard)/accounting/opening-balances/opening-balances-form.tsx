'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Plus, Scale, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { postOpeningBalancesAction } from '@/server/actions/accounting-actions';

interface AccountRef {
  code: string;
  name: string;
  type: string;
  normalBalance: string;
}

interface StoreRef {
  id: string;
  name: string;
  code: string;
}

interface Row {
  key: string;
  accountCode: string;
  debit: string;
  credit: string;
}

const today = () => new Date().toISOString().slice(0, 10);
let rowSeq = 0;
const newRow = (accountCode = ''): Row => ({ key: `row-${++rowSeq}`, accountCode, debit: '', credit: '' });

const parse = (value: string) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export function OpeningBalancesForm({ accounts, stores, canPost }: { accounts: AccountRef[]; stores: StoreRef[]; canPost: boolean }) {
  const router = useRouter();
  const [asOfDate, setAsOfDate] = useState(today());
  const [storeId, setStoreId] = useState('');
  const [notes, setNotes] = useState('');
  const [rows, setRows] = useState<Row[]>([newRow(), newRow()]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const totals = useMemo(() => {
    const debit = rows.reduce((sum, row) => sum + parse(row.debit), 0);
    const credit = rows.reduce((sum, row) => sum + parse(row.credit), 0);
    return { debit, credit, difference: debit - credit };
  }, [rows]);

  const populated = rows.filter((row) => row.accountCode && (parse(row.debit) > 0 || parse(row.credit) > 0));
  const duplicateCodes = populated.map((row) => row.accountCode).filter((code, index, all) => all.indexOf(code) !== index);
  const bothSides = populated.filter((row) => parse(row.debit) > 0 && parse(row.credit) > 0);

  const blockingReason = (() => {
    if (!canPost) return 'You do not have permission to post journals.';
    if (!asOfDate) return 'Choose the opening date.';
    if (populated.length === 0) return 'Enter at least one amount.';
    if (bothSides.length > 0) return 'An account takes a debit or a credit, not both.';
    if (duplicateCodes.length > 0) return 'Each account appears once.';
    if (totals.difference === 0) return 'The entered set balances by itself — there is no owner stake to post.';
    return null;
  })();

  const update = (key: string, patch: Partial<Row>) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  const submit = async () => {
    setError(null);
    setSaving(true);
    const result = await postOpeningBalancesAction({
      asOfDate,
      storeId: storeId || null,
      notes: notes || null,
      lines: populated.map((row) => ({ accountCode: row.accountCode, debit: row.debit || '0', credit: row.credit || '0' })),
    });
    setSaving(false);
    setConfirming(false);
    if (!result.ok) {
      setError(result.message);
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Opening balances posted.');
    setRows([newRow(), newRow()]);
    setNotes('');
    router.refresh();
  };

  if (accounts.length === 0) {
    return (
      <Alert variant="warning" title="No balance-sheet accounts">
        Install the standard chart of accounts first — opening balances need accounts to land on.
      </Alert>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="opening-date">Opening date</Label>
          <Input id="opening-date" type="date" value={asOfDate} onChange={(event) => setAsOfDate(event.target.value)} />
          <p className="text-xs text-muted-foreground">Must not be later than any journal already in the books.</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="opening-store">Store scope</Label>
          <Select id="opening-store" value={storeId} onChange={(event) => setStoreId(event.target.value)}>
            <option value="">Whole business (no store)</option>
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.code} — {store.name}
              </option>
            ))}
          </Select>
          <p className="text-xs text-muted-foreground">Leave as whole-business unless this opening belongs to one shop.</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="opening-notes">Note</Label>
          <Input
            id="opening-notes"
            value={notes}
            maxLength={400}
            placeholder="e.g. balances carried from the paper ledger"
            onChange={(event) => setNotes(event.target.value)}
          />
        </div>
      </div>

      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="min-w-[240px]">Account</TableHead>
              <TableHead className="w-36 text-right">Debit</TableHead>
              <TableHead className="w-36 text-right">Credit</TableHead>
              <TableHead className="w-12" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.key}>
                <TableCell>
                  <Select value={row.accountCode} onChange={(event) => update(row.key, { accountCode: event.target.value })}>
                    <option value="">Choose an account…</option>
                    {accounts.map((account) => (
                      <option key={account.code} value={account.code}>
                        {account.code} — {account.name} ({account.type.replaceAll('_', ' ').toLowerCase()})
                      </option>
                    ))}
                  </Select>
                </TableCell>
                <TableCell>
                  <Input
                    inputMode="decimal"
                    className="text-right"
                    placeholder="0.00"
                    value={row.debit}
                    onChange={(event) => update(row.key, { debit: event.target.value.replace(/[^\d.]/g, ''), credit: '' })}
                  />
                </TableCell>
                <TableCell>
                  <Input
                    inputMode="decimal"
                    className="text-right"
                    placeholder="0.00"
                    value={row.credit}
                    onChange={(event) => update(row.key, { credit: event.target.value.replace(/[^\d.]/g, ''), debit: '' })}
                  />
                </TableCell>
                <TableCell>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Remove line"
                    disabled={rows.length <= 1}
                    onClick={() => setRows((current) => current.filter((entry) => entry.key !== row.key))}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button type="button" variant="outline" size="sm" onClick={() => setRows((current) => [...current, newRow()])}>
          <Plus className="size-4" /> Add line
        </Button>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <span>
            Debits <span className="font-medium tabular-nums">{totals.debit.toFixed(2)}</span>
          </span>
          <span>
            Credits <span className="font-medium tabular-nums">{totals.credit.toFixed(2)}</span>
          </span>
          <span className="flex items-center gap-1 rounded-md border px-2 py-1">
            <Scale className="size-3.5" />
            Opening Balance Equity{' '}
            <span className={`font-semibold tabular-nums ${totals.difference < 0 ? 'text-destructive' : ''}`}>
              {totals.difference === 0 ? '0.00' : `${totals.difference > 0 ? 'Cr' : 'Dr'} ${Math.abs(totals.difference).toFixed(2)}`}
            </span>
          </span>
        </div>
      </div>

      {error ? <Alert variant="destructive" title="Opening balances were not posted">{error}</Alert> : null}
      {blockingReason && !error ? <p className="text-xs text-muted-foreground">{blockingReason}</p> : null}

      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setRows([newRow(), newRow()]);
            setNotes('');
            setError(null);
          }}
        >
          Clear
        </Button>
        <Button type="button" disabled={!!blockingReason || saving} onClick={() => setConfirming(true)}>
          {saving ? 'Posting…' : 'Post opening balances'}
        </Button>
      </div>

      <ConfirmDialog
        open={confirming}
        variant="warning"
        onOpenChange={setConfirming}
        title="Post these opening balances?"
        description={`${populated.length} account(s) will be posted on ${asOfDate}, balanced against Opening Balance Equity of ${Math.abs(totals.difference).toFixed(2)}. This becomes part of the permanent ledger and cannot be edited afterwards.`}
        confirmLabel="Post opening balances"
        warning="Opening entries are permanent. Correct a mistake later with a manual journal — never by rewriting the opening."
        onConfirm={submit}
      />
    </div>
  );
}
