'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { KeyRound, MoreHorizontal, Plus, Power } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { saveUserAction, setUserStatusAction, resetPasswordAction } from '@/server/actions/admin-actions';

interface RoleRef {
  id: string;
  code: string;
  name: string;
  isSystem: boolean;
}

interface StoreRef {
  id: string;
  code: string;
  name: string;
}

interface UserRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  status: string;
  roleIds: string[];
  storeIds: string[];
  defaultStoreId: string | null;
  isSelf: boolean;
}

function Toolbar({
  roles,
  stores,
  canResetPassword: _canResetPassword,
  currentUserId: _currentUserId,
}: {
  roles: RoleRef[];
  stores: StoreRef[];
  canResetPassword: boolean;
  currentUserId: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Plus className="size-4" /> New user
      </Button>
      <UserDialog
        open={open}
        user={null}
        roles={roles}
        stores={stores}
        onClose={() => setOpen(false)}
        onSaved={() => {
          setOpen(false);
          router.refresh();
        }}
      />
    </>
  );
}

function UserDialog({
  open,
  user,
  roles,
  stores,
  onClose,
  onSaved,
}: {
  open: boolean;
  user: UserRow | null;
  roles: RoleRef[];
  stores: StoreRef[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [key, setKey] = useState(user?.id ?? 'new');
  const currentKey = user?.id ?? 'new';
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [roleIds, setRoleIds] = useState<string[]>(user?.roleIds ?? []);
  const [storeIds, setStoreIds] = useState<string[]>(user?.storeIds ?? []);
  const [defaultStoreId, setDefaultStoreId] = useState(user?.defaultStoreId ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ userId: string; temporaryPassword?: string } | null>(null);
  const [saving, setSaving] = useState(false);

  if (key !== currentKey) {
    setKey(currentKey);
    setName(user?.name ?? '');
    setEmail(user?.email ?? '');
    setPhone(user?.phone ?? '');
    setRoleIds(user?.roleIds ?? []);
    setStoreIds(user?.storeIds ?? []);
    setDefaultStoreId(user?.defaultStoreId ?? '');
    setPassword('');
    setError(null);
    setCreated(null);
  }

  const toggle = (list: string[], value: string) => (list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);

  const submit = async () => {
    setError(null);
    setSaving(true);
    const result = await saveUserAction({
      id: user?.id ?? null,
      name,
      email,
      phone: phone || null,
      roleIds,
      storeIds,
      defaultStoreId: defaultStoreId || null,
      password: password || null,
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    if (!user && result.data.temporaryPassword) {
      setCreated(result.data);
      return;
    }
    toast.success(result.message ?? 'Saved.');
    onSaved();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{user ? `Edit ${user.name}` : 'New user'}</DialogTitle>
          <DialogDescription>Permissions come from roles; store access limits which stores they can see.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {created ? (
            <div className="space-y-3">
              <Alert variant="success" title="User created">
                Share this temporary password securely. They must change it at first login.
              </Alert>
              <div className="rounded border bg-muted/40 p-3 text-center">
                <p className="text-2xs text-muted-foreground">Temporary password</p>
                <p className="mt-1 select-all font-mono text-lg">{created.temporaryPassword}</p>
              </div>
              <Button className="w-full" onClick={onSaved}>
                Done
              </Button>
            </div>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs">Full name *</Label>
                  <Input value={name} onChange={(event) => setName(event.target.value)} autoFocus />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Email *</Label>
                  <Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Phone</Label>
                  <Input value={phone} onChange={(event) => setPhone(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Default store</Label>
                  <Select value={defaultStoreId} onChange={(event) => setDefaultStoreId(event.target.value)}>
                    <option value="">All accessible stores</option>
                    {stores.map((store) => (
                      <option key={store.id} value={store.id}>
                        {store.code} — {store.name}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Roles *</Label>
                <div className="flex flex-wrap gap-2">
                  {roles.map((role) => (
                    <label key={role.id} className="flex items-center gap-1.5 rounded border px-2 py-1 text-xs">
                      <Checkbox checked={roleIds.includes(role.id)} onCheckedChange={() => setRoleIds(toggle(roleIds, role.id))} />
                      {role.name}
                    </label>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Store access</Label>
                <div className="flex flex-wrap gap-2">
                  {stores.map((store) => (
                    <label key={store.id} className="flex items-center gap-1.5 rounded border px-2 py-1 text-xs">
                      <Checkbox checked={storeIds.includes(store.id)} onCheckedChange={() => setStoreIds(toggle(storeIds, store.id))} />
                      {store.code}
                    </label>
                  ))}
                </div>
                <p className="text-2xs text-muted-foreground">A user with no store access sees no stock, orders or reports.</p>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">{user ? 'Set a new password (optional)' : 'Password (leave blank to generate)'}</Label>
                <Input type="text" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Leave blank to auto-generate" />
                {user ? <p className="text-2xs text-muted-foreground">Changing the password revokes all their sessions.</p> : null}
              </div>

              {error ? <p className="text-xs text-destructive">{error}</p> : null}
            </>
          )}
        </DialogBody>
        {created ? null : (
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={submit} loading={saving}>
              {user ? 'Save changes' : 'Create user'}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function RowActions({
  user,
  roles,
  stores,
  canResetPassword,
}: {
  user: UserRow;
  roles: RoleRef[];
  stores: StoreRef[];
  canResetPassword: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const changeStatus = async (status: 'ACTIVE' | 'SUSPENDED' | 'DISABLED') => {
    const result = await setUserStatusAction(user.id, status);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Updated.');
    router.refresh();
  };

  const reset = async () => {
    setError(null);
    setSaving(true);
    const result = await resetPasswordAction(user.id, newPassword);
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(result.message ?? 'Password reset.');
    setResetting(false);
    setNewPassword('');
    router.refresh();
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-7">
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setEditing(true)}>Edit user</DropdownMenuItem>
          {canResetPassword ? <DropdownMenuItem onSelect={() => setResetting(true)}>Reset password</DropdownMenuItem> : null}
          {user.isSelf ? null : (
            <>
              {user.status !== 'ACTIVE' ? (
                <DropdownMenuItem onSelect={() => changeStatus('ACTIVE')}>
                  <Power className="size-3.5" /> Activate
                </DropdownMenuItem>
              ) : null}
              {user.status !== 'SUSPENDED' ? (
                <DropdownMenuItem onSelect={() => changeStatus('SUSPENDED')}>Suspend (revoke sessions)</DropdownMenuItem>
              ) : null}
              {user.status !== 'DISABLED' ? (
                <DropdownMenuItem onSelect={() => changeStatus('DISABLED')} className="text-destructive">
                  Disable account
                </DropdownMenuItem>
              ) : null}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <UserDialog open={editing} user={user} roles={roles} stores={stores} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); router.refresh(); }} />

      <Dialog open={resetting} onOpenChange={setResetting}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Reset {user.name}&apos;s password</DialogTitle>
            <DialogDescription>All their sessions are revoked immediately, and they must choose a new password.</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-1.5">
            <Label className="text-xs">New password *</Label>
            <Input value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoFocus />
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResetting(false)}>
              Cancel
            </Button>
            <Button onClick={reset} loading={saving}>
              <KeyRound className="size-4" /> Reset password
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export const UsersManager = { Toolbar, RowActions };
