'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Download, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { syncCourierPaymentsAction, fetchCourierPaymentAction } from '@/server/actions/courier-actions';

export function SettlementToolbar({
  configured,
  canSync,
  canReconcile: _canReconcile,
}: {
  configured: boolean;
  canSync: boolean;
  canReconcile: boolean;
}) {
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [open, setOpen] = useState(false);
  const [paymentId, setPaymentId] = useState('');
  const [error, setError] = useState<string | null>(null);

  const sync = async () => {
    setSyncing(true);
    const result = await syncCourierPaymentsAction();
    setSyncing(false);
    if (!result.ok) return toast.error(result.message);
    toast.success(result.message ?? 'Synced.');
    router.refresh();
  };

  const pull = async () => {
    setError(null);
    if (paymentId.trim().length < 2) return setError('Enter the provider payment id.');
    setPulling(true);
    const result = await fetchCourierPaymentAction(paymentId);
    setPulling(false);
    if (!result.ok) return setError(result.message);
    toast.success(result.message ?? 'Imported.');
    setOpen(false);
    setPaymentId('');
    router.refresh();
  };

  return (
    <div className="flex items-center gap-2">
      {canSync ? (
        <>
          <Button variant="outline" size="sm" onClick={() => setOpen(true)} disabled={!configured}>
            <Download className="size-4" /> Pull payment
          </Button>
          <Button variant="outline" size="sm" onClick={sync} loading={syncing} disabled={!configured}>
            <RefreshCw className="size-4" /> Sync
          </Button>
        </>
      ) : null}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Pull a courier payment</DialogTitle>
            <DialogDescription>Enter the provider payment id from the courier statement.</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-1.5">
            <Label className="text-xs">Provider payment id</Label>
            <Input value={paymentId} onChange={(event) => setPaymentId(event.target.value)} placeholder="e.g. 100234" autoFocus />
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={pull} loading={pulling}>
              Import
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
