'use client';

import { useState } from 'react';
import { Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatMoney } from '@/lib/formatting/money';
import { RefundDialog } from '@/components/returns/refund-dialog';

export function ReturnActions({
  orderId,
  returnId,
  remaining,
  canRefund,
  canException,
}: {
  orderId: string;
  returnId: string;
  remaining: number;
  canRefund: boolean;
  canException: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!canRefund || remaining <= 0.004) return null;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Wallet className="size-4" /> Refund {formatMoney(remaining)}
      </Button>
      <RefundDialog
        open={open}
        onOpenChange={setOpen}
        orderId={orderId}
        returnId={returnId}
        remaining={remaining.toFixed(2)}
        canException={canException}
      />
    </>
  );
}
