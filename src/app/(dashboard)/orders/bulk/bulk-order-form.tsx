'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Copy, Plus, Send, Trash2 } from 'lucide-react';
import { CustomerPicker, type SelectedCustomer } from '@/components/forms/customer-picker';
import { ProductPicker, type PickerLine } from '@/components/forms/product-picker';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { createOrderAction } from '@/server/actions/order-actions';

interface Store { id: string; name: string; code: string }
interface Channel { id: string; name: string }
interface Draft {
  key: string;
  idempotencyKey: string;
  storeId: string;
  channelId: string;
  customer: SelectedCustomer | null;
  name: string;
  phone: string;
  address: string;
  district: string;
  internalNote: string;
  courierNote: string;
  deliveryCharge: string;
  items: PickerLine[];
  error: string | null;
}

function newDraft(storeId: string): Draft {
  return { key: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), storeId, channelId: '', customer: null, name: '', phone: '', address: '', district: '', internalNote: '', courierNote: '', deliveryCharge: '0', items: [], error: null };
}

export function BulkOrderForm({ stores, channels, defaultStoreId, canOverridePrice }: { stores: Store[]; channels: Channel[]; defaultStoreId: string; canOverridePrice: boolean }) {
  const router = useRouter();
  const [drafts, setDrafts] = useState<Draft[]>([newDraft(defaultStoreId)]);
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<string[]>([]);

  const update = (key: string, patch: Partial<Draft>) => setDrafts((previous) => previous.map((draft) => draft.key === key ? { ...draft, ...patch } : draft));
  const add = (source?: Draft) => {
    if (drafts.length >= 25) return toast.error('Bulk entry is limited to 25 orders per batch.');
    const draft = source ? { ...source, key: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), items: source.items.map((item) => ({ ...item })), error: null } : newDraft(defaultStoreId);
    setDrafts((previous) => [...previous, draft]);
  };

  const totalUnits = useMemo(() => drafts.reduce((sum, draft) => sum + draft.items.reduce((lineSum, item) => lineSum + Number(item.quantity || 0), 0), 0), [drafts]);

  const submit = async () => {
    setSummary([]);
    const validated = drafts.map((draft) => {
      let error: string | null = null;
      if (draft.name.trim().length < 2) error = 'Customer name is required.';
      else if (draft.phone.trim().length < 6) error = 'Enter a valid customer phone.';
      else if (!draft.items.length) error = 'Add at least one product.';
      return { ...draft, error };
    });
    setDrafts(validated);
    const valid = validated.filter((draft) => !draft.error);
    if (!valid.length) return toast.error('Fix the errors in at least one row before submitting.');

    setBusy(true);
    type CreateResult = Awaited<ReturnType<typeof createOrderAction>>;
    const results: Array<{ draft: Draft; result: CreateResult }> = new Array(valid.length);
    let cursor = 0;
    const worker = async () => {
      while (cursor < valid.length) {
        const index = cursor++;
        const draft = valid[index];
        try {
          const result = await createOrderAction({
            storeId: draft.storeId,
            idempotencyKey: draft.idempotencyKey,
            orderType: 'ONLINE',
            salesChannelId: draft.channelId || null,
            customerId: draft.customer?.id ?? null,
            customerName: draft.name,
            customerPhone: draft.phone,
            shippingAddress: draft.address || null,
            shippingDistrict: draft.district || null,
            internalNotes: draft.internalNote || null,
            customerNotes: draft.courierNote || null,
            items: draft.items.map((item) => ({ variantId: item.variantId, quantity: item.quantity, manualUnitPrice: item.manualUnitPrice || null })),
            deliveryCharge: draft.deliveryCharge || '0',
            confirmImmediately: false,
          });
          results[index] = { draft, result };
        } catch {
          results[index] = {
            draft,
            result: { ok: false, message: 'No response was received. This row is safe to retry unchanged; its submission key prevents duplicate orders.' },
          };
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, valid.length) }, () => worker()));
    setBusy(false);

    const successful = new Set<string>();
    const messages = results.map(({ draft, result }) => {
      if (result.ok) {
        successful.add(draft.key);
        return `${result.data.orderNumber}: pending order created`;
      }
      const message = result.message || 'Could not create this order.';
      update(draft.key, { error: message });
      return `${draft.name || draft.phone}: ${message}`;
    });
    setDrafts((previous) => previous.filter((draft) => !successful.has(draft.key)));
    setSummary(messages);
    if (successful.size) {
      toast.success(`${successful.size} pending order(s) created. Failed rows remain available to edit.`);
      router.refresh();
    }
    if (successful.size === results.length) router.push('/orders');
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div><CardTitle>Order rows</CardTitle><CardDescription>{drafts.length} draft row(s) · {totalUnits} unit(s) across selected products</CardDescription></div>
          <Button size="sm" variant="outline" onClick={() => add()} disabled={drafts.length >= 25}><Plus className="size-4" /> Add row</Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {drafts.map((draft, index) => (
            <section key={draft.key} className="rounded-lg border bg-card p-3 sm:p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2"><span className="grid size-6 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{index + 1}</span><h3 className="text-sm font-semibold">Order draft</h3></div>
                <div className="flex gap-1">
                  <Button size="icon-sm" variant="ghost" aria-label="Duplicate order row" onClick={() => add(draft)}><Copy className="size-3.5" /></Button>
                  {drafts.length > 1 ? <Button size="icon-sm" variant="ghost" aria-label="Remove order row" onClick={() => setDrafts((previous) => previous.filter((item) => item.key !== draft.key))}><Trash2 className="size-3.5 text-destructive" /></Button> : null}
                </div>
              </div>

              <div className="grid gap-3 lg:grid-cols-4">
                <Field label="Store"><Select value={draft.storeId} onChange={(event) => update(draft.key, { storeId: event.target.value, items: [] })}>{stores.map((store) => <option key={store.id} value={store.id}>{store.name} ({store.code})</option>)}</Select></Field>
                <Field label="Sales channel"><Select value={draft.channelId} onChange={(event) => update(draft.key, { channelId: event.target.value })}><option value="">Not specified</option>{channels.map((channel) => <option key={channel.id} value={channel.id}>{channel.name}</option>)}</Select></Field>
                <Field label="Customer name *"><Input value={draft.name} onChange={(event) => update(draft.key, { name: event.target.value, customer: null })} placeholder="Full name" /></Field>
                <Field label="Phone *"><Input value={draft.phone} onChange={(event) => update(draft.key, { phone: event.target.value, customer: null })} placeholder="01XXXXXXXXX" inputMode="tel" /></Field>
                <div className="lg:col-span-4"><CustomerPicker value={draft.customer} onChange={(customer) => update(draft.key, { customer, name: customer?.name ?? draft.name, phone: customer?.phone ?? draft.phone, address: customer?.addressLine ?? draft.address, district: customer?.district ?? draft.district })} canCreate /></div>
                <Field label="Delivery address" className="lg:col-span-2"><Textarea value={draft.address} onChange={(event) => update(draft.key, { address: event.target.value })} rows={2} placeholder="House, road, landmark" /></Field>
                <Field label="District"><Input value={draft.district} onChange={(event) => update(draft.key, { district: event.target.value })} placeholder="District" /></Field>
                <Field label="Delivery charge"><Input value={draft.deliveryCharge} onChange={(event) => update(draft.key, { deliveryCharge: event.target.value.replace(/[^\d.]/g, '') })} inputMode="decimal" /></Field>
                <Field label="Internal note"><Input value={draft.internalNote} onChange={(event) => update(draft.key, { internalNote: event.target.value })} placeholder="Staff only" /></Field>
                <Field label="Courier note"><Input value={draft.courierNote} onChange={(event) => update(draft.key, { courierNote: event.target.value })} placeholder="For courier" /></Field>
              </div>

              <div className="mt-4 space-y-1.5">
                <Label className="text-xs">Products and variants *</Label>
                <ProductPicker storeId={draft.storeId} value={draft.items} onChange={(items) => update(draft.key, { items })} canOverridePrice={canOverridePrice} error={draft.error && !draft.items.length ? draft.error : undefined} />
              </div>
              {draft.error ? <p role="alert" className="mt-3 text-xs text-destructive">{draft.error}</p> : null}
            </section>
          ))}
        </CardContent>
      </Card>

      {summary.length ? <Alert variant="info" title="Batch results">{summary.map((line) => <p key={line}>{line}</p>)}</Alert> : null}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 p-3">
        <p className="max-w-xl text-xs text-muted-foreground">Each row creates an independent pending order. A failed row remains on the screen; successful rows are removed. Order stock reservation and confirmation remain separate actions.</p>
        <Button onClick={submit} loading={busy} disabled={!drafts.length}><Send className="size-4" /> Create valid orders</Button>
      </div>
    </div>
  );
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return <div className={`space-y-1.5 ${className ?? ''}`}><Label className="text-xs">{label}</Label>{children}</div>;
}
