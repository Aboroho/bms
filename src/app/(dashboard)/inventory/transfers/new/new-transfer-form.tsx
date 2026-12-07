'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, Textarea } from '@/components/ui/input';
import { StockLineEditor, type StockLine } from '@/components/forms/stock-line-editor';
import { createTransferAction, dispatchTransferAction } from '@/server/actions/inventory-actions';
import { formatMoney } from '@/lib/formatting/money';

export function NewTransferForm({
  stores,
  defaultFromId,
}: {
  stores: Array<{ id: string; name: string; code: string }>;
  defaultFromId: string;
}) {
  const router = useRouter();
  const [fromStoreId, setFromStoreId] = useState(defaultFromId);
  const [toStoreId, setToStoreId] = useState(stores.find((store) => store.id !== defaultFromId)?.id ?? '');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<StockLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const create = async (thenDispatch: boolean) => {
    setError(null);
    if (!fromStoreId || !toStoreId) return setError('Choose both stores.');
    if (fromStoreId === toStoreId) return setError('Source and destination must differ.');
    if (lines.length === 0) return setError('Add at least one product.');
    if (lines.some((line) => !line.quantity || Number(line.quantity) <= 0)) return setError('Every line needs a quantity.');

    setSaving(thenDispatch ? 'dispatch' : 'create');
    const result = await createTransferAction({
      fromStoreId,
      toStoreId,
      notes: notes || null,
      items: lines.map((line) => ({ variantId: line.variantId, quantity: line.quantity })),
    });

    if (!result.ok) {
      setSaving(null);
      setError(result.message);
      toast.error(result.message);
      return;
    }

    if (thenDispatch) {
      const dispatch = await dispatchTransferAction(result.data.transferId);
      if (!dispatch.ok) {
        setSaving(null);
        toast.error(`Draft created, but dispatch failed: ${dispatch.message}`);
        router.push(`/inventory/transfers/${result.data.transferId}`);
        return;
      }
    }

    setSaving(null);
    toast.success(thenDispatch ? `Transfer ${result.data.reference} dispatched.` : `Transfer ${result.data.reference} saved as draft.`);
    router.push(`/inventory/transfers/${result.data.transferId}`);
  };

  const estimatedValue = lines.reduce((acc, line) => acc + Number(line.quantity || 0) * Number(line.unitCost || 0), 0);

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <Card>
          <CardHeader>
            <CardTitle>Route</CardTitle>
            <CardDescription>Stock is relieved from the source only when the transfer is dispatched.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid items-end gap-2 sm:grid-cols-[1fr_auto_1fr]">
              <div className="space-y-1.5">
                <Label className="text-xs">From store</Label>
                <Select value={fromStoreId} onChange={(event) => setFromStoreId(event.target.value)}>
                  {stores.map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name} ({store.code})
                    </option>
                  ))}
                </Select>
              </div>
              <ArrowRight className="mx-auto mb-2 hidden size-4 text-muted-foreground sm:block" />
              <div className="space-y-1.5">
                <Label className="text-xs">To store</Label>
                <Select value={toStoreId} onChange={(event) => setToStoreId(event.target.value)}>
                  {stores
                    .filter((store) => store.id !== fromStoreId)
                    .map((store) => (
                      <option key={store.id} value={store.id}>
                        {store.name} ({store.code})
                      </option>
                    ))}
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Notes</Label>
              <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={2} placeholder="Optional — e.g. weekly restock" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Products</CardTitle>
            <CardDescription>Availability is shown for the source store.</CardDescription>
          </CardHeader>
          <CardContent>
            <StockLineEditor storeId={fromStoreId} value={lines} onChange={setLines} quantityLabel="Transfer quantity" />
          </CardContent>
        </Card>
      </div>

      <div>
        <Card className="sticky top-16">
          <CardHeader>
            <CardTitle>Summary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <Row label="Lines" value={String(lines.length)} />
            <Row label="Units" value={String(lines.reduce((acc, line) => acc + Number(line.quantity || 0), 0))} />
            <Row label="Estimated value" value={formatMoney(estimatedValue)} />
            <p className="pt-1 text-2xs text-muted-foreground">
              The final value uses each variant&apos;s weighted-average cost at the source store at dispatch time.
            </p>
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
            <div className="space-y-2 pt-2">
              <Button className="w-full" onClick={() => create(true)} loading={saving === 'dispatch'} disabled={lines.length === 0}>
                Create & dispatch
              </Button>
              <Button
                variant="outline"
                className="w-full"
                onClick={() => create(false)}
                loading={saving === 'create'}
                disabled={lines.length === 0}
              >
                Save as draft
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular font-medium">{value}</span>
    </div>
  );
}
