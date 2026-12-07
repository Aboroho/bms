'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { KeyRound, LogOut, Save, UserRound } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';
import { changePasswordAction, updateProfileAction, revokeOtherSessionsAction } from '@/server/actions/account-actions';

export function AccountForms({
  profile,
  stores,
  roles,
  lastLoginAt,
}: {
  profile: { name: string; phone: string | null; defaultStoreId: string | null };
  stores: Array<{ id: string; code: string; name: string }>;
  roles: Array<{ code: string; name: string }>;
  lastLoginAt: string | null;
}) {
  const router = useRouter();

  const [name, setName] = useState(profile.name);
  const [phone, setPhone] = useState(profile.phone ?? '');
  const [defaultStoreId, setDefaultStoreId] = useState(profile.defaultStoreId ?? '');
  const [profileError, setProfileError] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [savingPassword, setSavingPassword] = useState(false);

  const [revoking, setRevoking] = useState(false);

  const saveProfile = async () => {
    setProfileError(null);
    setSavingProfile(true);
    const result = await updateProfileAction({ name, phone: phone || null, defaultStoreId: defaultStoreId || null });
    setSavingProfile(false);
    if (!result.ok) {
      setProfileError(result.message);
      return;
    }
    toast.success(result.message ?? 'Saved.');
    router.refresh();
  };

  const savePassword = async () => {
    setPasswordError(null);
    setSavingPassword(true);
    const result = await changePasswordAction({ currentPassword, newPassword, confirmPassword });
    setSavingPassword(false);
    if (!result.ok) {
      setPasswordError(result.message);
      return;
    }
    toast.success(result.message ?? 'Password changed.');
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    router.refresh();
  };

  const revokeOthers = async () => {
    setRevoking(true);
    const result = await revokeOtherSessionsAction();
    setRevoking(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Done.');
    router.refresh();
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-1.5">
            <UserRound className="size-4" /> Profile
          </CardTitle>
          <CardDescription>
            Roles: {roles.length ? roles.map((role) => role.name).join(', ') : 'none'} · last login {lastLoginAt ?? 'never'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs">Name</Label>
            <Input value={name} onChange={(event) => setName(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Phone</Label>
            <Input value={phone} onChange={(event) => setPhone(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Default store</Label>
            <Select value={defaultStoreId} onChange={(event) => setDefaultStoreId(event.target.value)}>
              <option value="">All stores I can access</option>
              {stores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.code} — {store.name}
                </option>
              ))}
            </Select>
          </div>
          {profileError ? <p className="text-xs text-destructive">{profileError}</p> : null}
          <Button size="sm" onClick={saveProfile} loading={savingProfile}>
            <Save className="size-4" /> Save profile
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-1.5">
            <KeyRound className="size-4" /> Password
          </CardTitle>
          <CardDescription>Use at least 10 characters with mixed case, a digit and a symbol.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs">Current password</Label>
            <Input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">New password</Label>
            <Input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Confirm new password</Label>
            <Input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" />
          </div>
          {passwordError ? <p className="text-xs text-destructive">{passwordError}</p> : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={savePassword} loading={savingPassword}>
              <KeyRound className="size-4" /> Change password
            </Button>
            <Button variant="outline" size="sm" onClick={revokeOthers} loading={revoking}>
              <LogOut className="size-4" /> Sign out other devices
            </Button>
          </div>
          <Alert variant="info">
            <span className="text-xs">Changing your password keeps this session and signs out every other device.</span>
          </Alert>
        </CardContent>
      </Card>
    </div>
  );
}
