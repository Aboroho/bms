'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ArrowLeftRight, Loader2, PackageSearch, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';
import { Money } from '@/components/shared/money';
import { formatMoney, formatQty } from '@/lib/formatting/money';
import { createExchangeAction, searchOrderForReturn } from '@/server/actions/return-actions';

interface OrderSummary {
  id: string;
  orderNumber: string;
  customerName: string;
  status: string;
  grandTotal: string;
}

interface ReturnableLine {
  id: string;
  variantId: string;
  productName: string;
  sku: string;
  attributesSnapshot: string | null;
  deliveredQuantity: string;
  returnableQuantity: string;
  unitPrice: string;
}

interface OrderForExchange {
  id: string;
  orderNumber: string;
  customerName: string;
  storeId: string;
  items: ReturnableLine[];
}

interface VariantHit {
  variantId: string;
  productName: string;
  variantName: string | null;
  sku: string;
  attributes: string;
  price: string;
  available: number;
}

interface OutLine {
  variantId: string;
  sku: string;
  label: string;
  price: string;
  quantity: string;
}

const lineValue = (price: string, quantity: string) => {
  const qty = Number(quantity || 0);
  return Number.isFinite(qty) ? qty * Number(price) : 0;
};

export function NewExchangeFlow({ initialOrderId }: { initialOrderId?: string }) {
  const router = useRouter();
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<OrderSummary[]>([]);
  const [order, setOrder] = useState<OrderForExchange | null>(null);
  const [loadingOrder, setLoadingOrder] = useState(false);

  const [returnQty, setReturnQty] = useState<Record<string, string>>({});

  const [productQuery, setProductQuery] = useState('');
  const [productSearching, setProductSearching] = useState(false);
  const [hits, setHits] = useState<VariantHit[]>([]);
  const [outLines, setOutLines] = useState<OutLine[]>([]);

  const [charge, setCharge] = useState('');
  const [chargeReason, setChargeReason] = useState('');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const search = async () => {
    if (query.trim().length < 2) return;
    setSearching(true);
    const result = await searchOrderForReturn(query);
    setSearching(false);
    if (result.ok) setResults(result.data);
    else toast.error(result.message);
  };

  const pickOrder = useCallback(async (orderId: string) => {
    setLoadingOrder(true);
    setError(null);
    try {
      const response = await fetch(`/api/orders/${encodeURIComponent(orderId)}/exchangeable`);
      const payload = await response.json();
      if (!response.ok) {
        toast.error(payload?.error?.message ?? 'Could not load the order.');
        return;
      }
      setOrder(payload.data);
      setReturnQty(Object.fromEntries(payload.data.items.map((item: ReturnableLine) => [item.id, ''])));
      setOutLines([]);
    } catch {
      toast.error('Could not reach the server. Retry loading the order.');
    } finally {
      setLoadingOrder(false);
    }
  }, []);

  useEffect(() => {
    if (initialOrderId) void pickOrder(initialOrderId);
  }, [initialOrderId, pickOrder]);

  const searchProducts = async () => {
    if (!order || productQuery.trim().length < 2) return;
    setProductSearching(true);
    try {
      const response = await fetch(
        `/api/products/search?q=${encodeURIComponent(productQuery.trim())}&storeId=${encodeURIComponent(order.storeId)}`,
      );
      const payload = await response.json();
      if (!response.ok) {
        toast.error(payload?.error?.message ?? 'Could not search the catalogue.');
        return;
      }
      setHits(payload.data);
      if (payload.data.length === 0) toast.info('No matching item.');
    } finally {
      setProductSearching(false);
    }
  };

  const addOutLine = (hit: VariantHit) => {
    setOutLines((current) => {
      const existing = current.find((line) => line.variantId === hit.variantId);
      if (existing) {
        return current.map((line) =>
          line.variantId === hit.variantId ? { ...line, quantity: String(Number(line.quantity || 0) + 1) } : line,
        );
      }
      return [
        ...current,
        {
          variantId: hit.variantId,
          sku: hit.sku,
          label: `${hit.productName}${hit.variantName ? ` — ${hit.variantName}` : ''}`,
          price: hit.price,
          quantity: '1',
        },
      ];
    });
    setProductQuery('');
    setHits([]);
  };

  const returnedValue = useMemo(() => {
    if (!order) return 0;
    return Object.entries(returnQty).reduce((total, [orderItemId, quantity]) => {
      const line = order.items.find((item) => item.id === orderItemId);
      return line ? total + lineValue(line.unitPrice, quantity) : total;
    }, 0);
  }, [order, returnQty]);

  const newValue = useMemo(
    () => outLines.reduce((total, line) => total + lineValue(line.price, line.quantity), 0),
    [outLines],
  );

  const fee = Number(charge || 0);
  const priceDifference = newValue - returnedValue + fee;
  const selectedReturnUnits = Object.values(returnQty).reduce((total, quantity) => total + Number(quantity || 0), 0);

  const submit = async () => {
    setError(null);
    if (!order) return setError('Choose an order first.');
    const returnedItems = Object.entries(returnQty)
      .filter(([, quantity]) => Number(quantity) > 0)
      .map(([orderItemId, quantity]) => ({ orderItemId, quantity }));
    const newItems = outLines
      .filter((line) => Number(line.quantity) > 0)
      .map((line) => ({ variantId: line.variantId, quantity: line.quantity }));

    if (returnedItems.length === 0) return setError('Choose at least one item the customer is handing back.');
    if (newItems.length === 0) return setError('Add at least one item the customer is taking instead.');
    if (reason.trim().length < 5) return setError('Describe why the exchange is happening.');
    if (fee > 0 && chargeReason.trim().length < 3) return setError('Say what the handling fee is for.');

    setSubmitting(true);
    let result: Awaited<ReturnType<typeof createExchangeAction>>;
    try {
      result = await createExchangeAction({
        orderId: order.id,
        idempotencyKey,
        reason,
        notes: notes || null,
        returnedItems,
        newItems,
        exchangeCharge: charge || '0',
        chargeReason: chargeReason || null,
      });
    } catch {
      setSubmitting(false);
      setError('No confirmation was received. Retry this unchanged exchange; the submission key prevents a duplicate.');
      return;
    }
    setSubmitting(false);

    if (!result.ok) {
      setError(result.message);
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Exchange completed.');
    router.push(`/orders/${order.id}`);
  };

  if (!order) {
    return (
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Find the order</CardTitle>
            <CardDescription>Search by order number, customer name or phone. The goods must already have left.</CardDescription>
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
              <p className="text-xs text-muted-foreground">Only dispatched or delivered orders can be exchanged.</p>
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
                      {loadingOrder ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <PackageSearch className="size-3.5 text-muted-foreground" />
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>How an exchange is booked</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted-foreground">
            <p>• The returned units are reversed at the price the customer paid, never today’s price.</p>
            <p>• The replacement is a counter sale of the new item, on the order’s own revenue account.</p>
            <p>• A handling fee is income (4030), not a discount against the replacement.</p>
            <p>• Only the difference moves cash: positive means the customer pays, negative means we refund.</p>
            <p>• Stock moves in the same transaction — returned units back in at original cost, replacement out at today’s average cost.</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div className="space-y-1">
              <CardTitle>Order {order.orderNumber}</CardTitle>
              <CardDescription>{order.customerName} · what is coming back</CardDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setOrder(null)}>
              Change order
            </Button>
          </CardHeader>
          <CardContent className="space-y-2">
            {order.items.length === 0 ? (
              <Alert variant="warning">Every delivered line on this order has already been returned or exchanged.</Alert>
            ) : (
              order.items.map((item) => (
                <div key={item.id} className="flex items-center gap-3 rounded border p-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{item.productName}</p>
                    <p className="text-2xs text-muted-foreground">
                      {item.sku}
                      {item.attributesSnapshot ? ` · ${item.attributesSnapshot}` : ''} · {formatMoney(item.unitPrice)} each ·{' '}
                      <span className="font-medium text-foreground">{formatQty(item.returnableQuantity)} returnable</span>
                    </p>
                  </div>
                  <div className="w-24">
                    <Label className="sr-only">Return quantity for {item.sku}</Label>
                    <Input
                      value={returnQty[item.id] ?? ''}
                      onChange={(event) =>
                        setReturnQty({ ...returnQty, [item.id]: event.target.value.replace(/[^\d.]/g, '') })
                      }
                      placeholder="0"
                      className="h-8 text-right tabular"
                      inputMode="decimal"
                    />
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setReturnQty({ ...returnQty, [item.id]: item.returnableQuantity })}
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
            <CardTitle>What the customer is taking instead</CardTitle>
            <CardDescription>Search the catalogue for this order’s store; availability is checked server-side again.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex gap-2">
              <div className="relative flex-1">
                {productSearching ? (
                  <Loader2 className="absolute left-2.5 top-2.5 size-4 animate-spin text-muted-foreground" />
                ) : (
                  <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
                )}
                <Input
                  value={productQuery}
                  onChange={(event) => setProductQuery(event.target.value)}
                  onKeyDown={(event) => event.key === 'Enter' && searchProducts()}
                  placeholder="Search by product name, SKU or barcode"
                  className="pl-8"
                />
              </div>
              <Button onClick={searchProducts} loading={productSearching} variant="outline">
                Find
              </Button>
            </div>

            {hits.length > 0 ? (
              <div className="max-h-56 divide-y overflow-y-auto rounded-md border">
                {hits.map((hit) => (
                  <button
                    key={hit.variantId}
                    type="button"
                    onClick={() => addOutLine(hit)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-accent"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium">
                        {hit.productName}
                        {hit.variantName ? ` — ${hit.variantName}` : ''}
                      </p>
                      <p className="text-2xs text-muted-foreground">
                        {hit.sku} · {hit.available} available
                      </p>
                    </div>
                    <span className="shrink-0 text-xs tabular">{formatMoney(hit.price)}</span>
                  </button>
                ))}
              </div>
            ) : null}

            {outLines.length === 0 ? (
              <p className="text-xs text-muted-foreground">Nothing selected yet.</p>
            ) : (
              <div className="space-y-2">
                {outLines.map((line) => (
                  <div key={line.variantId} className="flex items-center gap-3 rounded border p-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">{line.label}</p>
                      <p className="text-2xs text-muted-foreground">
                        {line.sku} · {formatMoney(line.price)} each
                      </p>
                    </div>
                    <div className="w-20">
                      <Label className="sr-only">Quantity for {line.sku}</Label>
                      <Input
                        value={line.quantity}
                        onChange={(event) =>
                          setOutLines((current) =>
                            current.map((row) =>
                              row.variantId === line.variantId
                                ? { ...row, quantity: event.target.value.replace(/[^\d.]/g, '') }
                                : row,
                            ),
                          )
                        }
                        className="h-8 text-right tabular"
                        inputMode="decimal"
                      />
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-2xs"
                      onClick={() => setOutLines((current) => current.filter((row) => row.variantId !== line.variantId))}
                    >
                      Remove
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Reason and charges</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Why is the exchange happening? *</Label>
              <Input
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="e.g. wrong size, colour not as shown"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs">Handling fee (optional)</Label>
                <Input
                  value={charge}
                  onChange={(event) => setCharge(event.target.value.replace(/[^\d.]/g, ''))}
                  placeholder="0.00"
                  inputMode="decimal"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Fee reason</Label>
                <Input
                  value={chargeReason}
                  onChange={(event) => setChargeReason(event.target.value)}
                  placeholder="e.g. restocking, hygiene item"
                />
              </div>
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
              <ArrowLeftRight className="size-4" /> Exchange summary
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Units coming back</span>
              <span className="tabular">{formatQty(selectedReturnUnits)}</span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Returned value</span>
              <Money value={returnedValue} muted />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Replacement value</span>
              <Money value={newValue} muted />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Handling fee</span>
              <Money value={fee} muted />
            </div>
            <div className="flex items-center justify-between border-t pt-2 text-sm font-semibold">
              <span>{priceDifference >= 0 ? 'Customer pays' : 'Refund to customer'}</span>
              <Money value={Math.abs(priceDifference)} />
            </div>
            <p className="text-2xs text-muted-foreground">
              Only this difference moves cash. The stock and the revenue reversal are posted regardless of which way it goes.
            </p>
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
            <Button
              className="w-full"
              onClick={submit}
              loading={submitting}
              disabled={order.items.length === 0 || outLines.length === 0}
            >
              Complete exchange
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
