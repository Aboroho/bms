'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Check, Plus, Power } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { saveStoreAction, setStoreActiveAction, saveStoreAccessAction } from '@/server/actions/admin-actions';

interface StoreRow {
  id: string;
  code: string;
  name: string;
  type: string;
  isActive: boolean;
  addressLine: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  openedAt: string | null;
}

/** Per-card edit trigger: opens the same dialog for one specific store. */
function EditButton({ store }: { store: StoreRow }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="text-2xs font-medium text-primary hover:underline" onClick={() => setOpen(true)}>
        Edit store
      </button>
      <StoreDialog open={open} store={store} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); router.refresh(); }} />
    </>
  );
}

function Toolbar({ canManage, stores: _stores }: { canManage: boolean; stores: StoreRow[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<StoreRow | null>(null);

  if (!canManage) return null;

  return (
    <div className="flex items-center gap-2">
      <Button size="sm" onClick={() => setOpen(true)}>
        <Plus className="size-4" /> New store
      </Button>

      <StoreDialog
        open={open || !!editing}
        store={editing}
        onClose={() => {
          setOpen(false);
          setEditing(null);
        }}
        onSaved={() => {
          setOpen(false);
          setEditing(null);
          router.refresh();
        }}
      />
      <span className="hidden">{String(editing)}</span>
    </div>
  );
}

function StoreDialog({
  open,
  store,
  onClose,
  onSaved,
}: {
  open: boolean;
  store: StoreRow | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const router = useRouter();
  const [key, setKey] = useState(store?.id ?? 'new');
  const currentKey = store?.id ?? 'new';
  const [code, setCode] = useState(store?.code ?? '');
  const [name, setName] = useState(store?.name ?? '');
  const [type, setType] = useState(store?.type ?? 'RETAIL');
  const [addressLine, setAddressLine] = useState(store?.addressLine ?? '');
  const [city, setCity] = useState(store?.city ?? '');
  const [phone, setPhone] = useState(store?.phone ?? '');
  const [email, setEmail] = useState(store?.email ?? '');
  const [openedAt, setOpenedAt] = useState(store?.openedAt ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (key !== currentKey) {
    setKey(currentKey);
    setCode(store?.code ?? '');
    setName(store?.name ?? '');
    setType(store?.type ?? 'RETAIL');
    setAddressLine(store?.addressLine ?? '');
    setCity(store?.city ?? '');
    setPhone(store?.phone ?? '');
    setEmail(store?.email ?? '');
    setOpenedAt(store?.openedAt ?? '');
    setError(null);
  }

  const submit = async () => {
    setError(null);
    setSaving(true);
    const result = await saveStoreAction({
      id: store?.id ?? null,
      code,
      name,
      type: type as 'RETAIL' | 'WAREHOUSE' | 'ONLINE' | 'OUTLET',
      addressLine: addressLine || null,
      city: city || null,
      phone: phone || null,
      email: email || null,
      openedAt: openedAt || null,
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(result.message ?? 'Saved.');
    onSaved();
  };

  const toggleActive = async () => {
    if (!store) return;
    setSaving(true);
    const result = await setStoreActiveAction(store.id, !store.isActive);
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(result.message ?? 'Updated.');
    router.refresh();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{store ? `${store.code} — ${store.name}` : 'New store'}</DialogTitle>
          <DialogDescription>Stock, orders and cost are tracked per store. Codes are permanent.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Code *</Label>
              <Input value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="MAIN" className="font-mono" />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Name *</Label>
              <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Main Outlet — Bogura" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Type</Label>
              <Select value={type} onChange={(event) => setType(event.target.value)}>
                <option value="RETAIL">Retail</option>
                <option value="WAREHOUSE">Warehouse</option>
                <option value="ONLINE">Online</option>
                <option value="OUTLET">Outlet</option>
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Address</Label>
              <Input value={addressLine} onChange={(event) => setAddressLine(event.target.value)} placeholder="Street address" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">City</Label>
              <Input value={city} onChange={(event) => setCity(event.target.value)} placeholder="Bogura" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Phone</Label>
              <Input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="01XXXXXXXXX" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Email</Label>
              <Input value={email} onChange={(event) => setEmail(event.target.value)} placeholder="store@example.com" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Opened on</Label>
              <Input type="date" value={openedAt} onChange={(event) => setOpenedAt(event.target.value)} />
            </div>
          </div>
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </DialogBody>
        <DialogFooter>
          {store ? (
            <Button variant={store.isActive ? 'destructive' : 'outline'} onClick={toggleActive} loading={saving === true && false}>
              <Power className="size-4" /> {store.isActive ? 'Deactivate' : 'Activate'}
            </Button>
          ) : null}
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving}>
            Save store
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AccessList({
  storeId,
  storeCode,
  users,
}: {
  storeId: string;
  storeCode: string;
  users: Array<{ id: string; name: string; email: string; hasAccess: boolean }>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const toggle = async (userId: string, grant: boolean) => {
    setBusyId(userId);
    const result = await saveStoreAccessAction({ storeId, userId, grant });
    setBusyId(null);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Updated.');
    router.refresh();
  };

  const granted = users.filter((user) => user.hasAccess);

  return (
    <>
      <button type="button" className="text-2xs font-medium text-primary hover:underline" onClick={() => setOpen(true)}>
        Manage access ({granted.length})
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Who can work in {storeCode}?</DialogTitle>
            <DialogDescription>
              Users without access to any store see nothing. Administrators can see every store regardless.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="max-h-[60vh] space-y-1 overflow-auto">
            {users.map((user) => (
              <div key={user.id} className="flex items-center justify-between gap-2 rounded border px-2.5 py-1.5">
                <div className="min-w-0">
                  <p className="truncate text-sm">{user.name}</p>
                  <p className="truncate text-2xs text-muted-foreground">{user.email}</p>
                </div>
                <Button
                  size="sm"
                  variant={user.hasAccess ? 'outline' : 'default'}
                  className="h-7 text-2xs"
                  loading={busyId === user.id}
                  onClick={() => toggle(user.id, !user.hasAccess)}
                >
                  {user.hasAccess ? (
                    <>
                      <Check className="size-3" /> Has access
                    </>
                  ) : (
                    'Grant access'
                  )}
                </Button>
              </div>
            ))}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export const StoresManager = { Toolbar, AccessList, EditButton };
