'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Link2, Loader2, Search, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { formatMoney } from '@/lib/formatting/money';
import {
  matchPaymentLineAction,
  reconcileCourierPaymentAction,
  findOrdersForMatching,
} from '@/server/actions/courier-actions';

interface Line {
  id: string;
  trackingCode: string | null;
  invoice: string | null;
  collectedAmount: string;
  codCharge: string;
  deliveryCharge: string;
  otherDeduction: string;
  netAmount: string;
  matchedOrderId: string | null;
  matchedOrderNumber: string | null;
  matchStatus: string;
}

interface OrderOption {
  id: string;
  orderNumber: string;
  customerName: string;
  grandTotal: string;
  trackingCode: string | null;
  paymentStatus: string;
}

export function SettlementActions({
  courierPaymentId,
  status,
  unmatched,
  canReconcile,
  lines,
}: {
  courierPaymentId: string;
  status: string;
  unmatched: number;
  canReconcile: boolean;
  lines: Line[];
}) {
  const router = useRouter();
  const [reconciling, setReconciling] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [matchLine, setMatchLine] = useState<Line | null>(null);

  const reconcile = async () => {
    setReconciling(true);
    const result = await reconcileCourierPaymentAction(courierPaymentId);
    setReconciling(false);
    setConfirmOpen(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Reconciled.');
    router.refresh();
  };

  const openLines = lines.filter((line) => !line.matchedOrderId);

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canReconcile && status !== 'RECONCILED' && unmatched > 0 ? (
        <Button size="sm" variant="outline" onClick={() => setMatchLine(openLines[0] ?? null)}>
          <Link2 className="size-4" /> Match lines
        </Button>
      ) : null}
      {canReconcile && status !== 'RECONCILED' ? (
        <Button size="sm" onClick={() => setConfirmOpen(true)} disabled={unmatched > 0}>
          <ShieldCheck className="size-4" /> Reconcile
        </Button>
      ) : null}

      {openLines.length > 1 ? (
        <Button variant="ghost" size="sm" onClick={() => setMatchLine(openLines[0])} className="text-2xs">
          next unmatched
        </Button>
      ) : null}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Post this settlement?"
        description="Every matched order will be marked COD settled, the cash receipt and journal entries will be created, and this settlement becomes immutable. This cannot be undone from the UI."
        confirmLabel={reconciling ? 'Posting…' : 'Reconcile settlement'}
        onConfirm={reconcile}
      />

      <MatchDialog
        line={matchLine}
        onClose={() => setMatchLine(null)}
        onMatched={() => {
          setMatchLine(null);
          router.refresh();
        }}
      />
    </div>
  );
}

function MatchDialog({ line, onClose, onMatched }: { line: Line | null; onClose: () => void; onMatched: () => void }) {
  const [term, setTerm] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<OrderOption[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const search = async () => {
    setSearching(true);
    const result = await findOrdersForMatching(term);
    setSearching(false);
    if (!result.ok) return setError(result.message);
    setResults(result.data);
  };

  const match = async (orderId: string) => {
    setError(null);
    setSaving(orderId);
    const result = await matchPaymentLineAction({ courierPaymentOrderId: line!.id, orderId, note: note || null });
    setSaving(null);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(result.message ?? 'Matched.');
    setTerm('');
    setResults([]);
    setNote('');
    onMatched();
  };

  return (
    <Dialog open={!!line} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Match a provider line to an order</DialogTitle>
          <DialogDescription>
            {line?.trackingCode ? `Tracking ${line.trackingCode} · ` : ''}
            collected {line ? formatMoney(line.collectedAmount) : ''} · net {line ? formatMoney(line.netAmount) : ''}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <Alert variant="info">
            Only match when the tracking code or invoice confirms it. A wrong match posts COD to the wrong customer.
          </Alert>
          <div className="flex gap-2">
            <div className="relative flex-1">
              {searching ? (
                <Loader2 className="absolute left-2.5 top-2.5 size-4 animate-spin text-muted-foreground" />
              ) : (
                <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              )}
              <Input
                value={term}
                onChange={(event) => setTerm(event.target.value)}
                onKeyDown={(event) => event.key === 'Enter' && search()}
                placeholder="Order number, tracking code or phone"
                className="pl-8"
                autoFocus
              />
            </div>
            <Button variant="outline" onClick={search} loading={searching}>
              Search
            </Button>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Match note (kept in the audit log)</Label>
            <Input value={note} onChange={(event) => setNote(event.target.value)} placeholder="How was this confirmed?" className="h-8 text-xs" />
          </div>

          {results.length > 0 ? (
            <div className="max-h-56 divide-y overflow-auto rounded-md border">
              {results.map((order) => (
                <div key={order.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{order.orderNumber}</p>
                    <p className="text-2xs text-muted-foreground">
                      {order.customerName} · {order.paymentStatus.replaceAll('_', ' ').toLowerCase()}
                      {order.trackingCode ? ` · ${order.trackingCode}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs tabular">{formatMoney(order.grandTotal)}</span>
                    <Button size="sm" onClick={() => match(order.id)} loading={saving === order.id}>
                      Match
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
