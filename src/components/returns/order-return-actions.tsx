'use client';

import { useState } from 'react';
import { Undo2, PackageCheck, Wallet } from 'lucide-react';
import { RefundDialog } from './refund-dialog';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/ui/badge';
import { ReturnQuantityDialog, type ReturnableLine } from './return-quantity-dialog';
import { ReturnReceiptDialog, type ReceivableReturnLine } from './return-receipt-dialog';

export interface OrderReturnRecordView {
  id: string;
  reference: string;
  status: string;
  reason: string;
  refundableAmount: string;
  receivedRefundableAmount: string;
  refundedAmount: string;
  hasReceivedItems: boolean;
  items: Array<{
    id: string;
    productName: string;
    sku: string;
    quantity: string;
    physicallyReceivedQuantity: string;
    outstandingQuantity: string;
  }>;
}

export function OrderReturnActions({
  orderId,
  orderStatus,
  lines,
  records,
  stores,
  defaultStoreId,
  canInitiate,
  canReceive,
  canRefund,
  canRefundException,
  paidTotal,
  orderRefundedTotal,
}: {
  orderId: string;
  orderStatus: string;
  lines: ReturnableLine[];
  records: OrderReturnRecordView[];
  stores: Array<{ id: string; name: string }>;
  defaultStoreId: string;
  canInitiate: boolean;
  canReceive: boolean;
  canRefund: boolean;
  canRefundException: boolean;
  paidTotal: number;
  orderRefundedTotal: number;
}) {
  const [returnOpen, setReturnOpen] = useState(false);
  const [receiptReturnId, setReceiptReturnId] = useState<string | null>(null);
  const [refundReturnId, setRefundReturnId] = useState<string | null>(null);
  const refundRecord = records.find((record) => record.id === refundReturnId);
  const refundRemaining = refundRecord
    ? Math.min(Math.max(0, Number(refundRecord.receivedRefundableAmount) - Number(refundRecord.refundedAmount)), Math.max(0, paidTotal - orderRefundedTotal))
    : 0;
  const activeRecord = records.find((record) => record.id === receiptReturnId);
  const eligibleOrder = orderStatus === 'DELIVERED' || orderStatus === 'PARTIALLY_DELIVERED';

  const receiptLines: ReceivableReturnLine[] = activeRecord?.items.map((item) => ({
    returnItemId: item.id,
    productName: item.productName,
    sku: item.sku,
    requestedQuantity: item.quantity,
    receivedQuantity: item.physicallyReceivedQuantity,
    outstandingQuantity: item.outstandingQuantity,
  })) ?? [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Returns</h3>
          <p className="text-xs text-muted-foreground">Managed on the original order. Return Processing does not add stock.</p>
        </div>
        {canInitiate && eligibleOrder && lines.length > 0 ? (
          <Button size="sm" variant="outline" onClick={() => setReturnOpen(true)}>
            <Undo2 className="size-4" /> Process Return
          </Button>
        ) : null}
      </div>
      {!eligibleOrder ? (
        <p className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">Returns are available only after the order is Delivered or Partially Delivered.</p>
      ) : lines.length === 0 ? (
        <p className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">No delivered quantities are currently eligible.</p>
      ) : null}

      {records.length === 0 ? (
        <p className="text-xs text-muted-foreground">No returns recorded for this order.</p>
      ) : (
        <div className="space-y-2">
          {records.map((record) => {
            const outstanding = record.items.reduce((total, item) => total + Number(item.outstandingQuantity), 0);
            return (
              <div key={record.id} className="rounded-md border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium">{record.reference}</p>
                    <p className="text-xs text-muted-foreground">{record.reason}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={record.status} />
                    {canReceive && outstanding > 0 && !['CANCELLED', 'REJECTED', 'COMPLETED'].includes(record.status) ? (
                      <Button size="sm" variant="outline" onClick={() => setReceiptReturnId(record.id)}>
                        <PackageCheck className="size-3.5" /> Receive Returned Item
                      </Button>
                    ) : null}
                    {canRefund && record.hasReceivedItems && !['CANCELLED', 'REJECTED'].includes(record.status) && Math.min(Number(record.receivedRefundableAmount) - Number(record.refundedAmount), paidTotal - orderRefundedTotal) > 0.004 ? (
                      <Button size="sm" variant="ghost" onClick={() => setRefundReturnId(record.id)}>
                        <Wallet className="size-3.5" /> Refund
                      </Button>
                    ) : null}
                  </div>
                </div>
                <div className="mt-2 space-y-1">
                  {record.items.map((item) => (
                    <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-2xs text-muted-foreground">
                      <span>{item.productName} · {item.sku}</span>
                      <span className="tabular">requested {item.quantity} · received {item.physicallyReceivedQuantity} · remaining {item.outstandingQuantity}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ReturnQuantityDialog open={returnOpen} onOpenChange={setReturnOpen} orderId={orderId} lines={lines} />
      <ReturnReceiptDialog
        open={!!activeRecord}
        onOpenChange={(open) => { if (!open) setReceiptReturnId(null); }}
        returnId={activeRecord?.id ?? ''}
        reference={activeRecord?.reference ?? ''}
        lines={receiptLines}
        stores={stores}
        defaultStoreId={defaultStoreId}
      />
      <RefundDialog
        open={!!refundRecord}
        onOpenChange={(open) => { if (!open) setRefundReturnId(null); }}
        orderId={orderId}
        returnId={refundRecord?.id}
        remaining={refundRemaining.toFixed(2)}
        canException={canRefundException}
      />
    </div>
  );
}
