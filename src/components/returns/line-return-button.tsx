'use client';

import { useState } from 'react';
import { Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ReturnQuantityDialog, type ReturnableLine } from './return-quantity-dialog';

export function LineReturnButton({ orderId, line }: { orderId: string; line: ReturnableLine }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <Undo2 className="size-3.5" /> Return
      </Button>
      <ReturnQuantityDialog open={open} onOpenChange={setOpen} orderId={orderId} lines={[line]} initialLineId={line.orderItemId} />
    </>
  );
}
