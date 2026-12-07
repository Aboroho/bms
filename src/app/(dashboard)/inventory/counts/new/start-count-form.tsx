'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ClipboardList } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/alert';
import { startStockCountAction } from '@/server/actions/count-actions';

export function StartCountForm({
  stores,
  categories,
  defaultStoreId,
}: {
  stores: Array<{ id: string; name: string; code: string }>;
  categories: Array<{ id: string; name: string }>;
  defaultStoreId: string;
}) {
  const router = useRouter();
  const [storeId, setStoreId] = useState(defaultStoreId);
  const [categoryId, setCategoryId] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const start = async () => {
    setError(null);
    if (!storeId) return setError('Choose a store.');
    setStarting(true);
    const result = await startStockCountAction({ storeId, categoryId: categoryId || null, notes: notes || null });
    setStarting(false);
    if (!result.ok) {
      setError(result.message);
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Count started.');
    router.push(`/inventory/counts/${result.data.countId}`);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>What are you counting?</CardTitle>
          <CardDescription>Count the whole store, or one category at a time.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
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
              <Label className="text-xs">Category (optional)</Label>
              <Select value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
                <option value="">All categories</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Notes</Label>
              <Textarea
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                rows={2}
                placeholder="e.g. Month-end count, two staff, started 9am"
              />
            </div>
          </div>
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>How it works</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-xs text-muted-foreground">
          <p>1. Book quantities are snapshotted for every variant with stock at the store.</p>
          <p>2. You enter what you physically counted — the variance updates live.</p>
          <p>3. Posting raises a single adjustment and posts it to the ledger; shrinkage hits the loss account.</p>
          <Alert variant="info" className="mt-2">
            <span className="text-xs">The count is a draft until you post it, so it can be corrected or abandoned.</span>
          </Alert>
          <Button className="mt-1 w-full" onClick={start} loading={starting}>
            <ClipboardList className="size-4" /> Start count
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
