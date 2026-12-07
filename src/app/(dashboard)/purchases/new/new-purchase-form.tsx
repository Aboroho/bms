'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Plus, Receipt, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { StockLineEditor, type StockLine } from '@/components/forms/stock-line-editor';
import { createPurchaseAction } from '@/server/actions/purchasing-actions';
import { formatMoney } from '@/lib/formatting/money';

interface Charge {
  name: string;
  amount: string;
}

export function NewPurchaseForm({
  stores,
  suppliers,
  defaultStoreId,
  canSeeCost: _canSeeCost,
}: {
  stores: Array<{ id: string; name: string; code: string }>;
  suppliers: Array<{ id: string; name: string; code: string }>;
  defaultStoreId: string;
  canSeeCost: boolean;
}) {
  const router = useRouter();
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? '');
  const [storeId, setStoreId] = useState(defaultStoreId);
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('');
  const [orderDate, setOrderDate] = useState(new Date().toISOString().slice(0, 10));
  const [expectedDate, setExpectedDate] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<StockLine[]>([]);
  const [charges, setCharges] = useState<Charge[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const subtotal = lines.reduce((acc, line) => acc + Number(line.quantity || 0) * Number(line.unitCost || 0), 0);
  const chargesTotal = charges.reduce((acc, charge) => acc + Number(charge.amount || 0), 0);
  const grandTotal = subtotal + chargesTotal;

  const submit = async () => {
    setError(null);
    if (!supplierId) return setError('Select a supplier.');
    if (!storeId) return setError('Select the receiving store.');
    if (lines.length === 0) return setError('Add at least one product.');
    if (lines.some((line) => !line.unitCost || Number(line.unitCost) < 0)) return setError('Every line needs a unit cost.');

    setSaving(true);
    const result = await createPurchaseAction({
      supplierId,
      storeId,
      supplierInvoiceNo: supplierInvoiceNo || null,
      orderDate: orderDate || null,
      expectedDate: expectedDate || null,
      notes: notes || null,
      items: lines.map((line) => ({ variantId: line.variantId, quantity: line.quantity, unitCost: line.unitCost })),
      charges: charges.filter((charge) => charge.name && Number(charge.amount) > 0).map((charge) => ({ name: charge.name, amount: charge.amount })),
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Purchase created.');
    router.push(`/purchases/${result.data.purchaseId}`);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <Card>
          <CardHeader>
            <CardTitle>Supplier & dates</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Supplier *</Label>
              <Select value={supplierId} onChange={(event) => setSupplierId(event.target.value)}>
                {suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name} ({supplier.code})
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Receiving store *</Label>
              <Select value={storeId} onChange={(event) => setStoreId(event.target.value)}>
                {stores.map((store) => (
                  <option key={store.id} value={store.id}>
                    {store.name} ({store.code})
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Supplier invoice no.</Label>
              <Input value={supplierInvoiceNo} onChange={(event) => setSupplierInvoiceNo(event.target.value)} placeholder="optional" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Invoice date</Label>
              <Input type="date" value={orderDate} onChange={(event) => setOrderDate(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Expected delivery</Label>
              <Input type="date" value={expectedDate} onChange={(event) => setExpectedDate(event.target.value)} />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Items purchased</CardTitle>
            <CardDescription>Costs are per unit, before landed charges.</CardDescription>
          </CardHeader>
          <CardContent>
            <StockLineEditor storeId={storeId} value={lines} onChange={setLines} showCost quantityLabel="Quantity" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div className="space-y-1">
              <CardTitle>Landed charges</CardTitle>
              <CardDescription>Freight, duty, handling — allocated across the lines by value.</CardDescription>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCharges([...charges, { name: '', amount: '' }])}
            >
              <Plus className="size-3.5" /> Add charge
            </Button>
          </CardHeader>
          <CardContent className="space-y-2">
            {charges.length === 0 ? (
              <p className="text-xs text-muted-foreground">No charges. The landed cost equals the invoice cost.</p>
            ) : (
              charges.map((charge, index) => (
                <div key={index} className="flex items-center gap-2">
                  <Input
                    value={charge.name}
                    onChange={(event) =>
                      setCharges(charges.map((c, i) => (i === index ? { ...c, name: event.target.value } : c)))
                    }
                    placeholder="e.g. Transport"
                    className="h-8 flex-1"
                  />
                  <Input
                    value={charge.amount}
                    onChange={(event) =>
                      setCharges(
                        charges.map((c, i) => (i === index ? { ...c, amount: event.target.value.replace(/[^\d.]/g, '') } : c)),
                      )
                    }
                    placeholder="0.00"
                    className="h-8 w-28 text-right tabular"
                    inputMode="decimal"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setCharges(charges.filter((_, i) => i !== index))}
                    aria-label="Remove charge"
                  >
                    <Trash2 className="size-3.5 text-muted-foreground" />
                  </Button>
                </div>
              ))
            )}
            <div className="space-y-1.5 pt-1">
              <Label className="text-xs">Notes</Label>
              <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={2} />
            </div>
          </CardContent>
        </Card>
      </div>

      <div>
        <Card className="sticky top-16">
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <Receipt className="size-4" /> Invoice summary
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 text-sm">
            <Row label={`Goods (${lines.length} line${lines.length === 1 ? '' : 's'})`} value={formatMoney(subtotal)} />
            {chargesTotal > 0 ? <Row label="Landed charges" value={formatMoney(chargesTotal)} /> : null}
            <div className="my-2 border-t" />
            <div className="flex items-center justify-between">
              <span className="font-semibold">Payable</span>
              <span className="text-lg font-semibold tabular">{formatMoney(grandTotal)}</span>
            </div>
            {lines.length > 0 && subtotal > 0 ? (
              <p className="text-2xs text-muted-foreground">
                Each line&apos;s landed unit cost = (line value + its share of charges) ÷ quantity. That value capitalises into
                stock when received.
              </p>
            ) : null}

            {error ? <p className="text-xs text-destructive">{error}</p> : null}
            <Button className="w-full" onClick={submit} loading={saving} disabled={lines.length === 0}>
              Create purchase order
            </Button>
            <p className="text-2xs text-muted-foreground">
              Stock is not affected yet — receive the purchase when the goods arrive (partial receipts are supported).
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
      <span className="tabular">{value}</span>
    </div>
  );
}
