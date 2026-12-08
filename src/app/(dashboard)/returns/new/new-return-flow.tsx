'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Loader2, PackageSearch, Search, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';
import { searchOrderForReturn, createReturnAction } from '@/server/actions/return-actions';
import { formatMoney, formatQty } from '@/lib/formatting/money';

interface OrderSummary {
  id: string;
  orderNumber: string;
  customerName: string;
  status: string;
  grandTotal: string;
}

interface OrderItem {
  id: string;
  productName: string;
  sku: string;
  attributesSnapshot: string | null;
  deliveredQuantity: string;
  returnableQuantity: string;
  unitPrice: string;
}

export function NewReturnFlow() {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<OrderSummary[]>([]);
  const [order, setOrder] = useState<{ id: string; orderNumber: string; customerName: string; items: OrderItem[] } | null>(null);
  const [loadingOrder, setLoadingOrder] = useState(false);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const requestKey = useRef('');

  const search = async () => {
    if (query.trim().length < 2) return;
    setSearching(true);
    const result = await searchOrderForReturn(query);
    setSearching(false);
    if (result.ok) setResults(result.data);
    else toast.error(result.message);
  };

  const pickOrder = async (orderId: string) => {
    setLoadingOrder(true);
    setError(null);
    try {
      const response = await fetch(`/api/orders/${orderId}/returnable`);
      const payload = await response.json();
      if (!response.ok) {
        toast.error(payload?.error?.message ?? 'Could not load the order.');
        return;
      }
      setOrder(payload.data);
      setQuantities(Object.fromEntries(payload.data.items.map((item: OrderItem) => [item.id, ''])));
    } finally {
      setLoadingOrder(false);
    }
  };

  const submit = async () => {
    setError(null);
    if (!order) return setError('Choose an order first.');
    const items = Object.entries(quantities)
      .filter(([, qty]) => qty && Number(qty) > 0)
      .map(([orderItemId, quantity]) => ({ orderItemId, quantity }));
    if (items.length === 0) return setError('Enter the quantity being returned for at least one item.');
    for (const item of order.items) {
      const raw = quantities[item.id] ?? '';
      if (!raw) continue;
      const quantity = Number(raw);
      if (!/^\d+(\.\d{1,3})?$/.test(raw) || quantity <= 0 || quantity > Number(item.returnableQuantity)) {
        return setError(`Enter a return quantity between 0 and ${item.returnableQuantity} for ${item.sku}.`);
      }
    }
    if (reason.trim().length < 5) return setError('Describe why the customer is returning the goods.');

    setSubmitting(true);
    if (!requestKey.current) requestKey.current = crypto.randomUUID();
    const result = await createReturnAction({ orderId: order.id, requestKey: requestKey.current, reason, notes: notes || null, items });
    setSubmitting(false);
    if (!result.ok) {
      setError(result.message);
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Return created.');
    router.push(`/orders/${order.id}`);
  };

  if (order) {
    const selectedUnits = Object.values(quantities).reduce((acc, qty) => acc + Number(qty || 0), 0);
    return (
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <div className="space-y-1">
                <CardTitle>Order {order.orderNumber}</CardTitle>
                <CardDescription>{order.customerName}</CardDescription>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setOrder(null)}>
                Change order
              </Button>
            </CardHeader>
            <CardContent className="space-y-2">
              {order.items.length === 0 ? (
                <Alert variant="warning">Every delivered line on this order has already been returned.</Alert>
              ) : (
                order.items.map((item) => (
                  <div key={item.id} className="flex items-center gap-3 rounded border p-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">{item.productName}</p>
                      <p className="text-2xs text-muted-foreground">
                        {item.sku}
                        {item.attributesSnapshot ? ` · ${item.attributesSnapshot}` : ''} · delivered {formatQty(item.deliveredQuantity)} ·{' '}
                        <span className="font-medium text-foreground">{formatQty(item.returnableQuantity)} returnable</span>
                      </p>
                    </div>
                    <div className="w-24">
                      <Label className="sr-only">Return quantity</Label>
                      <Input
                        value={quantities[item.id] ?? ''}
                        onChange={(event) =>
                          setQuantities({ ...quantities, [item.id]: event.target.value.replace(/[^\d.]/g, '') })
                        }
                        placeholder="0"
                        className="h-8 text-right tabular"
                        inputMode="decimal"
                        type="number"
                        min="0"
                        max={Number(item.returnableQuantity)}
                        step="0.001"
                      />
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setQuantities({ ...quantities, [item.id]: item.returnableQuantity })}
                      className="text-2xs"
                    >
                      All
                    </Button>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Reason</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Why is it coming back? *</Label>
                <Input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="e.g. wrong size, damaged in transit" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Internal notes</Label>
                <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={2} />
              </div>
            </CardContent>
          </Card>
        </div>

        <div>
          <Card className="sticky top-16">
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5">
                <Undo2 className="size-4" /> Return summary
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Lines</span>
                <span className="tabular">{Object.values(quantities).filter((qty) => Number(qty) > 0).length}</span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Units</span>
                <span className="tabular">{formatQty(selectedUnits)}</span>
              </div>
              <Alert variant="info" className="mt-2">
                <span className="text-xs">
                  The refundable amount is computed from the original line, keeping any allocated order discount. Stock moves
                  only when the item is physically received with an immediate Sellable, Damaged or Non-Sellable disposition.
                </span>
              </Alert>
              {error ? <p className="text-xs text-destructive">{error}</p> : null}
              <Button className="w-full" onClick={submit} loading={submitting} disabled={order.items.length === 0}>
                Create return
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>Find the order</CardTitle>
          <CardDescription>Search by order number, customer name or phone.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-2">
            <div className="relative flex-1">
              {searching ? (
                <Loader2 className="absolute left-2.5 top-2.5 size-4 animate-spin text-muted-foreground" />
              ) : (
                <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              )}
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => event.key === 'Enter' && search()}
                placeholder="e.g. ORD-2026-00042 or 017XXXXXXXX"
                className="pl-8"
                autoFocus
              />
            </div>
            <Button onClick={search} loading={searching}>
              Search
            </Button>
          </div>

          {results.length === 0 ? (
            <p className="text-xs text-muted-foreground">Only Delivered or Partially Delivered orders can be returned.</p>
          ) : (
            <div className="divide-y rounded-md border">
              {results.map((result) => (
                <button
                  key={result.id}
                  type="button"
                  onClick={() => pickOrder(result.id)}
                  disabled={loadingOrder}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-accent disabled:opacity-60"
                >
                  <div>
                    <p className="text-sm font-medium">{result.orderNumber}</p>
                    <p className="text-2xs text-muted-foreground">
                      {result.customerName} · {result.status.replaceAll('_', ' ').toLowerCase()}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs tabular">{formatMoney(result.grandTotal)}</span>
                    {loadingOrder ? <Loader2 className="size-3.5 animate-spin" /> : <PackageSearch className="size-3.5 text-muted-foreground" />}
                  </div>
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Return rules</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-xs text-muted-foreground">
          <p>• Only delivered quantity can be returned; quantities already returned are excluded.</p>
          <p>• The refundable amount is the original line value — including its share of any order discount.</p>
          <p>• Stock moves only at physical receipt: sellable units return to available stock; damaged and non-sellable units stay unavailable.</p>
          <p>• Refunds are capped at what the customer actually paid; paying more needs an authorised exception.</p>
        </CardContent>
      </Card>
    </div>
  );
}
