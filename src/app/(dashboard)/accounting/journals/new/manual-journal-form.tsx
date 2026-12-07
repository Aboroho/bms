'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';
import { postManualJournalAction } from '@/server/actions/accounting-actions';
import { formatMoney } from '@/lib/formatting/money';

interface AccountOption {
  code: string;
  name: string;
  type: string;
}

interface Line {
  key: string;
  accountCode: string;
  debit: string;
  credit: string;
  description: string;
}

const blankLine = (): Line => ({ key: crypto.randomUUID(), accountCode: '', debit: '', credit: '', description: '' });

export function ManualJournalForm({ accounts, stores }: { accounts: AccountOption[]; stores: Array<{ id: string; code: string; name: string }> }) {
  const router = useRouter();
  const [entryDate, setEntryDate] = useState(new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState('');
  const [storeId, setStoreId] = useState('');
  const [lines, setLines] = useState<Line[]>([blankLine(), blankLine()]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const totals = useMemo(() => {
    const debit = lines.reduce((acc, line) => acc + Number(line.debit || 0), 0);
    const credit = lines.reduce((acc, line) => acc + Number(line.credit || 0), 0);
    return { debit, credit, difference: debit - credit };
  }, [lines]);

  const balanced = Math.abs(totals.difference) < 0.005 && totals.debit > 0;

  const update = (key: string, patch: Partial<Line>) =>
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  const submit = async () => {
    setError(null);
    if (!balanced) return setError(`Debits and credits must match. Currently out by ${formatMoney(Math.abs(totals.difference))}.`);
    setSaving(true);
    const result = await postManualJournalAction({
      entryDate,
      description,
      storeId: storeId || null,
      lines: lines
        .filter((line) => line.accountCode && (Number(line.debit) > 0 || Number(line.credit) > 0))
        .map((line) => ({
          accountCode: line.accountCode,
          debit: line.debit || null,
          credit: line.credit || null,
          description: line.description || null,
        })),
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(result.message ?? 'Posted.');
    router.push('/accounting/journals');
  };

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <Card>
          <CardHeader>
            <CardTitle>Entry details</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Entry date</Label>
              <Input type="date" value={entryDate} onChange={(event) => setEntryDate(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Store (optional)</Label>
              <Select value={storeId} onChange={(event) => setStoreId(event.target.value)}>
                <option value="">Company-wide</option>
                {stores.map((store) => (
                  <option key={store.id} value={store.id}>
                    {store.code} — {store.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-3">
              <Label className="text-xs">Description *</Label>
              <Input
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="e.g. Monthly depreciation on fixtures — December"
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Lines</CardTitle>
            <CardDescription>Debit one account, credit another. Every line must net to zero overall.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {lines.map((line, index) => (
              <div key={line.key} className="grid grid-cols-12 items-end gap-2 rounded border p-2">
                <div className="col-span-5 space-y-1">
                  {index === 0 ? <Label className="text-2xs">Account</Label> : null}
                  <Select value={line.accountCode} onChange={(event) => update(line.key, { accountCode: event.target.value })} className="h-8 text-xs">
                    <option value="">Choose account…</option>
                    {accounts.map((account) => (
                      <option key={account.code} value={account.code}>
                        {account.code} — {account.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="col-span-2 space-y-1">
                  {index === 0 ? <Label className="text-2xs">Debit</Label> : null}
                  <Input
                    value={line.debit}
                    onChange={(event) => update(line.key, { debit: event.target.value.replace(/[^\d.]/g, ''), credit: '' })}
                    placeholder="0.00"
                    inputMode="decimal"
                    className="h-8 text-right tabular"
                  />
                </div>
                <div className="col-span-2 space-y-1">
                  {index === 0 ? <Label className="text-2xs">Credit</Label> : null}
                  <Input
                    value={line.credit}
                    onChange={(event) => update(line.key, { credit: event.target.value.replace(/[^\d.]/g, ''), debit: '' })}
                    placeholder="0.00"
                    inputMode="decimal"
                    className="h-8 text-right tabular"
                  />
                </div>
                <div className="col-span-2 space-y-1">
                  {index === 0 ? <Label className="text-2xs">Note</Label> : null}
                  <Input
                    value={line.description}
                    onChange={(event) => update(line.key, { description: event.target.value })}
                    className="h-8 text-xs"
                    placeholder="optional"
                  />
                </div>
                <div className="col-span-1 flex justify-end">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    onClick={() => setLines((current) => (current.length > 2 ? current.filter((row) => row.key !== line.key) : current))}
                    disabled={lines.length <= 2}
                    aria-label="Remove line"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
            ))}
            <Button variant="outline" size="sm" onClick={() => setLines((current) => [...current, blankLine()])}>
              <Plus className="size-4" /> Add line
            </Button>
          </CardContent>
        </Card>
      </div>

      <div>
        <Card className="sticky top-16">
          <CardHeader>
            <CardTitle>Balance check</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">Debits</span>
              <span className="tabular">{formatMoney(totals.debit)}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">Credits</span>
              <span className="tabular">{formatMoney(totals.credit)}</span>
            </div>
            <div className={`flex justify-between border-t pt-2 text-xs font-medium ${balanced ? 'text-success' : 'text-destructive'}`}>
              <span>{balanced ? 'Balanced' : 'Out of balance'}</span>
              <span className="tabular">{formatMoney(Math.abs(totals.difference))}</span>
            </div>
            <Alert variant="info" className="mt-2">
              <span className="text-xs">
                Manual journals cannot be edited after posting — only reversed with a reason. Prefer fixing the source document.
              </span>
            </Alert>
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
            <Button className="w-full" onClick={submit} loading={saving} disabled={!balanced}>
              Post journal
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
