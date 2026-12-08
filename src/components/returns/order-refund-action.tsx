'use client';

import { useState } from 'react';
import { Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatMoney } from '@/lib/formatting/money';
import { RefundDialog } from '@/components/returns/refund-dialog';

export function OrderRefundAction({
  orderId,
  remaining,
  canException,
}: {
  orderId: string;
  remaining: string;
  canException: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Wallet className="size-4" /> Record refund
      </Button>
      <RefundDialog
        open={open}
        onOpenChange={setOpen}
        orderId={orderId}
        remaining={remaining}
        canException={canException}
        title="Refund this order"
        description={`Remaining order-level refund amount: ${formatMoney(remaining)}. A direct refund is recorded on this order.`}
      />
    </>
  );
}
