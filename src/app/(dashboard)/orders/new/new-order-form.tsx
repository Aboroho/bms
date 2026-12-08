'use client';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { AlertCircle, Check, ShoppingBag, Undo2, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';
import { ProductPicker, type PickerLine } from '@/components/forms/product-picker';
import { CustomerPicker, type SelectedCustomer } from '@/components/forms/customer-picker';
import { orderFormSchema, createOrderAction, createExchangeOrderAction, type OrderFormValues } from '@/server/actions/order-actions';
import { formatMoney } from '@/lib/formatting/money';

export interface ExchangeOrderContext {
  id: string;
  orderNumber: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  shippingAddress: string | null;
  shippingArea: string | null;
  shippingCity: string | null;
  shippingDistrict: string | null;
  shippingPostcode: string | null;
  lines: Array<{ orderItemId: string; productName: string; sku: string; attributes: string | null; eligibleQuantity: string }>;
}

interface Props {
  stores: Array<{ id: string; name: string; code: string }>;
  channels: Array<{ id: string; name: string }>;
  paymentMethods: Array<{ id: string; name: string; kind: string }>;
  defaultStoreId: string;
  canDiscount: boolean;
  canCreateCustomer: boolean;
  exchange?: ExchangeOrderContext | null;
}

const EMPTY: OrderFormValues = {
  storeId: '',
  orderType: 'ONLINE',
  salesChannelId: null,
  customerId: null,
  customerName: '',
  customerPhone: '',
  customerEmail: '',
  shippingAddress: '',
  shippingArea: '',
  shippingCity: '',
  shippingDistrict: '',
  shippingPostcode: '',
  items: [],
  discountType: 'NONE',
  discountValue: '',
  discountReason: '',
  deliveryCharge: '0',
  internalNotes: '',
  customerNotes: '',
  confirmImmediately: false,
};

export function NewOrderForm({ stores, channels, defaultStoreId, canDiscount, canCreateCustomer, exchange }: Props) {
  const router = useRouter();
  const [lines, setLines] = useState<PickerLine[]>([]);
  const [customer, setCustomer] = useState<SelectedCustomer | null>(exchange?.customerId ? {
    id: exchange.customerId,
    name: exchange.customerName,
    phone: exchange.customerPhone,
    email: exchange.customerEmail,
    addressLine: exchange.shippingAddress,
    area: exchange.shippingArea,
    city: exchange.shippingCity,
    district: exchange.shippingDistrict,
    postcode: exchange.shippingPostcode,
  } : null);
  const [returnedQuantities, setReturnedQuantities] = useState<Record<string, string>>({});
  const [exchangeReason, setExchangeReason] = useState('');
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitIntent, setSubmitIntent] = useState<'confirm' | 'pending' | 'draft'>('pending');
  const requestKey = useRef('');

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<OrderFormValues>({
    resolver: zodResolver(orderFormSchema),
    defaultValues: {
      ...EMPTY,
      storeId: defaultStoreId,
      customerId: exchange?.customerId ?? null,
      customerName: exchange?.customerName ?? '',
      customerPhone: exchange?.customerPhone ?? '',
      customerEmail: exchange?.customerEmail ?? '',
      shippingAddress: exchange?.shippingAddress ?? '',
      shippingArea: exchange?.shippingArea ?? '',
      shippingCity: exchange?.shippingCity ?? '',
      shippingDistrict: exchange?.shippingDistrict ?? '',
      shippingPostcode: exchange?.shippingPostcode ?? '',
      orderType: exchange ? 'EXCHANGE' : 'ONLINE',
      confirmImmediately: false,
      saveAsDraft: false,
    },
  });

  const storeId = watch('storeId');
  const orderType = watch('orderType');
  const discountType = watch('discountType');
  const discountValue = watch('discountValue');
  const deliveryCharge = watch('deliveryCharge');

  const subtotal = useMemo(
    () =>
      lines.reduce((acc, line) => {
        const unit = Number(line.manualUnitPrice || line.discountPrice || line.price);
        return acc + unit * Number(line.quantity || 0);
      }, 0),
    [lines],
  );

  const discountAmount = useMemo(() => {
    const value = Number(discountValue || 0);
    if (discountType === 'FIXED') return Math.min(value, subtotal);
    if (discountType === 'PERCENTAGE') return Math.round(((subtotal * Math.min(value, 100)) / 100) * 100) / 100;
    return 0;
  }, [discountType, discountValue, subtotal]);

  const grandTotal = Math.max(0, subtotal - discountAmount + Number(deliveryCharge || 0));

  const onSubmit = async (values: OrderFormValues) => {
    setServerError(null);
    if (lines.length === 0) {
      setServerError('Add at least one product to the order.');
      return;
    }
    const returnedItems = Object.entries(returnedQuantities)
      .filter(([, quantity]) => Number(quantity) > 0)
      .map(([orderItemId, quantity]) => ({ orderItemId, quantity }));
    if (exchange && returnedItems.length === 0) {
      setServerError('Select at least one delivered quantity from the original order.');
      return;
    }
    if (exchange) {
      for (const line of exchange.lines) {
        const raw = returnedQuantities[line.orderItemId] ?? '';
        if (!raw) continue;
        const quantity = Number(raw);
        if (!/^\d+(\.\d{1,3})?$/.test(raw) || quantity <= 0 || quantity > Number(line.eligibleQuantity)) {
          setServerError(`Enter an exchange quantity between 0 and ${line.eligibleQuantity} for ${line.sku}.`);
          return;
        }
      }
    }
    if (exchange && exchangeReason.trim().length < 5) {
      setServerError('Describe the reason for the exchange.');
      return;
    }

    const payload = {
      ...values,
      customerId: customer?.id ?? null,
      customerName: customer?.name ?? values.customerName,
      customerPhone: customer?.phone ?? values.customerPhone,
      storeId,
      items: lines.map((line) => ({
        variantId: line.variantId,
        quantity: line.quantity,
        manualUnitPrice: line.manualUnitPrice || null,
      })),
      confirmImmediately: submitIntent === 'confirm',
      saveAsDraft: submitIntent === 'draft',
    };

    if (!requestKey.current) requestKey.current = crypto.randomUUID();
    const result = exchange
      ? await createExchangeOrderAction({
          ...payload,
          requestKey: requestKey.current,
          originalOrderId: exchange.id,
          reason: exchangeReason,
          returnedItems,
        })
      : await createOrderAction(payload);
    if (!result.ok) {
      setServerError(result.message);
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Order created.');
    router.push(`/orders/${result.data.orderId}`);
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="grid gap-4 lg:grid-cols-3" noValidate>
      <div className="space-y-4 lg:col-span-2">
        {exchange ? (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5"><Undo2 className="size-4" /> Original order {exchange.orderNumber}</CardTitle>
              <CardDescription>Only eligible delivered quantities can be exchanged. They enter Return Processing; no stock is added yet.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {exchange.lines.map((line) => (
                <div key={line.orderItemId} className="flex flex-wrap items-center gap-3 rounded-md border p-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{line.productName}</p>
                    <p className="text-2xs text-muted-foreground">{line.sku}{line.attributes ? ` · ${line.attributes}` : ''} · {line.eligibleQuantity} eligible</p>
                  </div>
                  <Input
                    value={returnedQuantities[line.orderItemId] ?? ''}
                    onChange={(event) => setReturnedQuantities({ ...returnedQuantities, [line.orderItemId]: event.target.value.replace(/[^\d.]/g, '') })}
                    className="h-8 w-24 text-right tabular"
                    inputMode="decimal"
                    type="number"
                    min="0"
                    max={Number(line.eligibleQuantity)}
                    step="0.001"
                    placeholder="0"
                    aria-label={`Exchange quantity for ${line.productName}`}
                  />
                  <Button type="button" variant="outline" size="sm" onClick={() => setReturnedQuantities({ ...returnedQuantities, [line.orderItemId]: line.eligibleQuantity })}>All</Button>
                </div>
              ))}
              <Field label="Exchange reason" required error={exchangeReason.length > 0 && exchangeReason.trim().length < 5 ? 'Enter at least 5 characters' : undefined}>
                <Input value={exchangeReason} onChange={(event) => setExchangeReason(event.target.value)} placeholder="Wrong size, changed colour…" />
              </Field>
            </CardContent>
          </Card>
        ) : null}
        <Card>
          <CardHeader>
            <CardTitle>Products</CardTitle>
            <CardDescription>Prices come from the catalogue; override per line only when authorised.</CardDescription>
          </CardHeader>
          <CardContent>
            <ProductPicker
              storeId={storeId}
              value={lines}
              onChange={setLines}
              error={lines.length === 0 && serverError ? 'Add at least one product' : undefined}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <UserPlus className="size-4" /> Customer & delivery
            </CardTitle>
            <CardDescription>
              Search an existing customer or enter the details manually. The snapshot is stored on the order.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <CustomerPicker
              value={customer}
              onChange={(selected) => {
                setCustomer(selected);
                if (selected) {
                  setValue('customerName', selected.name);
                  setValue('customerPhone', selected.phone);
                  setValue('customerEmail', selected.email ?? '');
                  if (selected.addressLine) setValue('shippingAddress', selected.addressLine);
                  if (selected.area) setValue('shippingArea', selected.area);
                  if (selected.city) setValue('shippingCity', selected.city);
                  if (selected.district) setValue('shippingDistrict', selected.district);
                  if (selected.postcode) setValue('shippingPostcode', selected.postcode);
                }
              }}
              canCreate={canCreateCustomer}
            />

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Customer name" required error={errors.customerName?.message}>
                <Input {...register('customerName')} placeholder="Full name" aria-invalid={!!errors.customerName} disabled={!!customer} />
              </Field>
              <Field label="Phone" required error={errors.customerPhone?.message}>
                <Input
                  {...register('customerPhone')}
                  placeholder="01XXXXXXXXX"
                  inputMode="tel"
                  aria-invalid={!!errors.customerPhone}
                  disabled={!!customer}
                />
              </Field>
              <Field label="Email" error={errors.customerEmail?.message} className="sm:col-span-2">
                <Input {...register('customerEmail')} type="email" placeholder="optional" />
              </Field>
              <Field label="Delivery address" error={errors.shippingAddress?.message} className="sm:col-span-2">
                <Textarea {...register('shippingAddress')} rows={2} placeholder="House, road, landmark" />
              </Field>
              <Field label="Area / Thana" error={errors.shippingArea?.message}>
                <Input {...register('shippingArea')} />
              </Field>
              <Field label="City" error={errors.shippingCity?.message}>
                <Input {...register('shippingCity')} />
              </Field>
              <Field label="District" error={errors.shippingDistrict?.message}>
                <Input {...register('shippingDistrict')} />
              </Field>
              <Field label="Postcode" error={errors.shippingPostcode?.message}>
                <Input {...register('shippingPostcode')} inputMode="numeric" />
              </Field>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Order details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Field label="Store" required error={errors.storeId?.message}>
              <Select {...register('storeId')} aria-invalid={!!errors.storeId}>
                {stores.map((store) => (
                  <option key={store.id} value={store.id}>
                    {store.name} ({store.code})
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Order type">
              <Select {...register('orderType')} disabled={!!exchange}>
                <option value="ONLINE">Online delivery</option>
                <option value="IN_STORE">In store / counter</option>
                <option value="PREORDER">Pre-order</option>
                {exchange ? <option value="EXCHANGE">Exchange</option> : null}
              </Select>
            </Field>

            {orderType !== 'IN_STORE' ? (
              <>
                <Field label="Delivery charge" error={errors.deliveryCharge?.message}>
                  <Input {...register('deliveryCharge')} inputMode="decimal" placeholder="0" />
                </Field>
                <Field label="Sales channel">
                  <Select {...register('salesChannelId')}>
                    <option value="">Not specified</option>
                    {channels.map((channel) => (
                      <option key={channel.id} value={channel.id}>
                        {channel.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </>
            ) : null}

            {canDiscount ? (
              <>
                <Field label="Discount">
                  <Select {...register('discountType')}>
                    <option value="NONE">No discount</option>
                    <option value="FIXED">Fixed amount</option>
                    <option value="PERCENTAGE">Percentage</option>
                  </Select>
                </Field>
                {discountType !== 'NONE' ? (
                  <>
                    <Field label={discountType === 'PERCENTAGE' ? 'Discount %' : 'Discount amount'}>
                      <Input {...register('discountValue')} inputMode="decimal" placeholder="0" />
                    </Field>
                    <Field label="Discount reason" required error={errors.discountReason?.message}>
                      <Input {...register('discountReason')} placeholder="e.g. festival offer" />
                    </Field>
                  </>
                ) : null}
              </>
            ) : null}

            <Field label="Internal notes">
              <Textarea {...register('internalNotes')} rows={2} placeholder="Visible to staff only" />
            </Field>
          </CardContent>
        </Card>

        <Card className="sticky top-16">
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <ShoppingBag className="size-4" /> Totals
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 text-sm">
            <TotalRow label={`Subtotal (${lines.length} line${lines.length === 1 ? '' : 's'})`} value={subtotal} />
            {discountAmount > 0 ? <TotalRow label="Discount" value={-discountAmount} tone="warning" /> : null}
            <TotalRow label="Delivery" value={Number(deliveryCharge || 0)} />
            <div className="my-2 border-t" />
            <div className="flex items-center justify-between">
              <span className="font-semibold">Grand total</span>
              <span className="text-lg font-semibold tabular">{formatMoney(grandTotal)}</span>
            </div>

            {serverError ? (
              <Alert variant="destructive" className="mt-2">
                <span className="flex items-start gap-1.5">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" />
                  {serverError}
                </span>
              </Alert>
            ) : null}

            <div className="space-y-2 pt-2">
              <Button
                type="submit"
                className="w-full"
                loading={isSubmitting && submitIntent === 'pending'}
                disabled={lines.length === 0}
                onClick={() => setSubmitIntent('pending')}
              >
                <Check className="size-4" /> Create pending order
              </Button>
              <Button
                type="submit"
                variant="outline"
                className="w-full"
                loading={isSubmitting && submitIntent === 'confirm'}
                disabled={lines.length === 0}
                onClick={() => setSubmitIntent('confirm')}
              >
                Create & confirm now
              </Button>
              <Button
                type="submit"
                variant="ghost"
                className="w-full"
                loading={isSubmitting && submitIntent === 'draft'}
                disabled={lines.length === 0}
                onClick={() => setSubmitIntent('draft')}
              >
                Save as draft
              </Button>
              <p className="text-center text-2xs text-muted-foreground">
                New orders start Pending. Confirming reserves stock; shortages place the order On Hold.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </form>
  );
}

function Field({
  label,
  required,
  error,
  children,
  className,
}: {
  label: string;
  required?: boolean;
  error?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`space-y-1.5 ${className ?? ''}`}>
      <Label>
        {label}
        {required ? <span className="ml-0.5 text-destructive">*</span> : null}
      </Label>
      {children}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}

function TotalRow({ label, value, tone }: { label: string; value: number; tone?: 'warning' }) {
  return (
    <div className="flex items-center justify-between text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className={`tabular ${tone === 'warning' ? 'text-warning' : ''}`}>{formatMoney(value)}</span>
    </div>
  );
}
