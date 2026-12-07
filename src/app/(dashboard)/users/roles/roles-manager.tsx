'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Plus, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { saveRoleAction, syncPermissionsAction } from '@/server/actions/admin-actions';

interface PermissionRef {
  code: string;
  module: string;
  description: string;
}

interface RoleRef {
  id: string;
  code: string;
  name: string;
  description: string | null;
  permissions: string[];
  isSystem: boolean;
}

function groupByModule(permissions: PermissionRef[]) {
  const groups = new Map<string, PermissionRef[]>();
  for (const permission of permissions) {
    const list = groups.get(permission.module) ?? [];
    list.push(permission);
    groups.set(permission.module, list);
  }
  return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
}

function Toolbar({ permissions }: { permissions: PermissionRef[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const sync = async () => {
    setSyncing(true);
    const result = await syncPermissionsAction();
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
        <ShieldCheck className="size-4" /> Sync permission catalogue
      </Button>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Plus className="size-4" /> New role
      </Button>
      <RoleDialog
        open={open}
        role={null}
        permissions={permissions}
        onClose={() => setOpen(false)}
        onSaved={() => {
          setOpen(false);
          router.refresh();
        }}
      />
    </div>
  );
}

function EditButton({ role, permissions }: { role: RoleRef; permissions: PermissionRef[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        Edit
      </Button>
      <RoleDialog
        open={open}
        role={role}
        permissions={permissions}
        onClose={() => setOpen(false)}
        onSaved={() => {
          setOpen(false);
          router.refresh();
        }}
      />
    </>
  );
}

function RoleDialog({
  open,
  role,
  permissions,
  onClose,
  onSaved,
}: {
  open: boolean;
  role: RoleRef | null;
  permissions: PermissionRef[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [key, setKey] = useState(role?.id ?? 'new');
  const currentKey = role?.id ?? 'new';
  const [code, setCode] = useState(role?.code ?? '');
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [selected, setSelected] = useState<Set<string>>(new Set(role?.permissions ?? []));
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (key !== currentKey) {
    setKey(currentKey);
    setCode(role?.code ?? '');
    setName(role?.name ?? '');
    setDescription(role?.description ?? '');
    setSelected(new Set(role?.permissions ?? []));
    setError(null);
  }

  const groups = useMemo(() => groupByModule(permissions), [permissions]);
  const filtered = useMemo(
    () =>
      groups
        .map(([module, list]) => [module, list.filter((entry) => !query || entry.code.includes(query.toLowerCase()) || entry.module.toLowerCase().includes(query.toLowerCase()))] as const)
        .filter(([, list]) => list.length > 0),
    [groups, query],
  );

  const toggle = (permissionCode: string) => {
    const next = new Set(selected);
    if (next.has(permissionCode)) next.delete(permissionCode);
    else next.add(permissionCode);
    setSelected(next);
  };

  const toggleModule = (module: string, list: PermissionRef[]) => {
    const next = new Set(selected);
    const allSelected = list.every((entry) => next.has(entry.code));
    for (const entry of list) {
      if (allSelected) next.delete(entry.code);
      else next.add(entry.code);
    }
    setSelected(next);
  };

  const submit = async () => {
    setError(null);
    setSaving(true);
    const result = await saveRoleAction({
      id: role?.id ?? null,
      code,
      name,
      description: description || null,
      permissions: Array.from(selected),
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
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>{role ? `Edit ${role.name}` : 'New role'}</DialogTitle>
          <DialogDescription>
            {role ? `${role.isSystem ? 'System role' : 'Custom role'}` : 'Pick only the permissions the job needs — less is safer.'}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Code *</Label>
              <Input value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} disabled={!!role} placeholder="STORE_MANAGER" className="font-mono text-xs" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Name *</Label>
              <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Store manager" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Description</Label>
              <Input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What this role is for" />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter permissions…" className="h-8 text-xs" />
            <span className="whitespace-nowrap text-2xs text-muted-foreground">{selected.size} selected</span>
            <Button variant="ghost" size="sm" className="h-8 text-2xs" onClick={() => setSelected(new Set())}>
              Clear all
            </Button>
          </div>

          <div className="max-h-[46vh] space-y-2 overflow-auto rounded border p-2">
            {filtered.map(([module, list]) => {
              const allSelected = list.every((entry) => selected.has(entry.code));
              return (
                <div key={module}>
                  <button
                    type="button"
                    onClick={() => toggleModule(module, list)}
                    className="flex w-full items-center justify-between rounded px-1 py-0.5 text-2xs font-semibold uppercase tracking-wide text-muted-foreground hover:bg-muted"
                  >
                    <span>{module}</span>
                    <span>{allSelected ? 'clear all' : 'select all'}</span>
                  </button>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {list.map((entry) => (
                      <label key={entry.code} className="flex items-start gap-1.5 rounded px-1 py-0.5 text-xs hover:bg-muted">
                        <Checkbox checked={selected.has(entry.code)} onCheckedChange={() => toggle(entry.code)} className="mt-0.5" />
                        <span>
                          <span className="font-mono text-2xs">{entry.code}</span>
                          <span className="block text-2xs text-muted-foreground">{entry.description}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving}>
            Save role
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export const RolesManager = { Toolbar, EditButton };
