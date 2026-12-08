'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { payRefundAction } from '@/server/actions/return-actions';
import { formatMoney } from '@/lib/formatting/money';

export function PayRefundButton({ refundId, amount }: { refundId: string; amount: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function pay() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await payRefundAction(refundId);
        if (!result.ok) {
          setError(result.message);
          toast.error(result.message);
          return;
        }
        toast.success(result.message ?? 'Refund marked paid.');
        router.refresh();
      } catch {
        setError('Could not reach the server. Please retry.');
        toast.error('Could not reach the server. Please retry.');
      }
    });
  }

  return (
    <div className="mt-1 space-y-1">
      <Button size="sm" variant="outline" onClick={pay} loading={pending}>
        <Wallet className="size-3.5" /> Mark paid {formatMoney(amount)}
      </Button>
      {error ? <p className="text-2xs text-destructive">{error}</p> : null}
    </div>
  );
}
