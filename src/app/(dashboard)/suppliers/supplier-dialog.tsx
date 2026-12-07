'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Plus, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAction } from '@/lib/utilities/use-action';
import { saveSupplierAction } from '@/server/actions/purchasing-actions';

export interface SupplierFormValue {
  id: string;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  addressLine: string | null;
  city: string | null;
  paymentTermsDays: number;
  openingBalance: string;
  notes: string | null;
  isActive: boolean;
}

/**
 * Create/edit supplier dialog. `categories` is accepted so the component can be reused
 * from the purchase form, where a quick-add supplier is needed mid-flow.
 */
export function SupplierDialog({
  triggerLabel,
  supplier,
  categories: _categories,
  onCreated,
  variant = 'default',
}: {
  triggerLabel: string;
  supplier?: SupplierFormValue;
  categories?: unknown[];
  onCreated?: (supplier: { id: string; name: string; code: string }) => void;
  variant?: 'default' | 'outline' | 'ghost';
}) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    name: supplier?.name ?? '',
    contactPerson: supplier?.contactPerson ?? '',
    phone: supplier?.phone ?? '',
    email: supplier?.email ?? '',
    addressLine: supplier?.addressLine ?? '',
    city: supplier?.city ?? '',
    paymentTermsDays: String(supplier?.paymentTermsDays ?? 0),
    openingBalance: supplier?.openingBalance ?? '0',
    notes: supplier?.notes ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const { execute, busyKey } = useAction();

  const save = async () => {
    setError(null);
    if (form.name.trim().length < 2) {
      setError('Enter the supplier name.');
      return;
    }
    const result = await execute(
      () =>
        saveSupplierAction({
          id: supplier?.id,
          name: form.name,
          contactPerson: form.contactPerson || null,
          phone: form.phone || null,
          email: form.email || null,
          addressLine: form.addressLine || null,
          city: form.city || null,
          paymentTermsDays: form.paymentTermsDays,
          openingBalance: form.openingBalance || '0',
          notes: form.notes || null,
          isActive: supplier?.isActive ?? true,
        }),
      { key: 'supplier' },
    );
    if (result.ok) {
      onCreated?.({ id: result.data.supplierId, name: form.name, code: '' });
      setOpen(false);
    } else {
      setError(result.message);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size={supplier ? 'icon-sm' : 'sm'} variant={variant} aria-label={triggerLabel}>
          {supplier ? <Pencil className="size-3.5" /> : <Plus className="size-4" />}
          {supplier ? null : triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{supplier ? 'Edit supplier' : 'New supplier'}</DialogTitle>
          <DialogDescription>Supplier codes are generated automatically.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Name *</Label>
              <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Contact person</Label>
              <Input value={form.contactPerson} onChange={(event) => setForm({ ...form, contactPerson: event.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Phone</Label>
              <Input value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} inputMode="tel" />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Email</Label>
              <Input value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} type="email" />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Address</Label>
              <Input value={form.addressLine} onChange={(event) => setForm({ ...form, addressLine: event.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">City</Label>
              <Input value={form.city} onChange={(event) => setForm({ ...form, city: event.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Payment terms (days)</Label>
              <Input
                value={form.paymentTermsDays}
                onChange={(event) => setForm({ ...form, paymentTermsDays: event.target.value.replace(/\D/g, '') })}
                inputMode="numeric"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Opening balance owed</Label>
              <Input
                value={form.openingBalance}
                onChange={(event) => setForm({ ...form, openingBalance: event.target.value.replace(/[^\d.]/g, '') })}
                inputMode="decimal"
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Notes</Label>
              <Textarea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} rows={2} />
            </div>
          </div>
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={save} loading={busyKey === 'supplier'}>
            {supplier ? 'Save changes' : 'Create supplier'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
