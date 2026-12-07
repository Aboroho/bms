'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { RotateCcw } from 'lucide-react';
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
import { Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';
import { reverseJournalAction } from '@/server/actions/accounting-actions';

export function ReverseJournalButton({ journalEntryId, entryNumber }: { journalEntryId: string; entryNumber: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setError(null);
    if (reason.trim().length < 10) return setError('Explain why this entry is being reversed (10+ characters).');
    setSaving(true);
    const result = await reverseJournalAction(journalEntryId, reason);
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(result.message ?? 'Reversed.');
    setOpen(false);
    router.refresh();
  };

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <RotateCcw className="size-4" /> Reverse
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Reverse {entryNumber}?</DialogTitle>
            <DialogDescription>
              A new entry with debits and credits swapped is posted today. The original stays in the ledger for the audit trail.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-2">
            <Alert variant="warning">
              Reverse at the source when possible: cancelling the order or voiding the document posts the correct entries automatically.
            </Alert>
            <Label className="text-xs">Reason *</Label>
            <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} placeholder="What was posted incorrectly?" />
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={submit} loading={saving}>
              Post reversal
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
