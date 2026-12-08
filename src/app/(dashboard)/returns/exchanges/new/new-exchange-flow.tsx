'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Search, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/badge';
import { searchOrderForReturn } from '@/server/actions/return-actions';

interface OrderSummary { id: string; orderNumber: string; customerName: string; status: string; grandTotal: string }

export function NewExchangeFlow() {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<OrderSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const search = async () => {
    if (query.trim().length < 2) return;
    setLoading(true);
    const result = await searchOrderForReturn(query);
    setLoading(false);
    if (result.ok) setResults(result.data);
    else toast.error(result.message);
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Find the original delivered order</CardTitle>
        <CardDescription>An exchange is a normal order linked to its original sale. You will choose eligible original quantities and normal-priced replacement products next.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex gap-2">
          <Input value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void search(); } }} placeholder="Order number, customer name or phone" />
          <Button onClick={search} loading={loading}><Search className="size-4" /> Search</Button>
        </div>
        {results.length === 0 ? <p className="text-xs text-muted-foreground">Search for a Delivered or Partially Delivered order.</p> : (
          <div className="divide-y rounded-md border">
            {results.map((order) => (
              <div key={order.id} className="flex items-center justify-between gap-3 p-3">
                <div><p className="text-sm font-medium">{order.orderNumber} · {order.customerName}</p><StatusBadge status={order.status} /></div>
                <Button size="sm" variant="outline" onClick={() => router.push(`/orders/new?exchangeFrom=${order.id}`)}><Undo2 className="size-4" /> Select & exchange</Button>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
