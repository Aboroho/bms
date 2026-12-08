'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  CheckCircle2,
  MoreHorizontal,
  PackageCheck,
  Send,
  Truck,
  XCircle,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import {
  confirmOrderAction,
  cancelOrderAction,
  markDeliveredAction,
  submitToCourierAction,
  cancelConsignmentAction,
  dispatchInHouseAction,
  updateOrderStatusAction,
  markPartiallyDeliveredAction,
} from '@/server/actions/order-actions';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

export interface OrderActionState {
  orderId: string;
  status: string;
  inventoryStatus: string;
  paymentStatus: string;
  courierStatus: string;
  hasConsignment: boolean;
  consignmentState: string | null;
  trackingCode: string | null;
  canConfirm: boolean;
  canCancel: boolean;
  canDeliver: boolean;
  canPartialDeliver: boolean;
  deliverableLines: Array<{ orderItemId: string; label: string; outstandingQuantity: string }>;
  canDispatch: boolean;
  canSubmitCourier: boolean;
  canOverride: boolean;
  nextStatuses: string[];
}

type DialogKind = 'cancel' | 'deliver' | 'partial-deliver' | 'courier-cancel' | 'override' | 'dispatch' | null;

export function OrderActions({ state }: { state: OrderActionState }) {
  const router = useRouter();
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [overrideStatus, setOverrideStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const run = async (label: string, fn: () => Promise<{ ok: boolean; message?: string }>) => {
    setBusy(label);
    try {
      const result = await fn();
      if (result.ok) {
        toast.success(result.message ?? 'Done.');
        startTransition(() => router.refresh());
      } else {
        toast.error(result.message ?? 'The action could not be completed.');
      }
      return result.ok;
    } catch {
      toast.error('Could not reach the server. Please retry.');
      return false;
    } finally {
      setBusy(null);
    }
  };

  const labelOf = (value: string) => value.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {state.canConfirm ? (
          <Button
            size="sm"
            loading={busy === 'confirm'}
            onClick={() => run('confirm', () => confirmOrderAction(state.orderId))}
          >
            <CheckCircle2 className="size-4" /> Confirm order
          </Button>
        ) : null}

        {state.canSubmitCourier ? (
          <Button
            size="sm"
            variant="outline"
            loading={busy === 'submit'}
            onClick={() => run('submit', () => submitToCourierAction(state.orderId))}
          >
            <Send className="size-4" />
            {state.consignmentState === 'NEEDS_REVIEW' ? 'Submit to courier (review)' : 'Submit to Steadfast'}
          </Button>
        ) : null}

        {state.canDispatch && !state.canSubmitCourier ? (
          <Button size="sm" variant="outline" onClick={() => setDialog('dispatch')} loading={busy === 'dispatch'}>
            <Truck className="size-4" /> Dispatch
          </Button>
        ) : null}

        {state.canDeliver ? (
          <Button size="sm" variant="success" onClick={() => setDialog('deliver')}>
            <PackageCheck className="size-4" /> Mark delivered
          </Button>
        ) : null}
        {state.canPartialDeliver ? (
          <Button size="sm" variant="outline" onClick={() => setDialog('partial-deliver')}>
            <PackageCheck className="size-4" /> Record partial delivery
          </Button>
        ) : null}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline" aria-label="More order actions" disabled={isPending}>
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel>Status updates</DropdownMenuLabel>
            {state.nextStatuses
              .filter((status) => !['CONFIRMED', 'CANCELLED', 'DISPATCHED', 'DELIVERED'].includes(status))
              .slice(0, 4)
              .map((status) => (
                <DropdownMenuItem
                  key={status}
                  onSelect={() =>
                    run('status', () =>
                      updateOrderStatusAction({ orderId: state.orderId, dimension: 'order', toStatus: status }),
                    )
                  }
                >
                  <RefreshCw /> Mark {labelOf(status)}
                </DropdownMenuItem>
              ))}
            {state.canOverride ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>Administrator</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => setDialog('override')}>
                  <ShieldAlert /> Override status…
                </DropdownMenuItem>
              </>
            ) : null}
            {state.canCancel ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem destructive onSelect={() => setDialog('cancel')}>
                  <XCircle /> Cancel order
                </DropdownMenuItem>
              </>
            ) : null}
            {state.hasConsignment && state.consignmentState === 'SUBMITTED' ? (
              <DropdownMenuItem destructive onSelect={() => setDialog('courier-cancel')}>
                <XCircle /> Cancel consignment
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <PartialDeliveryDialog
        open={dialog === 'partial-deliver'}
        onOpenChange={(open) => !open && setDialog(null)}
        orderId={state.orderId}
        lines={state.deliverableLines}
        onSaved={() => startTransition(() => router.refresh())}
      />

      <ConfirmDialog
        open={dialog === 'cancel'}
        onOpenChange={(open) => !open && setDialog(null)}
        title="Cancel this order?"
        description="Reserved stock will be released and the order marked cancelled. This cannot be undone."
        confirmLabel="Cancel order"
        variant="destructive"
        requireReason
        reasonLabel="Cancellation reason"
        minReasonLength={5}
        warning="If a consignment was already submitted, cancel it with the courier separately."
        onConfirm={async (reason) => {
          await run('cancel', () => cancelOrderAction(state.orderId, reason));
        }}
      />

      <ConfirmDialog
        open={dialog === 'deliver'}
        onOpenChange={(open) => !open && setDialog(null)}
        title="Record delivery"
        description="This recognises the sale, posts COGS and, for COD orders, records the amount as receivable from the courier."
        confirmLabel="Confirm delivery"
        variant="success"
        onConfirm={async () => {
          await run('deliver', () => markDeliveredAction(state.orderId));
        }}
      />

      <ConfirmDialog
        open={dialog === 'dispatch'}
        onOpenChange={(open) => !open && setDialog(null)}
        title="Dispatch without a courier?"
        description="Use this for store pickup or your own delivery rider. Stock moves out of on-hand into courier custody."
        confirmLabel="Dispatch"
        onConfirm={async () => {
          await run('dispatch', () => dispatchInHouseAction(state.orderId));
        }}
      />

      <ConfirmDialog
        open={dialog === 'courier-cancel'}
        onOpenChange={(open) => !open && setDialog(null)}
        title="Cancel the consignment?"
        description="The courier will be asked to cancel. Stock stays in courier custody until the cancellation is confirmed."
        confirmLabel="Cancel consignment"
        variant="destructive"
        requireReason
        minReasonLength={5}
        onConfirm={async (reason) => {
          await run('courier-cancel', () => cancelConsignmentAction(state.orderId, reason));
        }}
      />

      <OverrideDialog
        open={dialog === 'override'}
        onOpenChange={(open) => !open && setDialog(null)}
        currentStatus={state.status}
        options={['DRAFT', 'PENDING', 'ON_HOLD', 'CONFIRMED', 'PENDING_DISPATCH', 'DISPATCHED', 'PARTIALLY_DELIVERED', 'DELIVERED', 'RETURNED', 'CANCELLED']}
        onSubmit={async (toStatus, reason) => {
          await run('override', () =>
            updateOrderStatusAction({ orderId: state.orderId, dimension: 'order', toStatus, reason, override: true }),
          );
        }}
        onChangeStatus={setOverrideStatus}
        selected={overrideStatus}
      />
    </>
  );
}


function PartialDeliveryDialog({ open, onOpenChange, orderId, lines, onSaved }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderId: string;
  lines: Array<{ orderItemId: string; label: string; outstandingQuantity: string }>;
  onSaved: () => void;
}) {
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setError(null);
    const items = Object.entries(quantities).filter(([, quantity]) => Number(quantity) > 0).map(([orderItemId, quantity]) => ({ orderItemId, quantity }));
    if (!items.length) return setError('Enter the quantity physically handed over for at least one line.');
    setSaving(true);
    const result = await markPartiallyDeliveredAction({ orderId, items, reason: reason || undefined });
    setSaving(false);
    if (!result.ok) return setError(result.message);
    toast.success(result.message ?? 'Partial delivery recorded.');
    setQuantities({});
    setReason('');
    onOpenChange(false);
    onSaved();
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader><DialogTitle>Record partial delivery</DialogTitle><DialogDescription>Only quantities entered here are recognised as delivered. The remainder stays in courier custody.</DialogDescription></DialogHeader>
        <DialogBody className="space-y-3">
          {lines.map((line) => (
            <div key={line.orderItemId} className="flex items-center gap-3 rounded-md border p-2.5">
              <div className="min-w-0 flex-1"><p className="text-sm font-medium">{line.label}</p><p className="text-2xs text-muted-foreground">{line.outstandingQuantity} outstanding</p></div>
              <Input value={quantities[line.orderItemId] ?? ''} onChange={(event) => setQuantities({ ...quantities, [line.orderItemId]: event.target.value.replace(/[^\d.]/g, '') })} placeholder="0" inputMode="decimal" className="h-8 w-24 text-right tabular" aria-label={`Delivered quantity for ${line.label}`} />
            </div>
          ))}
          <Input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Delivery note (optional)" />
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button onClick={submit} loading={saving}>Record partial delivery</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OverrideDialog({
  open,
  onOpenChange,
  currentStatus,
  options,
  onSubmit,
  onChangeStatus,
  selected,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentStatus: string;
  options: string[];
  onSubmit: (toStatus: string, reason: string) => Promise<void>;
  onChangeStatus: (status: string) => void;
  selected: string | null;
}) {
  const [reason, _setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Override order status"
      description={
        <span>
          Current status is <strong>{currentStatus.replaceAll('_', ' ').toLowerCase()}</strong>. Overrides bypass the normal
          transition rules and are recorded in the audit trail with your name.
        </span>
      }
      confirmLabel="Apply override"
      variant="warning"
      requireReason
      minReasonLength={10}
      warning="Overriding the order status does not post accounting entries or move stock. Use the normal workflow actions for that."
      onConfirm={async (value) => {
        setError(null);
        if (!selected) {
          setError('Choose the status to set.');
          return;
        }
        try {
          await onSubmit(selected, value || reason);
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : 'Override failed.');
        }
      }}
    >
      <div className="space-y-2">
        <label htmlFor="override-status" className="field-label">
          New status
        </label>
        <select
          id="override-status"
          value={selected ?? ''}
          onChange={(event) => onChangeStatus(event.target.value)}
          className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
        >
          <option value="">Select status…</option>
          {options
            .filter((option) => option !== currentStatus)
            .map((option) => (
              <option key={option} value={option}>
                {option.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())}
              </option>
            ))}
        </select>
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </ConfirmDialog>
  );
}
