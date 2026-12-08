'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Banknote, Search } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { fetchCourierPaymentAction } from '@/server/actions/courier-actions';

export function PaymentLookup() {
  const router = useRouter();
  const [paymentId, setPaymentId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fetchPayment = async () => {
    setError(null);
    if (!paymentId.trim()) return setError('Enter the payment ID from Steadfast.');
    setBusy(true);
    const result = await fetchCourierPaymentAction(paymentId.trim());
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Payment fetched.');
    router.push('/settlements');
    router.refresh();
  };

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Banknote className="size-5 text-primary" /> Fetch by provider ID</CardTitle>
        <CardDescription>Repeated requests are safe; an already imported payment will not create a duplicate.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="provider-payment-id">Steadfast payment ID</Label>
          <Input id="provider-payment-id" value={paymentId} onChange={(event) => setPaymentId(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && fetchPayment()} placeholder="e.g. SFC-88213" autoComplete="off" />
        </div>
        <Alert variant="info">No amount, charge or settlement status is entered manually on this screen. If the provider has not returned the record, the app will leave the payment unchanged and show the error.</Alert>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <Button onClick={fetchPayment} loading={busy} disabled={!paymentId.trim()}>
          <Search className="size-4" /> Fetch payment details
        </Button>
      </CardContent>
    </Card>
  );
}
