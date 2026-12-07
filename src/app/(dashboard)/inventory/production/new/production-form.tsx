'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, Factory } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/alert';
import { StockLineEditor, type StockLine } from '@/components/forms/stock-line-editor';
import { createProductionAction } from '@/server/actions/production-actions';
import { formatMoney } from '@/lib/formatting/money';

export function ProductionForm({
  stores,
  defaultStoreId,
}: {
  stores: Array<{ id: string; name: string; code: string }>;
  defaultStoreId: string;
}) {
  const router = useRouter();
  const [storeId, setStoreId] = useState(defaultStoreId);
  const [inputs, setInputs] = useState<StockLine[]>([]);
  const [outputs, setOutputs] = useState<StockLine[]>([]);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const inputCost = inputs.reduce((acc, line) => acc + Number(line.quantity || 0) * Number(line.unitCost || 0), 0);
  const outputQty = outputs.reduce((acc, line) => acc + Number(line.quantity || 0), 0);

  const submit = async () => {
    setError(null);
    if (!storeId) return setError('Choose a store.');
    if (inputs.length === 0) return setError('Add the components being consumed.');
    if (outputs.length === 0) return setError('Add at least one finished product.');
    if (inputs.some((line) => Number(line.quantity) <= 0)) return setError('Component quantities must be greater than zero.');
    if (outputs.some((line) => Number(line.quantity) <= 0)) return setError('Output quantities must be greater than zero.');

    setSaving(true);
    const result = await createProductionAction({
      storeId,
      notes: notes || null,
      inputs: inputs.map((line) => ({ variantId: line.variantId, quantity: line.quantity })),
      outputs: outputs.map((line) => ({ variantId: line.variantId, quantity: line.quantity })),
    });
    setSaving(false);

    if (!result.ok) {
      setError(result.message);
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Batch posted.');
    router.push('/inventory/production');
  };

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <Card>
          <CardHeader>
            <CardTitle>Store & notes</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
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
              <Label className="text-xs">Notes</Label>
              <Textarea
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                rows={2}
                placeholder="e.g. Eid gift pack assembly, batch 12"
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <ArrowUp className="size-4 text-destructive" /> Components consumed
            </CardTitle>
            <CardDescription>Stock is relieved at each component&apos;s weighted-average cost.</CardDescription>
          </CardHeader>
          <CardContent>
            <StockLineEditor storeId={storeId} value={inputs} onChange={setInputs} quantityLabel="Quantity used" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <ArrowDown className="size-4 text-success" /> Finished goods produced
            </CardTitle>
            <CardDescription>The total component cost is distributed across these outputs by quantity.</CardDescription>
          </CardHeader>
          <CardContent>
            <StockLineEditor storeId={storeId} value={outputs} onChange={setOutputs} quantityLabel="Quantity produced" />
          </CardContent>
        </Card>
      </div>

      <div>
        <Card className="sticky top-16">
          <CardHeader>
            <CardTitle>Cost reconciliation</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <Row label="Components" value={String(inputs.length)} />
            <Row label="Outputs" value={String(outputs.length)} />
            <Row label="Output units" value={String(outputQty)} />
            <div className="my-2 border-t" />
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Component cost</span>
              <span className="font-semibold tabular">{formatMoney(inputCost)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Gets allocated to</span>
              <span className="font-semibold tabular">{formatMoney(inputCost)} of finished goods</span>
            </div>
            {outputs.length > 0 && outputQty > 0 ? (
              <p className="text-2xs text-muted-foreground">
                Average finished cost {formatMoney(inputCost / outputQty)} per unit.
              </p>
            ) : null}

            <Alert variant="info" className="mt-2">
              <span className="text-xs">
                Posting relieves the components, values the finished goods at the same total cost and records both movements in
                the ledger. Total inventory value across the business does not change.
              </span>
            </Alert>

            {error ? <p className="text-xs text-destructive">{error}</p> : null}
            <Button className="w-full" onClick={submit} loading={saving} disabled={inputs.length === 0 || outputs.length === 0}>
              <Factory className="size-4" /> Post batch
            </Button>
            <p className="text-2xs text-muted-foreground">
              If a component has no recorded cost, receive it through a purchase first — otherwise the output would be valued
              at zero.
            </p>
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
