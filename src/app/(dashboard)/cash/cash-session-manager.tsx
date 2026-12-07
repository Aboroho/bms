'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ArrowDownCircle, ArrowUpCircle, DoorOpen, Lock, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Money } from '@/components/shared/money';
import {
  closeCashSessionAction,
  openCashSessionAction,
  recordCashMovementAction,
} from '@/server/actions/cash-actions';

interface MovementRow {
  id: string;
  direction: string;
  amount: string;
  notes: string | null;
  at: string;
}

interface OpenSession {
  id: string;
  storeId: string;
  store: string;
  openedAt: string;
  openedBy: string | null;
  openingFloat: string;
  cashIn: string;
  cashOut: string;
  expected: string;
  movements: MovementRow[];
}

interface ClosedSession {
  id: string;
  store: string;
  closedAt: string;
  closedBy: string | null;
  expected: string | null;
  counted: string | null;
  variance: string | null;
  material: boolean;
}

interface StoreRef {
  id: string;
  code: string;
  name: string;
}

export function CashSessionManager({
  canManage,
  stores,
  openSessions,
  closedSessions,
}: {
  canManage: boolean;
  stores: StoreRef[];
  openSessions: OpenSession[];
  closedSessions: ClosedSession[];
}) {
  const router = useRouter();
  const openStoreIds = new Set(openSessions.map((session) => session.storeId));
  const availableToOpen = stores.filter((store) => !openStoreIds.has(store.id));

  const [opening, setOpening] = useState(false);
  const [float, setFloat] = useState('');
  const [storeId, setStoreId] = useState(availableToOpen[0]?.id ?? '');
  const [openError, setOpenError] = useState<string | null>(null);

  const [movementFor, setMovementFor] = useState<{ session: OpenSession; direction: 'IN' | 'OUT' } | null>(null);
  const [movementAmount, setMovementAmount] = useState('');
  const [movementNotes, setMovementNotes] = useState('');
  const [movementError, setMovementError] = useState<string | null>(null);

  const [closing, setClosing] = useState<OpenSession | null>(null);
  const [counted, setCounted] = useState('');
  const [closeNotes, setCloseNotes] = useState('');
  const [closeError, setCloseError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const variance = closing ? Number(counted || 0) - Number(closing.expected) : 0;
  const material = Math.abs(variance) > 1;

  const submitOpen = async () => {
    setOpenError(null);
    setBusy(true);
    const result = await openCashSessionAction({ storeId, openingFloat: float || '0' });
    setBusy(false);
    if (!result.ok) {
      setOpenError(result.message);
      return;
    }
    toast.success(result.message ?? 'Session opened.');
    setOpening(false);
    setFloat('');
    router.refresh();
  };

  const submitMovement = async () => {
    if (!movementFor) return;
    setMovementError(null);
    setBusy(true);
    const result = await recordCashMovementAction(movementFor.session.id, {
      direction: movementFor.direction,
      amount: movementAmount,
      notes: movementNotes,
    });
    setBusy(false);
    if (!result.ok) {
      setMovementError(result.message);
      return;
    }
    toast.success(result.message ?? 'Movement recorded.');
    setMovementFor(null);
    setMovementAmount('');
    setMovementNotes('');
    router.refresh();
  };

  const submitClose = async () => {
    if (!closing) return;
    setCloseError(null);
    setBusy(true);
    const result = await closeCashSessionAction(closing.id, { countedCash: counted, notes: closeNotes });
    setBusy(false);
    if (!result.ok) {
      setCloseError(result.message);
      return;
    }
    toast.success(result.message ?? 'Session closed.');
    setClosing(null);
    setCounted('');
    setCloseNotes('');
    router.refresh();
  };

  return (
    <div className="space-y-4">
      {canManage ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => setOpening(true)} disabled={availableToOpen.length === 0}>
            <Wallet className="size-4" /> Open a session
          </Button>
          {availableToOpen.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Every store already has an open drawer. Close it before opening another.
            </p>
          ) : null}
        </div>
      ) : (
        <Alert variant="warning" title="Read-only">
          Your role can view cash sessions but not record movements (<code>cash.manage</code>).
        </Alert>
      )}

      {openSessions.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>No open drawer</CardTitle>
            <CardDescription>
              Nothing is being counted right now. Open a session when a shift starts so that the float and every cash movement are attributed
              to it.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        openSessions.map((openSession) => (
          <Card key={openSession.id}>
            <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 space-y-0">
              <div>
                <CardTitle className="text-base">{openSession.store}</CardTitle>
                <CardDescription>
                  Opened {openSession.openedAt}
                  {openSession.openedBy ? ` by ${openSession.openedBy}` : ''} · float <Money value={openSession.openingFloat} muted />
                </CardDescription>
              </div>
              {canManage ? (
                <div className="flex flex-wrap gap-1">
                  <Button size="sm" variant="outline" onClick={() => setMovementFor({ session: openSession, direction: 'IN' })}>
                    <ArrowDownCircle className="size-4" /> Cash in
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setMovementFor({ session: openSession, direction: 'OUT' })}>
                    <ArrowUpCircle className="size-4" /> Cash out
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setClosing(openSession);
                      setCounted(openSession.expected);
                      setCloseNotes('');
                    }}
                  >
                    <Lock className="size-4" /> Close &amp; count
                  </Button>
                </div>
              ) : null}
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-4">
                {[
                  { label: 'Cash in', value: openSession.cashIn },
                  { label: 'Cash out', value: openSession.cashOut },
                  { label: 'Expected in drawer', value: openSession.expected },
                ].map((item) => (
                  <div key={item.label} className="rounded-md border p-2">
                    <p className="text-2xs text-muted-foreground">{item.label}</p>
                    <p className="text-sm font-semibold tabular">
                      <Money value={item.value} />
                    </p>
                  </div>
                ))}
              </div>

              <div className="overflow-x-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>When</TableHead>
                      <TableHead>Direction</TableHead>
                      <TableHead>Note</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {openSession.movements.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center text-xs text-muted-foreground">
                          No movements yet.
                        </TableCell>
                      </TableRow>
                    ) : (
                      openSession.movements.map((movement) => (
                        <TableRow key={movement.id}>
                          <TableCell className="text-xs text-muted-foreground">{movement.at}</TableCell>
                          <TableCell>
                            <Badge variant={movement.direction === 'IN' ? 'success' : 'warning'}>
                              {movement.direction === 'IN' ? 'Cash in' : 'Cash out'}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs">{movement.notes ?? '—'}</TableCell>
                          <TableCell className="text-right text-xs tabular">
                            <Money value={movement.amount} />
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        ))
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <DoorOpen className="size-4" /> Recently reconciled
          </CardTitle>
          <CardDescription>Last 25 closed sessions, newest first.</CardDescription>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Store</TableHead>
                  <TableHead>Closed</TableHead>
                  <TableHead className="text-right">Expected</TableHead>
                  <TableHead className="text-right">Counted</TableHead>
                  <TableHead className="text-right">Variance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {closedSessions.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center text-xs text-muted-foreground">
                      No session has been closed yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  closedSessions.map((closed) => (
                    <TableRow key={closed.id}>
                      <TableCell className="text-xs">{closed.store}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {closed.closedAt}
                        {closed.closedBy ? ` · ${closed.closedBy}` : ''}
                      </TableCell>
                      <TableCell className="text-right text-xs tabular">
                        {closed.expected === null ? '—' : <Money value={closed.expected} muted />}
                      </TableCell>
                      <TableCell className="text-right text-xs tabular">
                        {closed.counted === null ? '—' : <Money value={closed.counted} />}
                      </TableCell>
                      <TableCell
                        className={`text-right text-xs tabular ${closed.material ? 'font-semibold text-destructive' : 'text-muted-foreground'}`}
                      >
                        {closed.variance === null || Number(closed.variance) === 0 ? '—' : <Money value={closed.variance} />}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Open session */}
      <Dialog open={opening} onOpenChange={setOpening}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Open a cash session</DialogTitle>
            <DialogDescription>The float is cash already in the drawer when the shift starts.</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="cash-store">Store</Label>
              <select
                id="cash-store"
                className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                value={storeId}
                onChange={(event) => setStoreId(event.target.value)}
              >
                {availableToOpen.map((store) => (
                  <option key={store.id} value={store.id}>
                    {store.code} — {store.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="cash-float">Opening float</Label>
              <Input
                id="cash-float"
                inputMode="decimal"
                placeholder="0.00"
                value={float}
                onChange={(event) => setFloat(event.target.value.replace(/[^\d.]/g, ''))}
              />
            </div>
            {openError ? <Alert variant="destructive" title="Not opened">{openError}</Alert> : null}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpening(false)}>Cancel</Button>
            <Button onClick={submitOpen} disabled={busy || !storeId}>
              {busy ? 'Opening…' : 'Open session'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Record movement */}
      <Dialog open={!!movementFor} onOpenChange={(open) => (!open ? setMovementFor(null) : undefined)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{movementFor?.direction === 'IN' ? 'Cash in' : 'Cash out'}</DialogTitle>
            <DialogDescription>
              Recorded against {movementFor?.session.store}. Cash out is for a paid expense from the drawer; it does not reverse a sale.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="movement-amount">Amount</Label>
              <Input
                id="movement-amount"
                inputMode="decimal"
                value={movementAmount}
                onChange={(event) => setMovementAmount(event.target.value.replace(/[^\d.]/g, ''))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="movement-notes">Note</Label>
              <Input
                id="movement-notes"
                maxLength={400}
                placeholder="e.g. paid the courier for 3 parcels"
                value={movementNotes}
                onChange={(event) => setMovementNotes(event.target.value)}
              />
            </div>
            {movementFor && movementFor.direction === 'OUT' && Number(movementAmount) > Number(movementFor.session.expected) ? (
              <Alert variant="warning" title="More than the drawer should hold">
                You are paying out more than the expected cash in this drawer ({movementFor.session.expected}). The session will close
                with a shortage that has to be explained.
              </Alert>
            ) : null}
            {movementError ? <Alert variant="destructive" title="Not recorded">{movementError}</Alert> : null}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMovementFor(null)}>Cancel</Button>
            <Button
              onClick={submitMovement}
              disabled={busy || !movementAmount || Number(movementAmount) <= 0 || movementNotes.trim().length < 3}
            >
              {busy ? 'Saving…' : 'Record'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Close & count */}
      <Dialog open={!!closing} onOpenChange={(open) => (!open ? setClosing(null) : undefined)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Count the drawer</DialogTitle>
            <DialogDescription>
              {closing ? `${closing.store} — expected ${closing.expected} in the drawer.` : ''}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="counted">Counted cash</Label>
              <Input
                id="counted"
                inputMode="decimal"
                value={counted}
                onChange={(event) => setCounted(event.target.value.replace(/[^\d.]/g, ''))}
              />
            </div>
            <div className="rounded-md border p-2 text-sm">
              Variance:{' '}
              <span className={`font-semibold tabular ${material ? 'text-destructive' : 'text-muted-foreground'}`}>
                {Number.isFinite(variance) ? `${variance > 0 ? '+' : variance < 0 ? '−' : ''}${Math.abs(variance).toFixed(2)}` : '0.00'}
              </span>
              {material ? <span className="ml-2 text-xs">— outside tolerance, an explanation is required</span> : null}
            </div>
            <div className="space-y-1">
              <Label htmlFor="close-notes">Explanation {material ? '(required)' : '(optional)'}</Label>
              <Input
                id="close-notes"
                maxLength={2000}
                placeholder={material ? 'e.g. 40.00 short — change given without a receipt' : 'Optional note'}
                value={closeNotes}
                onChange={(event) => setCloseNotes(event.target.value)}
              />
            </div>
            {closeError ? <Alert variant="destructive" title="Not closed">{closeError}</Alert> : null}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setClosing(null)}>Cancel</Button>
            <Button onClick={submitClose} disabled={busy || !counted || (material && closeNotes.trim().length < 10)}>
              {busy ? 'Closing…' : 'Close session'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
