'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { CalendarPlus, Lock, LockOpen, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { StatusBadge } from '@/components/ui/badge';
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
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { createPeriodAction, setPeriodStatusAction } from '@/server/actions/accounting-actions';

interface PeriodRow {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  status: string;
  journalCount: number;
  lockedAt: string | null;
  reopenReason: string | null;
}

function Toolbar({ canManage }: { canManage: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setError(null);
    setSaving(true);
    const result = await createPeriodAction({ name, startDate, endDate });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(result.message ?? 'Created.');
    setOpen(false);
    setName('');
    setStartDate('');
    setEndDate('');
    router.refresh();
  };

  if (!canManage) return null;

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <CalendarPlus className="size-4" /> New period
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Create an accounting period</DialogTitle>
            <DialogDescription>Periods must not overlap — each posting is controlled by exactly one period.</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Name *</Label>
              <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="December 2026" autoFocus />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs">Start *</Label>
                <Input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">End *</Label>
                <Input type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} />
              </div>
            </div>
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submit} loading={saving}>
              Create period
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function PeriodsTable({ periods, canManage }: { periods: PeriodRow[]; canManage: boolean }) {
  const router = useRouter();
  const [target, setTarget] = useState<{ period: PeriodRow; status: 'LOCKED' | 'CLOSED' | 'OPEN' } | null>(null);

  const apply = async (reason: string) => {
    if (!target) return;
    const result = await setPeriodStatusAction(target.period.id, target.status, reason);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Updated.');
    setTarget(null);
    router.refresh();
  };

  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Period</TableHead>
            <TableHead>Dates</TableHead>
            <TableHead className="text-right">Journals</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Locked</TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {periods.map((period) => (
            <TableRow key={period.id}>
              <TableCell className="text-sm font-medium">{period.name}</TableCell>
              <TableCell className="text-xs text-muted-foreground">
                {period.startDate} → {period.endDate}
              </TableCell>
              <TableCell className="text-right text-xs tabular">{period.journalCount}</TableCell>
              <TableCell>
                <StatusBadge status={period.status} />
              </TableCell>
              <TableCell className="text-2xs text-muted-foreground">
                {period.lockedAt ?? '—'}
                {period.reopenReason ? <span className="block text-warning">reopened: {period.reopenReason}</span> : null}
              </TableCell>
              <TableCell className="text-right">
                {canManage ? (
                  <div className="flex justify-end gap-1">
                    {period.status === 'OPEN' ? (
                      <>
                        <Button variant="ghost" size="sm" className="h-7 px-2 text-2xs" onClick={() => setTarget({ period, status: 'LOCKED' })}>
                          <Lock className="size-3" /> Lock
                        </Button>
                        <Button variant="ghost" size="sm" className="h-7 px-2 text-2xs" onClick={() => setTarget({ period, status: 'CLOSED' })}>
                          <ShieldCheck className="size-3" /> Close
                        </Button>
                      </>
                    ) : null}
                    {period.status === 'LOCKED' ? (
                      <>
                        <Button variant="ghost" size="sm" className="h-7 px-2 text-2xs" onClick={() => setTarget({ period, status: 'OPEN' })}>
                          <LockOpen className="size-3" /> Reopen
                        </Button>
                        <Button variant="ghost" size="sm" className="h-7 px-2 text-2xs" onClick={() => setTarget({ period, status: 'CLOSED' })}>
                          <ShieldCheck className="size-3" /> Close
                        </Button>
                      </>
                    ) : null}
                    {period.status === 'CLOSED' ? <span className="text-2xs text-muted-foreground">final</span> : null}
                  </div>
                ) : null}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <ConfirmDialog
        open={!!target}
        onOpenChange={(open) => !open && setTarget(null)}
        title={
          target?.status === 'LOCKED'
            ? `Lock ${target.period.name}?`
            : target?.status === 'CLOSED'
              ? `Close ${target.period.name} permanently?`
              : `Reopen ${target?.period.name}?`
        }
        description={
          target?.status === 'LOCKED'
            ? 'New postings dated inside this period will be rejected until it is reopened.'
            : target?.status === 'CLOSED'
              ? 'A closed period can never be reopened. Missed items must go into the next open period as an adjusting entry.'
              : 'Postings will be accepted again. Give a reason — reopening a reported period is audited.'
        }
        confirmLabel={target?.status === 'OPEN' ? 'Reopen period' : target?.status === 'CLOSED' ? 'Close period' : 'Lock period'}
        variant={target?.status === 'CLOSED' ? 'destructive' : 'warning'}
        requireReason
        minReasonLength={10}
        reasonPlaceholder="Why is this change being made?"
        warning={target?.status === 'CLOSED' ? 'This cannot be undone.' : undefined}
        onConfirm={apply}
      />
    </>
  );
}

export const PeriodsManager = { Toolbar, Table: PeriodsTable };
