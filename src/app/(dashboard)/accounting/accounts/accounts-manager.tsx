'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Lock, Plus, RefreshCw, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
import { saveAccountAction, setAccountActiveAction, syncChartOfAccountsAction } from '@/server/actions/accounting-actions';

interface AccountRow {
  id: string;
  code: string;
  name: string;
  parentId: string | null;
  isGroup: boolean;
  isSystem: boolean;
  isActive: boolean;
  normalBalance: string;
  description: string | null;
  lineCount: number;
  childCount: number;
}

interface AccountRef {
  id: string;
  code: string;
  name: string;
  isGroup: boolean;
}

const TYPE_OPTIONS = ['ASSET', 'CONTRA_ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'CONTRA_INCOME', 'EXPENSE'] as const;

function Toolbar({ canManage, accounts }: { canManage: boolean; accounts: AccountRef[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<AccountRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [syncing, setSyncing] = useState(false);

  if (!canManage) return null;

  const sync = async () => {
    setSyncing(true);
    const result = await syncChartOfAccountsAction();
    setSyncing(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Synchronised.');
    router.refresh();
  };

  return (
    <div className="flex items-center gap-2">
      <Button variant="outline" size="sm" onClick={sync} loading={syncing}>
        <RefreshCw className="size-4" /> Sync standard chart
      </Button>
      <Button size="sm" onClick={() => setCreating(true)}>
        <Plus className="size-4" /> New account
      </Button>
      <AccountDialog
        open={creating || !!editing}
        account={editing}
        accounts={accounts}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
        onSaved={() => {
          setCreating(false);
          setEditing(null);
          router.refresh();
        }}
      />
      <span className="hidden">{String(editing)}</span>
    </div>
  );
}

function InstallButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const install = async () => {
    setBusy(true);
    const result = await syncChartOfAccountsAction();
    setBusy(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Chart installed.');
    router.refresh();
  };
  return (
    <Button onClick={install} loading={busy}>
      <Sparkles className="size-4" /> Install standard chart of accounts
    </Button>
  );
}

function AccountTable({ accounts, canManage }: { accounts: AccountRow[]; canManage: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState<AccountRow | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const toggle = async (account: AccountRow) => {
    setBusyId(account.id);
    const result = await setAccountActiveAction(account.id, !account.isActive);
    setBusyId(null);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Updated.');
    router.refresh();
  };

  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-20">Code</TableHead>
            <TableHead>Account</TableHead>
            <TableHead>Normal</TableHead>
            <TableHead className="text-right">Lines</TableHead>
            <TableHead>State</TableHead>
            <TableHead className="w-32 text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {accounts.map((account) => (
            <TableRow key={account.id} className={account.isActive ? undefined : 'opacity-60'}>
              <TableCell className="font-mono text-xs">{account.code}</TableCell>
              <TableCell>
                <div className="flex items-center gap-1.5">
                  <span className={account.isGroup ? 'font-semibold' : ''}>{account.name}</span>
                  {account.isSystem ? (
                    <Badge variant="muted" className="gap-0.5">
                      <Lock className="size-2.5" /> system
                    </Badge>
                  ) : null}
                </div>
                {account.description ? <p className="text-2xs text-muted-foreground">{account.description}</p> : null}
              </TableCell>
              <TableCell className="text-2xs uppercase text-muted-foreground">{account.normalBalance}</TableCell>
              <TableCell className="text-right text-xs tabular">{account.lineCount || '—'}</TableCell>
              <TableCell>
                <Badge variant={account.isActive ? 'success' : 'muted'}>{account.isActive ? 'Active' : 'Inactive'}</Badge>
              </TableCell>
              <TableCell className="text-right">
                {canManage ? (
                  <div className="flex items-center justify-end gap-1">
                    <Button variant="ghost" size="sm" className="h-7 px-2 text-2xs" onClick={() => setEditing(account)}>
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-2xs"
                      onClick={() => toggle(account)}
                      loading={busyId === account.id}
                      disabled={account.isSystem && account.isActive}
                    >
                      {account.isActive ? 'Deactivate' : 'Activate'}
                    </Button>
                  </div>
                ) : null}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <AccountDialog
        open={!!editing}
        account={editing}
        accounts={accounts.map((account) => ({ id: account.id, code: account.code, name: account.name, isGroup: account.isGroup }))}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          router.refresh();
        }}
      />
    </>
  );
}

function AccountDialog({
  open,
  account,
  accounts,
  onClose,
  onSaved,
}: {
  open: boolean;
  account: AccountRow | null;
  accounts: AccountRef[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [code, setCode] = useState(account?.code ?? '');
  const [name, setName] = useState(account?.name ?? '');
  const [type, setType] = useState<string>('EXPENSE');
  const [parentId, setParentId] = useState<string>(account?.parentId ?? '');
  const [normalBalance, setNormalBalance] = useState(account?.normalBalance ?? 'DEBIT');
  const [description, setDescription] = useState(account?.description ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [key, setKey] = useState(account?.id ?? 'new');

  // Reset local state when a different account is opened.
  const currentKey = account?.id ?? 'new';
  if (key !== currentKey) {
    setKey(currentKey);
    setCode(account?.code ?? '');
    setName(account?.name ?? '');
    setParentId(account?.parentId ?? '');
    setNormalBalance(account?.normalBalance ?? 'DEBIT');
    setDescription(account?.description ?? '');
    setError(null);
  }

  const submit = async () => {
    setError(null);
    setSaving(true);
    const result = await saveAccountAction({
      id: account?.id ?? null,
      code,
      name,
      type: type as (typeof TYPE_OPTIONS)[number],
      parentId: parentId || null,
      normalBalance: normalBalance as 'DEBIT' | 'CREDIT',
      description: description || null,
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(result.message ?? 'Saved.');
    onSaved();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{account ? `Edit ${account.code}` : 'New account'}</DialogTitle>
          <DialogDescription>Codes group by convention: 1xxx assets, 2xxx liabilities, 4xxx income, 5xxx expenses.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Code *</Label>
              <Input value={code} onChange={(event) => setCode(event.target.value.replace(/[^\d]/g, ''))} disabled={!!account} placeholder="5410" className="font-mono" />
              {account ? <p className="text-2xs text-muted-foreground">Code cannot change — reports refer to it.</p> : null}
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Name *</Label>
              <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Packaging materials" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Type *</Label>
              <Select value={type} onChange={(event) => setType(event.target.value)} disabled={!!account?.isSystem}>
                {TYPE_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {value.replaceAll('_', ' ').toLowerCase()}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Normal balance</Label>
              <Select value={normalBalance} onChange={(event) => setNormalBalance(event.target.value)} disabled={!!account?.isSystem}>
                <option value="DEBIT">Debit</option>
                <option value="CREDIT">Credit</option>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Parent group</Label>
              <Select value={parentId} onChange={(event) => setParentId(event.target.value)}>
                <option value="">None (top level)</option>
                {accounts
                  .filter((candidate) => candidate.isGroup && candidate.id !== account?.id)
                  .map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.code} — {candidate.name}
                    </option>
                  ))}
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-3">
              <Label className="text-xs">Description</Label>
              <Input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What belongs in this account?" />
            </div>
          </div>
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving}>
            Save account
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export const AccountsManager = { Toolbar, Table: AccountTable, InstallButton };
