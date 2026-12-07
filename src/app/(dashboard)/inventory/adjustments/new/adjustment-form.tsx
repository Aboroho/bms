'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ArrowDownCircle, ArrowUpCircle, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';
import { StockLineEditor, type StockLine } from '@/components/forms/stock-line-editor';
import { createAdjustmentAction } from '@/server/actions/inventory-actions';
import { formatMoney } from '@/lib/formatting/money';

const REASONS = [
  { value: 'DAMAGE', label: 'Damage / broken' },
  { value: 'LOSS', label: 'Loss / missing' },
  { value: 'THEFT', label: 'Theft' },
  { value: 'EXPIRY', label: 'Expiry' },
  { value: 'FOUND', label: 'Found stock' },
  { value: 'DATA_CORRECTION', label: 'Data correction' },
  { value: 'SUPPLIER_SHORTAGE', label: 'Supplier shortage' },
  { value: 'OTHER', label: 'Other' },
] as const;

export function AdjustmentForm({
  stores,
  defaultStoreId,
  canSeeCost,
}: {
  stores: Array<{ id: string; name: string; code: string }>;
  defaultStoreId: string;
  canSeeCost: boolean;
}) {
  const router = useRouter();
  const [storeId, setStoreId] = useState(defaultStoreId);
  const [direction, setDirection] = useState<'OUT' | 'IN'>('OUT');
  const [reason, setReason] = useState<string>('DAMAGE');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<StockLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const totalValue = lines.reduce((acc, line) => acc + Number(line.quantity || 0) * Number(line.unitCost || 0), 0);

  const submit = async () => {
    setError(null);
    if (!storeId) return setError('Select a store.');
    if (lines.length === 0) return setError('Add at least one product.');
    if (notes.trim().length < 5) return setError('Describe why this adjustment is being made (at least 5 characters).');
    if (lines.some((line) => !line.quantity || Number(line.quantity) <= 0)) return setError('Every line needs a quantity greater than zero.');

    setSaving(true);
    const result = await createAdjustmentAction({
      storeId,
      direction,
      reason,
      notes: notes.trim(),
      items: lines.map((line) => ({ variantId: line.variantId, quantity: line.quantity, bin: line.bin ?? 'ON_HAND' })),
    });
    setSaving(false);

    if (!result.ok) {
      setError(result.message);
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Adjustment posted.');
    router.push('/inventory');
  };

  const stockOut = direction === 'OUT';

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <Card>
          <CardHeader>
            <CardTitle>What happened?</CardTitle>
            <CardDescription>Choose whether stock is leaving or entering the business.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setDirection('OUT')}
                className={`flex items-start gap-2 rounded-md border p-3 text-left transition-colors ${
                  stockOut ? 'border-destructive/50 bg-destructive/5' : 'hover:bg-muted'
                }`}
              >
                <ArrowDownCircle className={`mt-0.5 size-4 ${stockOut ? 'text-destructive' : 'text-muted-foreground'}`} />
                <span>
                  <span className="block text-sm font-medium">Stock out</span>
                  <span className="block text-2xs text-muted-foreground">Damage, loss, theft, expiry — written off</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => setDirection('IN')}
                className={`flex items-start gap-2 rounded-md border p-3 text-left transition-colors ${
                  !stockOut ? 'border-success/50 bg-success/5' : 'hover:bg-muted'
                }`}
              >
                <ArrowUpCircle className={`mt-0.5 size-4 ${!stockOut ? 'text-success' : 'text-muted-foreground'}`} />
                <span>
                  <span className="block text-sm font-medium">Stock in</span>
                  <span className="block text-2xs text-muted-foreground">Found stock or a genuine correction</span>
                </span>
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs">Store</Label>
                <Select value={storeId} onChange={(event) => setStoreId(event.target.value)}>
                  {stores.map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name} ({store.code})
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Reason</Label>
                <Select value={reason} onChange={(event) => setReason(event.target.value)}>
                  {REASONS.filter((r) => (stockOut ? !['FOUND'].includes(r.value) : ['FOUND', 'DATA_CORRECTION', 'OTHER'].includes(r.value))).map(
                    (r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ),
                  )}
                </Select>
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs">
                  Explanation <span className="text-destructive">*</span>
                </Label>
                <Textarea
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  rows={2}
                  placeholder="e.g. 3 units crushed in transit, photos taken"
                />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Products</CardTitle>
            <CardDescription>
              {stockOut
                ? 'Choose the bin the stock is leaving: saleable, damaged or awaiting inspection.'
                : 'Received quantity enters the selected bin at the cost you enter.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <StockLineEditor
              storeId={storeId}
              value={lines}
              onChange={setLines}
              showCost={!stockOut && canSeeCost}
              showBin
              quantityLabel="Adjustment quantity"
            />
          </CardContent>
        </Card>
      </div>

      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Summary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Lines</span>
              <span className="tabular">{lines.length}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Units</span>
              <span className="tabular">{lines.reduce((acc, line) => acc + Number(line.quantity || 0), 0)}</span>
            </div>
            {canSeeCost ? (
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted-foreground">Estimated value</span>
                <span className="tabular font-medium">{formatMoney(totalValue)}</span>
              </div>
            ) : null}

            <Alert variant={stockOut ? 'warning' : 'info'} className="mt-2">
              <span className="text-xs">
                {stockOut
                  ? 'Stock-out adjustments reduce inventory and post the loss (or damaged-goods) expense. This cannot be undone, only corrected with another adjustment.'
                  : 'Stock-in adjustments increase inventory and post an adjustment gain at the entered cost.'}
              </span>
            </Alert>

            {error ? <p className="text-xs text-destructive">{error}</p> : null}

            <Button className="w-full" onClick={submit} loading={saving} disabled={lines.length === 0}>
              Post adjustment
            </Button>
            <p className="flex items-start gap-1 text-2xs text-muted-foreground">
              <Info className="mt-0.5 size-3 shrink-0" />
              An audit entry with your name and the explanation is recorded.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
