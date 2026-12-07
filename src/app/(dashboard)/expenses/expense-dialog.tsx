'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { createExpenseAction } from '@/server/actions/purchasing-actions';

export function ExpenseDialog({
  categories,
  stores,
  canPickStore,
}: {
  categories: Array<{ id: string; name: string }>;
  stores: Array<{ id: string; name: string; code: string }>;
  canPickStore: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    categoryId: categories[0]?.id ?? '',
    storeId: '',
    amount: '',
    expenseDate: new Date().toISOString().slice(0, 10),
    paymentMethod: 'CASH' as 'CASH' | 'BKASH' | 'NAGAD' | 'BANK_TRANSFER',
    description: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setError(null);
    if (!form.amount || Number(form.amount) <= 0) return setError('Enter an amount greater than zero.');
    if (form.description.trim().length < 3) return setError('Describe the expense.');
    setSaving(true);
    const result = await createExpenseAction({
      categoryId: form.categoryId || null,
      storeId: form.storeId || null,
      amount: form.amount,
      expenseDate: form.expenseDate,
      paymentMethod: form.paymentMethod,
      description: form.description,
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Expense recorded.');
    setOpen(false);
    setForm({ ...form, amount: '', description: '' });
    // Refresh via full navigation keeps the aggregate cards accurate.
    window.location.reload();
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus className="size-4" /> Record expense
        </Button>
      </DialogTrigger>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Record an expense</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Amount *</Label>
              <Input
                value={form.amount}
                onChange={(event) => setForm({ ...form, amount: event.target.value.replace(/[^\d.]/g, '') })}
                inputMode="decimal"
                className="tabular"
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Date</Label>
              <Input
                type="date"
                value={form.expenseDate}
                onChange={(event) => setForm({ ...form, expenseDate: event.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Category</Label>
              <Select value={form.categoryId} onChange={(event) => setForm({ ...form, categoryId: event.target.value })}>
                <option value="">Uncategorised</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Paid from</Label>
              <Select
                value={form.paymentMethod}
                onChange={(event) => setForm({ ...form, paymentMethod: event.target.value as typeof form.paymentMethod })}
              >
                <option value="CASH">Cash</option>
                <option value="BKASH">bKash</option>
                <option value="NAGAD">Nagad</option>
                <option value="BANK_TRANSFER">Bank transfer</option>
              </Select>
            </div>
            {canPickStore ? (
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs">Store (leave blank for business-wide)</Label>
                <Select value={form.storeId} onChange={(event) => setForm({ ...form, storeId: event.target.value })}>
                  <option value="">Business-wide</option>
                  {stores.map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name} ({store.code})
                    </option>
                  ))}
                </Select>
              </div>
            ) : null}
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Description *</Label>
              <Textarea
                value={form.description}
                onChange={(event) => setForm({ ...form, description: event.target.value })}
                rows={2}
                placeholder="e.g. December shop rent"
              />
            </div>
          </div>
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving}>
            Record expense
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
